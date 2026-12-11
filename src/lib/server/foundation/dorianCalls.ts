import { encrypt } from '$lib/crypto';
import { AsyncResource } from 'node:async_hooks';
import { usesDorianEventDispatch } from './dorianDispatchMode.mjs';
import { randomUUID } from 'node:crypto';
import { prisma, type AppTransactionClient } from '$lib/db';
import { fetchElevenLabsConversation } from '$lib/server/integrations/elevenlabs/conversation';
import { capturedPeopleConversation } from '$lib/server/integrations/elevenlabs/peopleWebNote';
import { AssessmentError, type AssessmentStagePanel } from '$lib/server/livingUnderstanding/semanticAssessment';
import { readDorianRecentConversation, saveDorianLastCallSummary, saveDorianSelfConversation } from './conversations';
import {
	dorianAutomaticLuEnabled, dorianConsentVersion, dorianIndependentEvidenceReviewEnabled,
	dorianProviderWindowMs, dorianProcessingMessage, foundationDorianAgent
} from './dorianCallConfig';
import { aad, FoundationConflict } from './evidenceRecords';
import { dorianOutboundPrefix } from './dorianCallSession';
import { readDorianNames } from './dorianPreferredName';
import { FoundationDenied } from './internal';
import { runFoundationConversationAssessment } from './luAssessment';
import { automaticallyApplyDorianLu, readDorianContinuity } from './livingUnderstanding';
import { dorianGreetingName, foundationCallInitiation, type FoundationCallPurpose } from '../integrations/elevenlabs/foundationCallContext';
import { readFoundationDorianScenarios, syncFoundationDorianConfigSnapshots } from '../integrations/elevenlabs/dorianControlPlane';
import { foundationScenarioCopy } from '../integrations/elevenlabs/foundationScenarioCopy';
import { resolveDorianCallAccess, withFoundationAccess, type FoundationAccess } from './policy';

// Used for both transports. The final check runs under the Foundation account lock.
export function dorianCallProcessing(db: Pick<AppTransactionClient, 'dorianFoundationCall'>, ownerUserId: string, vaultId: string, epoch: number) {
	return db.dorianFoundationCall.findFirst({
		where: { ownerUserId, vaultId, epoch, state: 'QUEUED',
			OR: [{ sourceId: { not: null } }, { createdAt: { gt: new Date(Date.now() - dorianProviderWindowMs) } }] },
		select: { id: true }
	});
}

export class DorianCallProcessing extends Error {}

async function webProcessingMessage(tx: AppTransactionClient, access: FoundationAccess) {
	const name = dorianGreetingName(await readDorianNames(tx, access));
	return dorianProcessingMessage(name, 'try again');
}

export function readDorianWebProcessingMessage(access: FoundationAccess) {
	return withFoundationAccess(access, 'READ', tx => webProcessingMessage(tx, access));
}

export function registerDorianCall(access: FoundationAccess, agentId: string, conversationId: string) {
	return withFoundationAccess(access, 'READ', async (tx) => {
		if (agentId !== foundationDorianAgent() || !/^conv_[a-z0-9_-]{1,235}$/i.test(conversationId))
			throw new FoundationDenied();
		if (await dorianCallProcessing(tx, access.ownerUserId, access.vaultId, access.epoch))
			throw new DorianCallProcessing(await webProcessingMessage(tx, access));
		const self = await tx.foundationSubject.findFirst({
			where: { selfUserId: access.ownerUserId, kind: 'PERSON', state: 'ACTIVE' }, select: { id: true }
		});
		if (!self) throw new FoundationDenied();
		return tx.dorianFoundationCall.create({
			data: {
				ownerUserId: access.ownerUserId, vaultId: access.vaultId, epoch: access.epoch,
				subjectId: self.id, conversationId, agentId, consentVersion: dorianConsentVersion,
				runKey: randomUUID(), nextAttemptAt: new Date(Date.now() + dorianRegistrationDelay())
			}
		});
	});
}

// Webhook delivery is the normal wake-up. Allow time for it before checking a
// registered call whose completion event might never arrive.
export const dorianRegistrationDelay = () => usesDorianEventDispatch() ? 120_000 : 20_000;

