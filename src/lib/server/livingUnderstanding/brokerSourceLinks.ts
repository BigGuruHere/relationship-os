import { z } from 'zod';
import type { BrokerTopic, ReportSection } from './brokerTypes';
import {
	AssessmentError, composition, decomposition, groundMeaningEvidence, groundingTurns,
	type AssessmentInput, type modelInput
} from './semanticAssessment';

const meaning = decomposition.shape.meanings.element.shape;
const sourceMeanings = z.array(z.strictObject({
	text: meaning.text,
	basis: meaning.basis,
	turnIds: z.array(z.string().min(1)).min(1).max(12)
})).min(1).max(96);
const retire = composition.shape.topics.element.shape.retire;
type LinkedMeaning = Omit<z.infer<typeof decomposition>['meanings'][number], 'id' | 'destination' | 'area' | 'topic'> & {
	topicIndex: number;
};

export function verifyBrokerSourceLinks(
	proposed: BrokerTopic[],
	input: AssessmentInput,
	view: ReturnType<typeof modelInput>,
	report: ReportSection
) {
	const turns = groundingTurns(input, view);
	const topics: BrokerTopic[] = [];
	const meanings: LinkedMeaning[] = [];
	const retirements: (z.infer<typeof retire>[number] & { topicIndex: number })[] = [];
	for (const topic of proposed) {
		try {
			const links = sourceMeanings.safeParse(topic.sourceMeanings);
			if (!links.success || meanings.length + links.data.length > 96)
				throw new AssessmentError('INVALID_SOURCE_LINK');
			const retired = retire.safeParse(topic.retirements ?? []);
			if (!retired.success) throw new AssessmentError('UNSUPPORTED_RETIREMENT');
			if (topic.effect === 'SUPERSEDED') {
				// A correction can only retire identified prior statements with dated participant evidence.
				const previous = view.prior.find(prior => prior.ref === topic.prior);
				const occurredAt = input.packet.source.occurredAt;
				if (!previous?.sourceAt || !occurredAt || Date.parse(occurredAt) < Date.parse(previous.sourceAt) ||
					!retired.data.length || new Set(retired.data.map(row => row.meaning)).size !== retired.data.length ||
					retired.data.some(row => !previous.meanings.some(item => item.ref === row.meaning)))
					throw new AssessmentError('UNSUPPORTED_RETIREMENT');
			} else if (retired.data.length) throw new AssessmentError('UNSUPPORTED_RETIREMENT');

			const topicIndex = topics.length;
			const linked = links.data.map(({ text, basis, turnIds }): LinkedMeaning => {
				if (!topic.prose.includes(text) || turnIds.some(id => !topic.turns.includes(id)))
					throw new AssessmentError('INVALID_SOURCE_LINK');
				// Resolve the original whole turn server-side. A bare acknowledgement and an
				// agent's words cannot become evidence of the participant's view.
				const evidence = [...new Set(turnIds)].map(turnId => ({
					turnId, quote: null, role: 'SUPPORTS' as const
				}));
				groundMeaningEvidence(input.packet.source.versionId, view, turns, evidence);
				return { topicIndex, text, basis, kind: 'OTHER', uncertainty: null, confidence: 'MEDIUM', evidence };
			});
			topics.push(topic);
			meanings.push(...linked);
			retirements.push(...retired.data.map(row => ({ ...row, topicIndex })));
		} catch (error) {
			if (!(error instanceof AssessmentError)) throw error;
			report('Topic held for source review', [{ title: topic.title, text: error.reason }], 1, 'PARTIAL_REVIEW');
		}
	}
	return { topics, meanings, retirements, unresolvedMentions: [] };
}

export function brokerContextualLinks(topics: BrokerTopic[], meanings: LinkedMeaning[]) {
	const links = new Map<number, number>();
	for (const [index, meaning] of meanings.entries()) {
		const structure = topics[meaning.topicIndex]?.structure;
		const homes = new Set(structure?.contextualHomes
			.filter(row => row.text === meaning.text).map(row => row.home));
		if (homes.size !== 1) continue;
		const [home] = homes;
		const candidates = meanings.flatMap((candidate, i) => {
			const canonical = topics[candidate.topicIndex]?.structure;
			// A contextual membership may share a record only when the structural
			// mapping and the exact participant evidence agree in both topics.
			return canonical?.label === home && candidate.text === meaning.text && candidate.basis === meaning.basis &&
				!canonical.contextualHomes.some(row => row.text === candidate.text) &&
				candidate.evidence.length === meaning.evidence.length &&
				candidate.evidence.every(item => meaning.evidence.some(other => other.turnId === item.turnId))
				? [i] : [];
		});
		if (candidates.length === 1) links.set(index, candidates[0]);
	}
	return links;
}
