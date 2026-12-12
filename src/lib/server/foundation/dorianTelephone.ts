import { randomUUID } from 'node:crypto';
import { prisma } from '$lib/db';
import type { DorianFoundationCall } from '@prisma/client';
import {
	callerHasAcceptedCurrentTerms, conversationalPolicyEnabled, currentDorianTelephonePolicy, currentRelishPolicy,
	savePolicyAcceptance
} from '$lib/server/core/relishCallPolicy';
import { enqueueCurrentPolicySms, kickQueuedPolicySms } from '$lib/server/core/relishPolicySms';
import { verificationPhone, sameMac } from './exchangeCrypto';
import { dorianTelephoneMobile, findVerifiedDorianTelephoneChannel, resolveDorianTelephoneCaller } from './accountChannels';
import { dorianConsentVersion, dorianUnverifiedPhoneGeneration, dorianPhoneFirstEnabled, dorianProcessingMessage, dorianProviderWindowMs, foundationDorianAgent, foundationDorianPhoneAgent } from './dorianCallConfig';
import { dorianCallProcessing, dorianRegistrationDelay, prepareDorianCall, refreshDorianConfigOnDemand } from './dorianCalls';
import { FoundationDenied } from './internal';
import { withDorianCallAccount } from './policy';
import { readFoundationDorianScenarios } from '../integrations/elevenlabs/dorianControlPlane';
import { dorianGreetingName } from '../integrations/elevenlabs/foundationCallContext';
import { phoneConsentCopy, renderDorianGreeting } from '../integrations/elevenlabs/foundationScenarioCopy';

import { readDorianNames } from './dorianPreferredName';
import type { CallbackTime } from './dorianCallbackTime';
import { dorianBrowserSession, dorianConversationIdPattern, dorianOutboundPrefix, dorianTelephoneSession } from './dorianCallSession';

function phoneEnvelope(firstMessage: string | null, dynamicVariables: Record<string, unknown>) {
	return { type: 'conversation_initiation_client_data', dynamic_variables: dynamicVariables,
		...(firstMessage ? { conversation_config_override: { agent: { first_message: firstMessage } } } : {}) };
}

function closedPhoneCall(firstMessage: string, processing: boolean) {
	return {
		mode: processing ? 'PROCESSING_ONLY' as const : 'UNRESOLVED' as const,
		payload: phoneEnvelope(firstMessage, {
			relish_network_session: processing ? 'PROCESSING_NO_SESSION' : 'UNRESOLVED_NO_SESSION',
			relish_identity_status: processing ? 'PROCESSING' : 'UNRESOLVED',
			terms_agreed: false,
			call_instruction: 'After the first message, invoke the built-in end_call tool. Do not ask questions or invoke Relish tools.'
		})
	};
}

