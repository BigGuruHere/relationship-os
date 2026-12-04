// Provider-neutral inputs shared by the two Broker analysis paths.
import type { UnderstandingCandidate } from './contracts';
import type { AssessmentModel } from './semanticAssessment';

export type BrokerModelResponse = Awaited<ReturnType<AssessmentModel>>;
export const brokerLinkedPromptVersion = 'foundation-broker-source-links-v1';
export type BrokerRetryCheckpoint = {
	runKey: string;
	promptVersion: string;
	model: string | undefined;
	responses: [string, BrokerModelResponse][];
};
type Topic = UnderstandingCandidate['streams'][number]['topics'][number];
export type EvidenceTurn = { id: string; speaker: string; text: string; target: boolean };
export type TurnPacket = {
	turns: EvidenceTurn[];
	targetTurns: EvidenceTurn[];
	targetSpeaker: string;
};
export type BrokerTopic = {
	prior: string | null;
	area: string;
	title: string;
	prose: string;
	timeScope: Topic['timeScope'];
	effect: Topic['effect'];
	turns: string[];
	sourceMeanings?: unknown;
	retirements?: unknown;
	structure?: { label: string; contextualHomes: { text: string; home: string }[] };
};
// These fields travel with the final Broker paragraph, using turn IDs instead of copied quotes.
export const brokerSourceMeaningsShape = {
	sourceMeanings: [{
		text: 'Exact passage from the final paragraph expressing one new or reinforced meaning',
		basis: 'DIRECT_ACCOUNT | REPORTED_ASSERTION | EXPRESSED_OPINION | UNRESOLVED',
		turnIds: ['Exact supporting participant turn ID from the topic evidence']
	}]
};
export const brokerSourceMeaningsPrompt =
	'For each final paragraph return sourceMeanings with one entry for each new or reinforced meaning. Copy the exact passage from the final paragraph and cite the participant turn IDs that directly support that passage. Preserve attribution, qualifications and uncertainty. Do not cite greetings, short assent or agent turns. Skip prior-only meanings and use an empty list if no new or reinforced meaning is supported.';
// These sections are stored in the private receipt, never in operational logs.
export type ReportSection = (
	heading: string,
	items: { title: string; text: string }[],
	attempt?: number,
	reason?: string
) => void;
export type Generate = <T>(request: {
	purpose: string;
	systemPrompt: string;
	userPrompt: string;
	outputSchema: object;
}) => Promise<{ structured: T }>;
export function renderTurns(turns: EvidenceTurn[]) {
	return turns.map((turn) => '[' + turn.id + ' ' + turn.speaker + '] ' + turn.text).join('\n\n');
}

// Bind each generated candidate to this method and the worker's leased run.
export function brokerRequestKey(runKey: string) {
	return 'broker-v1:' + runKey;
}
