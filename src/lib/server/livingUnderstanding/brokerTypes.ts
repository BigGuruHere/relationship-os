// Provider-neutral inputs shared by the two Broker analysis paths.
import type { UnderstandingCandidate } from './contracts';
import type { AssessmentModel } from './semanticAssessment';

export type BrokerModelResponse = Awaited<ReturnType<AssessmentModel>>;
export const brokerTopicPromptVersion = 'foundation-broker-topic-save-v1';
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
};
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