// The authenticated inbound route supplies the provider's caller ID and resolved agent.
// Incoming caller ID grants session-scoped Dorian continuity. The opted-in
// phone-first pilot can create an account without granting browser sign-in.
export async function startFoundationTelephoneCall(input: {
	agentId: string; callerId: unknown; conversationId: unknown; development: boolean;
}) {
	if (input.agentId !== foundationDorianPhoneAgent()) return null;
	const phoneFirst = dorianPhoneFirstEnabled();
	const unavailable = () => closedPhoneCall('Dorian is temporarily unavailable. Please try again shortly.', false);
	if (typeof input.conversationId !== 'string' || !dorianConversationIdPattern.test(input.conversationId) || input.conversationId.startsWith(dorianOutboundPrefix))
		return phoneFirst ? unavailable() : null;
	const conversationId = input.conversationId;
	const policy = currentDorianTelephonePolicy();
	const policyAvailable = policy.valid && conversationalPolicyEnabled();
	if (phoneFirst && !policyAvailable) return unavailable();
	try {
		const channel = await resolveDorianTelephoneCaller(input.callerId);
		if (!channel) return phoneFirst
			? closedPhoneCall('Please call back from an Australian mobile with caller ID enabled.', false)
			: null;
		if (!policyAvailable) return unavailable();
		const { ownerUserId } = channel;
		const admission = await withDorianCallAccount(ownerUserId, async (tx, root) => {
			const phone = await dorianTelephoneMobile(tx, ownerUserId, channel.id, channel.generation);
			if (!phone || channel.phone !== phone)
				throw new FoundationDenied();
			const known = await tx.dorianFoundationCall.findUnique({ where: { conversationId } });
			if (known && (known.outboundReference || known.ownerUserId !== ownerUserId || known.vaultId !== root.vaultId ||
				known.epoch !== root.epoch || known.agentId !== input.agentId || known.phoneChannelId !== channel.id ||
				known.phoneChannelGeneration !== channel.generation || known.phonePolicyVersion !== policy.version ||
				!['AWAITING_TERMS', 'QUEUED'].includes(known.state) ||
				Date.now() - known.createdAt.getTime() >= dorianProviderWindowMs)) throw new FoundationDenied();
			// Only an SMS-verified number can add a name to a short, credential-free notice.
			const verifiedName = async () => channel.generation === dorianUnverifiedPhoneGeneration ? ''
				: dorianGreetingName(await readDorianNames(tx, { ownerUserId, vaultId: root.vaultId }));
			if (!known && await dorianCallProcessing(tx, ownerUserId, root.vaultId, root.epoch))
				return { busy: true as const, name: await verifiedName() };
			const accepted = await callerHasAcceptedCurrentTerms(ownerUserId, policy, tx);
			const self = await tx.foundationSubject.findUnique({
				where: { selfUserId: ownerUserId }, select: { id: true }
			});
			if (!self) throw new FoundationDenied();
			const call = known ?? await tx.dorianFoundationCall.create({ data: {
				ownerUserId, ...root, subjectId: self.id, conversationId, agentId: input.agentId,
				consentVersion: dorianConsentVersion, runKey: randomUUID(), phoneChannelId: channel.id,
				phoneChannelGeneration: channel.generation, phonePolicyVersion: policy.version,
				state: accepted ? 'QUEUED' : 'AWAITING_TERMS',
				nextAttemptAt: new Date(Date.now() + dorianRegistrationDelay())
			} });
			if (call.state === 'QUEUED' && !accepted) throw new FoundationDenied();
			// A pending number gives call continuity after consent. Before consent,
			// only an SMS-verified account can contribute a greeting name.
			const consentName = accepted ? '' : await verifiedName();
			return { busy: false as const, call, phone, consentName };
		});
		if (admission.busy) return closedPhoneCall(dorianProcessingMessage(admission.name), true);
		const { call, phone, consentName } = admission;
		const session = dorianTelephoneSession(call);
		if (call.state === 'QUEUED') {
			const context = await prepareDorianCall(call.id);
			return { mode: 'PARTICIPANT' as const, payload: phoneEnvelope(context.firstMessage, {
				...context.dynamicVariables, relish_network_session: session, conversation_id: conversationId
			}) };
		}

		// Send only the legal notice. DEV delivery uses the existing test-phone allowlist.
		const mayText = !input.development || (process.env.RELISH_EXCHANGE_TEST_PHONES ?? '').split(',').some(value => {
			try { return verificationPhone(value.trim()) === phone; } catch { return false; }
		});
		const smsStatus = mayText ? await enqueueCurrentPolicySms({ userId: ownerUserId, phone, accepted: false, policy,
			channel: { phoneChannelId: channel.id, phoneChannelGeneration: channel.generation }
		}) : 'NOT_AVAILABLE';
		if (smsStatus === 'PENDING') kickQueuedPolicySms();
		// When published wording is absent, ElevenLabs supplies the opening.
		// Relish verifies explicit agreement and withholds memory until then.
		refreshDorianConfigOnDemand();
		const scenario = await readFoundationDorianScenarios(call.agentId);
		const copy = phoneConsentCopy(scenario?.scenarios.phoneConsent);
		const greeting = renderDorianGreeting(copy.greeting, consentName);
		return { mode: 'PARTICIPANT' as const, payload: {
			type: 'conversation_initiation_client_data',
			...(greeting ? { conversation_config_override: { agent: { first_message: greeting } } } : {}),
			dynamic_variables: {
				...copy.variables, user_name: consentName,
				...(scenario?.scenarios.phoneConsent ? { relish_agent_config_revision: String(scenario.revision) } : {}),
				relish_network_session: session, conversation_id: conversationId,
				relish_identity_status: 'PROVISIONAL_PHONE_ACCOUNT', call_type: 'FOUNDATION_SELF_PHONE',
				relish_terms_status: 'REQUIRED', terms_agreed: false, relish_terms_sms_status: smsStatus
			}
		} };
	} catch (cause) {
		if (cause instanceof FoundationDenied) return unavailable();
		throw cause;
	}
}

