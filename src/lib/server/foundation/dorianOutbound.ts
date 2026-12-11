import { randomUUID } from 'node:crypto';
import { prisma } from '$lib/db';
import { callerHasAcceptedCurrentTerms, conversationalPolicyEnabled, currentDorianTelephonePolicy } from '$lib/server/core/relishCallPolicy';
import { dialElevenLabsSip } from '$lib/server/integrations/elevenlabs/outboundCall';
import { dorianTelephoneMobile } from './accountChannels';
import { dorianConsentVersion, foundationDorianAvailable, foundationDorianPhoneAgent } from './dorianCallConfig';
import { dorianCallProcessing, prepareDorianCall } from './dorianCalls';
import { dorianConversationIdPattern, dorianOutboundPrefix, dorianTelephoneSession } from './dorianCallSession';
import { FoundationDenied, runFoundationBoundary } from './internal';
import { withDorianCallAccount } from './policy';

function outboundConfig(locals: App.Locals, url: URL) {
	const agentId = foundationDorianPhoneAgent();
	const phoneNumberId = process.env.ELEVENLABS_OUTBOUND_PHONE_NUMBER_ID?.trim();
	if (locals.env !== 'dev' || locals.user?.role !== 'owner' ||
		!foundationDorianAvailable(locals, url) || !agentId || !phoneNumberId ||
		!process.env.ELEVENLABS_API_KEY?.trim()) return null;
	return { agentId, phoneNumberId };
}

export const canTestDorianOutbound = (locals: App.Locals, url: URL) => Boolean(outboundConfig(locals, url));

export class DorianOutboundError extends Error {
	constructor(readonly status: 404 | 409 | 502, message: string) {
		super(message);
	}
}

export async function startDorianOutbound(locals: App.Locals, url: URL, fetcher: typeof fetch = fetch) {
	const config = outboundConfig(locals, url);
	if (!config || !locals.user) throw new DorianOutboundError(404, 'Outbound calling is unavailable.');
	const ownerUserId = locals.user.id;
	const policy = currentDorianTelephonePolicy();
	if (!policy.valid || !conversationalPolicyEnabled())
		throw new DorianOutboundError(409, 'The current Dorian telephone terms are unavailable.');

	// Reserve the active-call slot atomically. The form supplies no account or destination.
	const reference = dorianOutboundPrefix + randomUUID();
	const call = await withDorianCallAccount(ownerUserId, async (tx, root) => {
		if (await dorianCallProcessing(tx, ownerUserId, root.vaultId, root.epoch))
			throw new DorianOutboundError(409, 'A previous call is still active or processing.');
		if (!await callerHasAcceptedCurrentTerms(ownerUserId, policy, tx))
			throw new DorianOutboundError(409, 'Accept the current terms on an incoming Dorian call first.');
		const channels = await runFoundationBoundary({ ownerUserId, mode: 'ACCOUNT_CHANNEL' }, () =>
			tx.foundationAccountChannel.findMany({
				where: { type: 'PHONE', status: 'VERIFIED' }, select: { id: true, generation: true }, take: 2
			})
		);
		if (channels.length !== 1)
			throw new DorianOutboundError(409, 'This test requires one verified mobile on your Dev account.');
		const channel = channels[0];
		const self = await tx.foundationSubject.findUnique({
			where: { selfUserId: ownerUserId }, select: { id: true }
		});
		if (!self) throw new FoundationDenied();
		return tx.dorianFoundationCall.create({ data: {
			ownerUserId, ...root, subjectId: self.id, agentId: config.agentId,
			conversationId: reference, outboundReference: reference, runKey: randomUUID(),
			phoneChannelId: channel.id, phoneChannelGeneration: channel.generation,
			phonePolicyVersion: policy.version, consentVersion: dorianConsentVersion,
			nextAttemptAt: new Date(Date.now() + 60_000)
		} });
	});
	const reservation = { id: call.id, conversationId: reference, state: 'QUEUED' as const, lease: null };
	let submitted = false;
	try {
		const context = await prepareDorianCall(call.id);
		const phone = await withDorianCallAccount(ownerUserId, async (tx, root) => {
			if (root.vaultId !== call.vaultId || root.epoch !== call.epoch ||
				!await tx.dorianFoundationCall.findFirst({ where: reservation, select: { id: true } }) ||
				!await callerHasAcceptedCurrentTerms(ownerUserId, policy, tx)) throw new FoundationDenied();
			return dorianTelephoneMobile(tx, ownerUserId, call.phoneChannelId!, call.phoneChannelGeneration!);
		});
		if (!phone) throw new DorianOutboundError(409, 'Verify your mobile before testing an outbound call.');
		submitted = true;
		const response = await dialElevenLabsSip({
			agent_id: config.agentId, agent_phone_number_id: config.phoneNumberId, to_number: phone,
			async: true,
			conversation_initiation_client_data: {
				dynamic_variables: {
					...context.dynamicVariables,
					conversation_id: reference,
					relish_network_session: dorianTelephoneSession(call),
					call_instruction: context.dynamicVariables.call_instruction +
						' This is a requested outbound test call. Confirm the person was expecting the call before using their private context. If a different person or voicemail answers, end the call without sharing private information.'
				},
				conversation_config_override: { agent: { first_message: 'Hi, it’s Dorian from Relish. Were you expecting a call from me?' } }
			}
		}, fetcher, 12_000);
		if (!response.ok && response.status >= 400 && response.status < 500 && response.status !== 408) {
			submitted = false;
			throw new DorianOutboundError(502, 'ElevenLabs rejected the call request. Check the Dev phone and agent configuration.');
		}
		const result = await response.json();
		if (!response.ok || result?.success !== true || typeof result.conversation_id !== 'string' ||
			!dorianConversationIdPattern.test(result.conversation_id) || result.conversation_id.startsWith(dorianOutboundPrefix))
			throw new Error('Outbound request was not confirmed.');

		// Keep the tool reference stable and bind transcript ingestion to the provider ID.
		const bound = await prisma.dorianFoundationCall.updateMany({
			where: reservation, data: { conversationId: result.conversation_id }
		});
		if (!bound.count) throw new Error('Outbound reservation expired.');
		return { id: call.id };
	} catch (cause) {
		if (!submitted) {
			await prisma.dorianFoundationCall.updateMany({ where: reservation, data: { state: 'INCOMPLETE' } });
			throw cause;
		}
		// A timeout may mean the call is already ringing. Leave the short reservation
		// in place and never submit an automatic duplicate dial request.
		throw new DorianOutboundError(502, 'The provider did not confirm the request. Wait to see whether your phone rings.');
	}
}