const dispatcher = new AsyncResource('DorianDueCalls');
let wakeTimer: ReturnType<typeof setTimeout> | undefined;
let wakeAt = Infinity;
let draining = false;
let nextConfigRefresh = 0;

export function refreshDorianConfigOnDemand() {
	if (!usesDorianEventDispatch() || !foundationDorianAgent() || Date.now() < nextConfigRefresh) return;
	nextConfigRefresh = Date.now() + 60_000;
	void syncFoundationDorianConfigSnapshots()
		.catch(() => console.warn('[Dorian Foundation] Console snapshot refresh failed.'));
}

export function wakeDorianDispatch(delay = 0) {
	if (!usesDorianEventDispatch() || !foundationDorianAgent()) return;
	const dueAt = Date.now() + delay;
	if (wakeAt <= dueAt) return;
	wakeAt = dueAt;
	if (draining) return;
	clearTimeout(wakeTimer);
	// Start work outside any request's account or workspace scope.
	dispatcher.runInAsyncScope(() => {
		wakeTimer = setTimeout(() => void drainDorianCalls(), Math.max(0, wakeAt - Date.now()));
		wakeTimer.unref();
	});
}

async function drainDorianCalls() {
	draining = true;
	wakeAt = Infinity;
	try {
		while (await processDorianFoundationCall()) { /* Drain durable due jobs. */ }
		const next = await prisma.dorianFoundationCall.findFirst({
			where: { state: 'QUEUED' }, orderBy: { nextAttemptAt: 'asc' }, select: { nextAttemptAt: true }
		});
		if (next) wakeDorianDispatch(Math.max(0, next.nextAttemptAt.getTime() - Date.now()));
	} catch {
		console.error('[Dorian Foundation] Dispatch failed. Retrying.');
		wakeDorianDispatch(60_000);
	} finally {
		draining = false;
		const pending = wakeAt;
		wakeAt = Infinity;
		if (Number.isFinite(pending)) wakeDorianDispatch(Math.max(0, pending - Date.now()));
	}
}

// The signed provider event advances a registered call. The existing worker
// owns transcript validation, consent, leases and retry backoff.
export async function recordFoundationPostCall(conversationId: unknown, agentId: unknown, hasSpeech: boolean | undefined) {
	if (typeof conversationId !== 'string' || !/^conv_[a-z0-9_-]{1,235}$/i.test(conversationId)) return false;
	const call = await prisma.dorianFoundationCall.findUnique({
		where: { conversationId }, select: { id: true, agentId: true }
	});
	if (!call) return false;
	// Consume known Foundation IDs even on mismatch to prevent a legacy import.
	if (agentId !== call.agentId || hasSpeech === undefined) return true;
	const unclaimed = { id: call.id, sourceId: null, lease: null };
	await prisma.dorianFoundationCall.updateMany({
		where: { ...unclaimed, state: hasSpeech ? 'AWAITING_TERMS' : { in: ['AWAITING_TERMS', 'QUEUED'] } },
		data: { state: 'INCOMPLETE' }
	});
	if (hasSpeech) {
		const now = new Date();
		await prisma.dorianFoundationCall.updateMany({
			where: { ...unclaimed, state: 'QUEUED', failures: 0, nextAttemptAt: { gt: now } },
			data: { nextAttemptAt: now }
		});
		wakeDorianDispatch();
	}
	return true;
}

const unconnectedLaunchWindowMs = 2 * 60_000;
const retryableAssessment = new Set(['MODEL_TIMEOUT', 'MODEL_UNAVAILABLE', 'MODEL_FAILURE', 'MODEL_ERROR']);