export class DorianOutboundError extends Error {
	constructor(readonly status: 404 | 409 | 502, message: string,
		readonly reason?: 'BUSY' | 'EXPIRED' | 'UNCONFIRMED') {
		super(message);
	}
}

// The server supplies the signed-in owner, agent and reservation. Reuse the
// telephone account lock so inbound and outbound cannot reserve the same slot.
export type ScheduledDorianDestination = {
	vaultId: string;
	epoch: number;
	phoneChannelId: string;
	phoneChannelGeneration: number;
};

export async function reserveDorianOutboundCall(
	ownerUserId: string, agentId: string, reference: string, expected?: ScheduledDorianDestination
) {
	const policy = currentDorianTelephonePolicy();
	if (agentId !== foundationDorianPhoneAgent() || !reference.startsWith(dorianOutboundPrefix))
		throw new FoundationDenied();
	if (!policy.valid || !conversationalPolicyEnabled())
		throw new DorianOutboundError(409, 'The current Dorian telephone terms are unavailable.');
	return withDorianCallAccount(ownerUserId, async (tx, root) => {
		if (expected && (root.vaultId !== expected.vaultId || root.epoch !== expected.epoch))
			throw new FoundationDenied();
		if (await dorianCallProcessing(tx, ownerUserId, root.vaultId, root.epoch))
			throw new DorianOutboundError(409, 'A previous call is still active or processing.', 'BUSY');
		if (!await callerHasAcceptedCurrentTerms(ownerUserId, policy, tx))
			throw new DorianOutboundError(409, 'Accept the current terms on an incoming Dorian call first.');
		const channel = expected
			? { id: expected.phoneChannelId, generation: expected.phoneChannelGeneration }
			: await findVerifiedDorianTelephoneChannel(tx, ownerUserId);
		if (!channel)
			throw new DorianOutboundError(409, 'This test requires one verified mobile on your Dev account.');
		const self = await tx.foundationSubject.findUnique({
			where: { selfUserId: ownerUserId }, select: { id: true }
		});
		if (!self) throw new FoundationDenied();
		return tx.dorianFoundationCall.create({ data: {
			ownerUserId, ...root, subjectId: self.id, agentId,
			conversationId: reference, outboundReference: reference, runKey: randomUUID(),
			phoneChannelId: channel.id, phoneChannelGeneration: channel.generation,
			phonePolicyVersion: policy.version, consentVersion: dorianConsentVersion,
			nextAttemptAt: new Date(Date.now() + 60_000)
		} });
	});
}

