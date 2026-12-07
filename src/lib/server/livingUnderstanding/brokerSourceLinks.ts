import type { BrokerTopic, ReportSection } from './brokerTypes';
import { groundingTurns, type AssessmentInput, type modelInput } from './semanticAssessment';

// A Broker paragraph is stored as one topic-level record. The source turns come
// from the accepted Broker structure, with no new model-generated links.
export function attachBrokerTopicSources(
	proposed: BrokerTopic[],
	input: AssessmentInput,
	view: ReturnType<typeof modelInput>,
	report: ReportSection
) {
	const turns = groundingTurns(input, view);
	const topics: BrokerTopic[] = [];
	const meanings = [];
	for (const topic of proposed) {
		const refs = [...new Set(topic.turns)];
		const previous = topic.effect === 'SUPERSEDED' ? view.prior.find(prior => prior.ref === topic.prior) : undefined;
		const occurredAt = input.packet.source.occurredAt;
		const outOfOrder = topic.effect === 'SUPERSEDED' &&
			(!previous?.sourceAt || !occurredAt || Date.parse(occurredAt) < Date.parse(previous.sourceAt));
		if (outOfOrder || !refs.length || refs.some(id => turns.get(id)?.role !== 'OWNER')) {
			report('Topic held for source review', [{
				title: topic.title,
				text: outOfOrder ? 'SUPERSESSION_CHRONOLOGY' : 'NO_OWNER_SUPPORT'
			}], 1, 'PARTIAL_REVIEW');
			continue;
		}
		meanings.push({
			topicIndex: topics.length,
			text: topic.prose,
			kind: 'OTHER' as const,
			basis: 'UNRESOLVED' as const,
			uncertainty: null,
			confidence: 'MEDIUM' as const,
			evidence: refs.map(turnId => ({ turnId, quote: null, role: 'SUPPORTS' as const }))
		});
		topics.push(topic);
	}
	// Prior memberships remain source dependencies for the current paragraph.
	// Broker's revised prose is authoritative and replaces the prior prose in recall.
	return { topics, meanings, retirements: [], unresolvedMentions: [] };
}