export async function processDorianFoundationCall(fetchConversation = fetchElevenLabsConversation) {
	if (!foundationDorianAgent()) return false;
	const due = { state: 'QUEUED' as const, nextAttemptAt: { lte: new Date() } };
	const call = await prisma.dorianFoundationCall.findFirst({
		where: due, orderBy: [{ nextAttemptAt: 'asc' }, { createdAt: 'asc' }]
	});
	if (!call) return false;
	const lease = randomUUID();
	// The lease comfortably covers the bounded assessment. Expiry recovers a crashed worker.
	const claim = await prisma.dorianFoundationCall.updateMany({
		where: { id: call.id, ...due }, data: { lease, analysisStage: call.sourceId ? 'Preparing transcript' : 'Retrieving transcript', nextAttemptAt: new Date(Date.now() + 6 * 60_000) }
	});
	if (!claim.count) return true;
	const where = { id: call.id, state: 'QUEUED' as const, lease };
	// A dial request may time out or the process may restart before ElevenLabs returns
	// its ID. Expire that reservation without fetching a synthetic conversation.
	if (call.conversationId.startsWith(dorianOutboundPrefix)) {
		await prisma.dorianFoundationCall.updateMany({ where, data: { state: 'INCOMPLETE', lease: null } });
		return true;
	}
	const after = (ms: number) => new Date(Date.now() + ms);
	const grant = { kind: 'worker' as const, lease };
	const stageReview: AssessmentStagePanel[] = [];
	let publishedCount = 0;
	const findingsAad = aad(call, 'DorianFoundationCall', 'analysisFindingsEnc', call.id);
	function pendingFindings() {
		if (stageReview.length === publishedCount) return {};
		return { analysisFindingsEnc: encrypt(JSON.stringify(stageReview),
			findingsAad) };
	}
	// Only the current worker can publish progress. Encrypt private findings before publishing them.
	async function progress(analysisStage: string) {
		const updated = await prisma.dorianFoundationCall.updateMany({ where, data: { analysisStage, ...pendingFindings() } });
		if (!updated.count) throw new FoundationConflict();
		publishedCount = stageReview.length;
	}
	let sourceId = call.sourceId;
	try {
		if (!sourceId) {
			const access = await resolveDorianCallAccess(call.id, grant, 'SAVE_CONVERSATION');
			const data = await fetchConversation(call.conversationId, undefined, fetch, AbortSignal.timeout(8000));
			const age = Date.now() - call.createdAt.getTime();
			// A browser token can be abandoned before WebRTC connects. Release
			// that reservation without waiting out the full transcript window.
			const expired = age >= dorianProviderWindowMs ||
				(data.status === 'initiated' && age >= unconnectedLaunchWindowMs);
			if (data.status !== 'done') {
				await prisma.dorianFoundationCall.updateMany({ where, data: {
					lease: null, failures: 0, nextAttemptAt: after(30_000),
					...(expired || data.status === 'failed' ? { state: 'INCOMPLETE' } : {})
				} });
				return true;
			}
			const capture = capturedPeopleConversation(data, call.conversationId, call.agentId);
			if (!capture.turns.length) {
				await prisma.dorianFoundationCall.updateMany({ where, data: { state: 'INCOMPLETE', lease: null } });
				return true;
			}
			({ sourceId } = await saveDorianSelfConversation(access, capture));
			const done = capture.completeness !== 'COMPLETE';
			const attached = await prisma.dorianFoundationCall.updateMany({
				where, data: { sourceId, ...(done ? { state: 'INCOMPLETE', lease: null } : {}) }
			});
			if (done || !attached.count) return true;
		}
		const [prepare, store] = await Promise.all([
			resolveDorianCallAccess(call.id, grant, 'PREPARE_LU'),
			resolveDorianCallAccess(call.id, grant, 'STORE_LU_CANDIDATE')
		]);
		const automatic = dorianAutomaticLuEnabled();
		// While LU runs, prepare the optional handoff under the same worker lease.
		// Settle it before releasing the call; a failed handoff never fails LU processing.
		const handoff = automatic ? saveDorianLastCallSummary(prepare).catch(() => {}) : undefined;
		const result = await runFoundationConversationAssessment(prepare, store, call.subjectId, sourceId,
			call.runKey, { method: automatic ? 'BROKER' : 'SELF_TOPICS', stageReview, failureReference: randomUUID(), allowPartial: automatic,
				saveBrokerTopics: automatic && !dorianIndependentEvidenceReviewEnabled(),
				onStage: (stage, repair) => progress(repair ? 'Repairing draft' : {
					decompose: 'Discovering topics',
					compose: 'Writing topic updates',
					audit: 'Checking structure and evidence'
				}[stage])
			}).finally(() => handoff);
		if (automatic && result.outcome === 'READY') {
			await progress('Saving Living Understanding');
			const approval = await resolveDorianCallAccess(call.id, grant, 'APPROVE_LU');
			await automaticallyApplyDorianLu(approval, result.candidateId);
			return true;
		}
		await prisma.dorianFoundationCall.updateMany({
			where, data: { state: result.outcome === 'READY' ? 'READY' : 'NO_CHANGE', candidateId: result.candidateId, lease: null, analysisIssue: null, analysisFindingsEnc: null }
		});
	} catch (cause) {
		// Evidence or audit failures are held for inspection. Retry transient failures
		// and stale baselines with the same transcript and bounded backoff.
		const held = cause instanceof AssessmentError && !retryableAssessment.has(cause.reason);
		const failures = call.failures + 1;
		const stop = held || cause instanceof FoundationDenied || failures >= 6;
		await prisma.dorianFoundationCall.updateMany({ where, data: {
			lease: null, failures, ...pendingFindings(),
			analysisIssue: cause instanceof AssessmentError && /^[A-Z_]+$/.test(cause.reason)
				? cause.reason : cause instanceof FoundationConflict ? 'BASELINE_CHANGED'
				: cause instanceof FoundationDenied ? 'ACCESS_UNAVAILABLE' : 'PROCESSING_ERROR',
			nextAttemptAt: after(30_000 * Math.min(failures, 6)),
			...(stop ? { state: held ? 'HELD' : 'FAILED' } : {}),
			...(cause instanceof FoundationConflict ? { runKey: randomUUID() } : {})
		} });
	}
	return true;
}

