import { prisma, type AppTransactionClient } from '$lib/db';
import { callerHasAcceptedCurrentTerms, conversationalPolicyEnabled, currentDorianTelephonePolicy, currentRelishPolicy } from '$lib/server/core/relishCallPolicy';
import { normalizePreferredName } from '$lib/server/integrations/elevenlabs/preferredName';
import { dorianTelephoneMobile } from './accountChannels';
import { dorianConsentVersion, dorianProviderWindowMs, foundationDorianAgent, foundationDorianPhoneAgent } from './dorianCallConfig';
import { dorianBrowserSession, dorianConversationIdPattern, dorianOutboundPrefix, dorianTelephoneSession } from './dorianCallSession';
import { open, sameMac, seal } from './exchangeCrypto';
import { FoundationDenied, runFoundationBoundary } from './internal';
import { withDorianCallAccount } from './policy';

type Custody = { ownerUserId: string; vaultId: string };
type PersonDetails = { version: 1; kind: 'PERSON_DETAILS'; dorianPreferredName?: string };

const selfWhere = (root: Custody) => ({
	ownerUserId: root.ownerUserId, vaultId: root.vaultId, selfUserId: root.ownerUserId, kind: 'PERSON' as const, state: 'ACTIVE' as const
});
const readSelfDetails = (tx: AppTransactionClient, root: Custody) => tx.foundationSubject.findFirst({
	where: selfWhere(root), select: { id: true, detailsEnc: true }
});

function personDetails(root: Custody, self: { id: string; detailsEnc: string | null }): PersonDetails {
	if (!self.detailsEnc) return { version: 1, kind: 'PERSON_DETAILS' };
	const details = open('FoundationSubject', 'detailsEnc', root, self.id, self.detailsEnc) as PersonDetails | null;
	if (!details || details.version !== 1 || details.kind !== 'PERSON_DETAILS') throw new FoundationDenied();
	return details;
}

export async function readDorianNames(tx: AppTransactionClient, root: Custody) {
	const self = await readSelfDetails(tx, root);
	if (self) {
		const preferred = normalizePreferredName(personDetails(root, self).dorianPreferredName);
		if (preferred) return { name: '', preferredName: preferred };
	}
	const profile = await tx.profile.findFirst({
		where: { userId: root.ownerUserId, isDefault: true },
		select: { displayName: true }, orderBy: { id: 'asc' }
	});
	return { name: profile?.displayName ?? '' };
}

// Match a Foundation call before considering the legacy name tool. A recognised
// call with invalid credentials must never fall through to a different account.
export async function saveFoundationDorianPreferredName(input: {
	sessionToken: unknown; conversationId: unknown; preferredName: unknown;
}) {
	if (typeof input.conversationId !== 'string' || !dorianConversationIdPattern.test(input.conversationId)) return null;
	const recorded = await prisma.dorianFoundationCall.findUnique({ where:
		input.conversationId.startsWith(dorianOutboundPrefix) ? { outboundReference: input.conversationId } :
			{ conversationId: input.conversationId }
	});
	if (!recorded) return null;
	const denied = { status: 'UNAUTHORISED' as const };
	const token = input.sessionToken;
	const telephone = Boolean(recorded.phoneChannelId);
	if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token) ||
		recorded.agentId !== (telephone ? foundationDorianPhoneAgent() : foundationDorianAgent())) return denied;

	try {
		if (!sameMac(token, telephone ? dorianTelephoneSession(recorded) : dorianBrowserSession(recorded))) return denied;
		const name = normalizePreferredName(input.preferredName);
		if (!name) return { status: 'INVALID_NAME' as const };
		return await withDorianCallAccount(recorded.ownerUserId, async (tx, scope) => {
			const call = await tx.dorianFoundationCall.findUnique({ where: { id: recorded.id } });
			if (!call || call.conversationId.startsWith(dorianOutboundPrefix) || call.vaultId !== scope.vaultId || call.epoch !== scope.epoch ||
				call.consentVersion !== dorianConsentVersion || !['QUEUED', 'AWAITING_TERMS'].includes(call.state) ||
				call.sourceId || call.lease || Date.now() - call.createdAt.getTime() >= dorianProviderWindowMs) return denied;
			const policy = telephone ? currentDorianTelephonePolicy() : currentRelishPolicy();
			if (telephone && (!call.phoneChannelId || call.phoneChannelGeneration === null ||
				!conversationalPolicyEnabled() || call.phonePolicyVersion !== policy.version ||
				!await dorianTelephoneMobile(tx, call.ownerUserId, call.phoneChannelId, call.phoneChannelGeneration))) return denied;
			if (call.state !== 'QUEUED' || !await callerHasAcceptedCurrentTerms(call.ownerUserId, policy, tx))
				return { status: 'POLICY_REQUIRED' as const };
			// The signed end webhook can close a call without the account lock.
			// Claim the same call row before accepting a name from its tool.
			const active = await tx.dorianFoundationCall.updateMany({
				where: { id: call.id, state: 'QUEUED', sourceId: null, lease: null },
				data: { state: 'QUEUED' }
			});
			if (!active.count) return denied;
			const root = { ownerUserId: call.ownerUserId, vaultId: scope.vaultId };
			const self = await readSelfDetails(tx, root);
			if (!self || self.id !== call.subjectId) return denied;
			const details = { ...personDetails(root, self), dorianPreferredName: name };
			const saved = await runFoundationBoundary({ ...root, mode: 'DORIAN_PREFERRED_NAME' }, () =>
				tx.foundationSubject.updateMany({
					where: { ...selfWhere(root), id: self.id },
					data: { detailsEnc: seal('FoundationSubject', 'detailsEnc', root, self.id, details) }
				})
			);
			return saved.count === 1 ? { status: 'SAVED' as const, preferredName: name } : denied;
		});
	} catch (cause) {
		if (cause instanceof FoundationDenied) return denied;
		throw cause;
	}
}
