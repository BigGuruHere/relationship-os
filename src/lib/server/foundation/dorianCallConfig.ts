import { resolveOrigin, type RuntimeEnv } from '$lib/env';

export const dorianConsentVersion = 1;

export function foundationDorianAgent() {
	return process.env.RELISH_FOUNDATION_DORIAN === 'YES' && process.env.RELISH_FOUNDATION_DORIAN_TOOL_SECRET?.trim()
		? process.env.RELISH_FOUNDATION_DORIAN_AGENT_ID?.trim() || null
		: null;
}

// Browser and provider requests must both target the canonical deployment origin.
export function foundationDorianOriginAllowed(env: RuntimeEnv, url: URL) {
	return (env === 'dev' || env === 'prod') && url.origin === resolveOrigin(env);
}

export function foundationDorianAvailable(locals: App.Locals, url: URL) {
	return Boolean(locals.user && locals.sessionId &&
		foundationDorianOriginAllowed(locals.env, url) && foundationDorianAgent());
}

// Opt in on the shared inbound Dorian agent. Its ID must differ from the browser agent.
export function foundationDorianPhoneAgent() {
	const browserAgent = foundationDorianAgent();
	const phoneAgent = process.env.RELISH_FOUNDATION_DORIAN_PHONE_AGENT_ID?.trim();
	return browserAgent && phoneAgent && phoneAgent !== browserAgent ? phoneAgent : null;
}

export const dorianPhoneFirstEnabled = () => process.env.RELISH_DORIAN_PHONE_FIRST === 'YES';
export const dorianAutomaticLuEnabled = () => process.env.RELISH_FOUNDATION_DORIAN_AUTO_LU === 'YES';
// Restore the independent model review for automatic jobs when needed.
export const dorianIndependentEvidenceReviewEnabled = () => process.env.RELISH_FOUNDATION_DORIAN_EVIDENCE_REVIEW === 'YES';
export const dorianUnverifiedPhoneGeneration = -1;

export function dorianProcessingMessage(name = 'there', retry = 'call me back') {
	return 'Hi ' + (name || 'there') + ', I’m just processing our last conversation. Would you be able to ' + retry + ' in a few minutes?';
}
export const dorianProviderWindowMs = 2 * 60 * 60_000;

// Imported jobs have no live provider session.
export const dorianImportPrefix = 'import_';

// Surface unresolved or partial analysis on the private operator review.
export function dorianAnalysisIssueForReview(state: string, issue: string | null) {
	if (['QUEUED', 'HELD', 'FAILED'].includes(state)) return issue;
	return state === 'REVIEWED' && (issue === 'PARTIAL_REVIEW' || issue === 'REPAIR_INCOMPLETE') ? issue : null;
}