// Recheck the issued call grant inside the transaction before replacing a queue entry.
export async function requeueDorianAnalysis(access: FoundationAccess, replayState?: 'REVIEWED' | 'NO_CHANGE') {
	const call = access.dorian;
	if (!call?.sourceId) throw new FoundationDenied();
	await withFoundationAccess(access, 'STORE_LU_CANDIDATE', async (tx) => {
		// A replay runs against the current baseline and must have the account to itself.
		if (replayState && (access.actorId !== access.ownerUserId ||
			await dorianCallProcessing(tx, access.ownerUserId, access.vaultId, access.epoch)))
			throw new FoundationConflict();
		const changed = await tx.dorianFoundationCall.updateMany({
			where: { id: call.id, state: replayState ?? { in: ['FAILED', 'HELD', 'READY'] }, candidateId: call.candidateId },
			data: { state: 'QUEUED', candidateId: null, lease: null, failures: 0, analysisStage: null, analysisIssue: null, analysisFindingsEnc: null,
				nextAttemptAt: new Date(), runKey: randomUUID() }
		});
		if (!changed.count) throw new FoundationConflict();
	});
	wakeDorianDispatch();
}

// Only a server-registered, consented call can select the account and private context.
export async function prepareDorianCall(id: string, purpose?: FoundationCallPurpose) {
	const access = await resolveDorianCallAccess(id, { kind: 'launch' }, 'READ_LU');
	refreshDorianConfigOnDemand();
	wakeDorianDispatch(dorianRegistrationDelay());
	const topics = await readDorianContinuity(access);
	const recent = await readDorianRecentConversation(
		await resolveDorianCallAccess(id, { kind: 'launch' }, 'READ_CONVERSATION'), !dorianAutomaticLuEnabled());
	const names = await withFoundationAccess(access, 'READ_LU', tx => readDorianNames(tx, access));
	const telephone = access.dorian?.telephone ?? false;
	const published = access.dorian && await readFoundationDorianScenarios(access.dorian.agentId);
	return foundationCallInitiation({ ...names, topics, ...recent,
		channel: telephone ? 'TELEPHONE' : 'WEB', purpose,
		...(published ? { copy: foundationScenarioCopy(published.scenarios, telephone, recent.returning),
			revision: published.revision } : {}) });
}