// The phone and browser tools share the same server-issued call credentials.
export async function reserveDorianCallback(input: {
	conversationId: string; agentId?: string; sessionToken: string; time: CallbackTime
}) {
	const recorded = await prisma.dorianFoundationCall.findUnique({ where:
		input.conversationId.startsWith(dorianOutboundPrefix) ? { outboundReference: input.conversationId } :
			{ conversationId: input.conversationId }
	});
	if (!recorded || recorded.conversationId.startsWith(dorianOutboundPrefix)) throw new FoundationDenied();
	const telephone = Boolean(recorded.phoneChannelId);
	const expectedAgent = telephone ? foundationDorianPhoneAgent() : foundationDorianAgent();
	const token = telephone ? dorianTelephoneSession(recorded) : dorianBrowserSession(recorded);
	// The routing field must agree with the recorded call when supplied.
	if (recorded.agentId !== expectedAgent ||
		(input.agentId !== undefined && input.agentId !== recorded.agentId) ||
		!sameMac(input.sessionToken, token)) throw new FoundationDenied();

	return withDorianCallAccount(recorded.ownerUserId, async (tx, root) => {
		const call = await tx.dorianFoundationCall.findUnique({ where: { id: recorded.id } });
		const phonePolicy = currentDorianTelephonePolicy();
		const sourcePolicy = telephone ? phonePolicy : currentRelishPolicy();
		if (!call || call.state !== 'QUEUED' || call.sourceId || call.lease ||
			call.vaultId !== root.vaultId || call.epoch !== root.epoch ||
			call.consentVersion !== dorianConsentVersion ||
			Date.now() - call.createdAt.getTime() >= dorianProviderWindowMs ||
			(telephone && call.phonePolicyVersion !== phonePolicy.version))
			throw new FoundationDenied();
		if (!conversationalPolicyEnabled() || !phonePolicy.valid || !sourcePolicy.valid ||
			!await callerHasAcceptedCurrentTerms(call.ownerUserId, sourcePolicy, tx) ||
			(!telephone && !await callerHasAcceptedCurrentTerms(call.ownerUserId, phonePolicy, tx)))
			return { status: 'PHONE_TERMS_REQUIRED' } as const;

		// A recognised provisional number gives continuity for inbound calls only.
		const channel = telephone
			? call.phoneChannelId && call.phoneChannelGeneration !== null && call.phoneChannelGeneration !== dorianUnverifiedPhoneGeneration
				? { id: call.phoneChannelId, generation: call.phoneChannelGeneration } : null
			: await findVerifiedDorianTelephoneChannel(tx, call.ownerUserId);
		if (!channel || !await dorianTelephoneMobile(tx, call.ownerUserId, channel.id, channel.generation))
			return { status: 'VERIFIED_MOBILE_REQUIRED' } as const;
		const existing = await tx.dorianScheduledCallback.findUnique({ where: { sourceCallId: call.id } });
		if (existing) return { status: existing.requestKey === input.time.requestKey ? 'BOOKING' : 'ALREADY_BOOKED', booking: existing } as const;
		const booking = await tx.dorianScheduledCallback.create({ data: {
			sourceCallId: call.id, phoneChannelId: channel.id, phoneChannelGeneration: channel.generation, ...input.time
		} });
		return { status: 'BOOKING', booking } as const;
	});
}

// Check current consent and the same verified channel again immediately before
// the provider request. The reserved reference cannot select another account.
export async function resolveDorianOutboundDestination(call: DorianFoundationCall) {
	const policy = currentDorianTelephonePolicy();
	if (!policy.valid || !conversationalPolicyEnabled() || policy.version !== call.phonePolicyVersion ||
		call.agentId !== foundationDorianPhoneAgent() || !call.outboundReference ||
		!call.phoneChannelId || call.phoneChannelGeneration === null) return null;
	const { ownerUserId, phoneChannelId, phoneChannelGeneration } = call;
	return withDorianCallAccount(ownerUserId, async (tx, root) => {
		if (root.vaultId !== call.vaultId || root.epoch !== call.epoch ||
			!await tx.dorianFoundationCall.findFirst({
				where: { id: call.id, ownerUserId, conversationId: call.outboundReference!, state: 'QUEUED', lease: null },
				select: { id: true }
			}) ||
			!await callerHasAcceptedCurrentTerms(ownerUserId, policy, tx)) return null;
		return dorianTelephoneMobile(tx, ownerUserId, phoneChannelId, phoneChannelGeneration);
	});
}

// The legacy consent tool delegates here only for a Foundation telephone binding.
// Its session MAC is specific to the provider conversation; no tool selects an account.
export async function acceptFoundationTelephonePolicy(input: {
	token: unknown; conversationId: unknown; agreement: unknown;
}) {
	if (typeof input.conversationId !== 'string' || !dorianConversationIdPattern.test(input.conversationId)) return null;
	const recorded = await prisma.dorianFoundationCall.findUnique({ where: { conversationId: input.conversationId } });
	if (!recorded?.phoneChannelId) return null;
	if (recorded.outboundReference) return { status: 'UNAUTHORISED' as const };
	const unavailable = { status: 'UNAUTHORISED' as const };
	if (typeof input.token !== 'string' || recorded.agentId !== foundationDorianPhoneAgent() ||
		!sameMac(input.token, dorianTelephoneSession(recorded))) return unavailable;
	if (input.agreement !== true && input.agreement !== 'yes' && input.agreement !== 'accepted')
		return { status: 'NOT_ACCEPTED' as const };
	const policy = currentDorianTelephonePolicy();
	if (!conversationalPolicyEnabled() || !policy.valid || policy.version !== recorded.phonePolicyVersion)
		return { status: 'POLICY_UNAVAILABLE' as const };
	try {
		const outcome = await withDorianCallAccount(recorded.ownerUserId, async (tx, root) => {
			const call = await tx.dorianFoundationCall.findUnique({ where: { id: recorded.id } });
			if (!call?.phoneChannelId || call.phoneChannelGeneration === null ||
				root.vaultId !== call.vaultId || root.epoch !== call.epoch ||
				Date.now() - call.createdAt.getTime() >= dorianProviderWindowMs ||
				!['AWAITING_TERMS', 'QUEUED'].includes(call.state) ||
				!await dorianTelephoneMobile(tx, call.ownerUserId, call.phoneChannelId, call.phoneChannelGeneration))
				return 'UNAUTHORISED';
			if (call.state === 'QUEUED')
				return await callerHasAcceptedCurrentTerms(call.ownerUserId, policy, tx) ? 'ACCEPTED' : 'UNAUTHORISED';

			if (await dorianCallProcessing(tx, call.ownerUserId, root.vaultId, root.epoch)) return 'PROCESSING';
			// The signed end webhook can close a pending call concurrently. The
			// conditional write prevents new consent from reactivating a closed call.
			const activated = await tx.dorianFoundationCall.updateMany({
				where: { id: call.id, state: 'AWAITING_TERMS' },
				data: { state: 'QUEUED', nextAttemptAt: new Date(Date.now() + dorianRegistrationDelay()) }
			});
			if (!activated.count) return 'UNAUTHORISED';
			await savePolicyAcceptance(policy, {
				userId: call.ownerUserId, sessionId: 'foundation-phone:' + call.id,
				conversationId: call.conversationId, method: 'VOICE_EXPLICIT'
			}, tx);
			return 'ACCEPTED';
		});
		if (outcome === 'PROCESSING') return { status: outcome, message: dorianProcessingMessage() };
		if (outcome === 'UNAUTHORISED') return unavailable;
		const context = await prepareDorianCall(recorded.id);
		return { status: 'ACCEPTED' as const, policy_version: policy.version, terms_agreed: true, startup_context: context.dynamicVariables };
	} catch (cause) {
		if (cause instanceof FoundationDenied) return unavailable;
		throw cause;
	}
}

// A Foundation-bound call must never fall through to the legacy transcript importer.
// The shared worker fetches the provider transcript and checks the exact call binding.
export async function finishFoundationTelephoneCall(conversationId: unknown, agentId: unknown, hasSpeech: boolean) {
	if (typeof conversationId !== 'string' || !dorianConversationIdPattern.test(conversationId)) return false;
	const call = await prisma.dorianFoundationCall.findUnique({ where: { conversationId },
		select: { id: true, phoneChannelId: true, agentId: true } });
	if (!call?.phoneChannelId) return false;
	if (typeof agentId === 'string' && agentId !== call.agentId) return true;
	await prisma.dorianFoundationCall.updateMany({
		where: { id: call.id, state: hasSpeech ? 'AWAITING_TERMS' : { in: ['AWAITING_TERMS', 'QUEUED'] },
			sourceId: null, lease: null },
		data: { state: 'INCOMPLETE' }
	});
	return true;
}
