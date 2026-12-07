import { validateTopicRestructureDraft } from './revisionPolicy.mjs';

type Draft = { topicAudits?: unknown; proposedTopics?: unknown };
type Seeds = { targetKey: string; topicName: string }[];
type Analysis = ReturnType<typeof validateTopicRestructureDraft>;

// Ownership can be filled in only for an existing, faithful mapping to a single topic.
// Re-run the full validator so temporal, overlap and purpose checks still apply.
export function completeBrokerPrimaryHomes(draft: Draft, seeds: Seeds) {
	const analysis = validateTopicRestructureDraft(draft, seeds);
	const rows = new Map<string, string[]>();
	for (const unit of analysis.ownership) {
		if (analysis.proposedTopics.some(topic => topic.primaryMeaningUnitRefs.includes(unit.ref))) continue;
		const candidates = analysis.proposedTopics.filter(topic =>
			topic.meaningChecks.some(check => check.meaningUnitRef === unit.ref &&
				check.fidelity === 'SAME_MEANING' && check.primaryHomeFit === 'PURPOSE_CONTEXT_FIT'));
		if (candidates.length !== 1) continue;
		const [topic] = candidates;
		rows.set(topic.targetKey, [...(rows.get(topic.targetKey) ?? topic.primaryMeaningUnitRefs), unit.ref]);
	}
	if (!rows.size || !Array.isArray(draft.proposedTopics)) return analysis;
	const revised = validateTopicRestructureDraft({
		...draft,
		proposedTopics: draft.proposedTopics.map(row => {
			const refs = rows.get(String(row?.targetKey ?? '').trim());
			return refs ? { ...row, primaryMeaningUnitRefs: refs } : row;
		})
	}, seeds);
	// Keep the original findings if adding a home exposed a conflict.
	return revised.errors.length < analysis.errors.length &&
		revised.errors.every(error => analysis.errors.includes(error)) ? revised : analysis;
}

export function retainIndependentBrokerTopics(draft: Draft, seeds: Seeds, analysis: Analysis) {
	if (!analysis.errors.length) return;
	const sourceByRef = new Map(analysis.audits.flatMap(audit =>
		audit.meaningUnits.map(unit => [unit.ref, audit.targetKey] as const)));
	const ownershipErrors = new Map<string, string>(analysis.ownership.map(unit => {
		const count = analysis.proposedTopics.filter(topic => topic.primaryMeaningUnitRefs.includes(unit.ref)).length;
		return [`Meaning unit ${unit.ref} must have exactly one primary semantic home; found ${count}.`, unit.ref] as const;
	}));
	const unresolvedRefs = analysis.errors.map(error => ownershipErrors.get(error));
	// Partial recovery is allowed only when every surviving structural finding is a
	// known ownership issue. Malformed or unscoped structural decisions remain held.
	if (unresolvedRefs.some(ref => ref === undefined)) return;
	const held = new Set(unresolvedRefs.map(ref => sourceByRef.get(ref!)));
	const topicSources = analysis.proposedTopics.map(topic => ({
		topic,
		keys: [...topic.sourceTargetKeys, ...topic.meaningUnitRefs.map(ref => sourceByRef.get(ref))]
	}));
	const dependencies = [
		...topicSources.map(row => row.keys),
		...analysis.semanticOverlapGroups.map(group => group.meaningUnitRefs.map(ref => sourceByRef.get(ref)))
	];
	// Keep moves, shared meanings and overlap groups together. Dropping a seed cannot
	// leave a retained paragraph built from or structurally dependent on that seed.
	let previousSize = 0;
	while (held.size !== previousSize) {
		previousSize = held.size;
		for (const keys of dependencies)
			if (keys.some(key => held.has(key))) for (const key of keys) held.add(key);
	}
	const retainedSeeds = seeds.filter(seed => !held.has(seed.targetKey));
	if (!retainedSeeds.length) return;
	const retained = validateTopicRestructureDraft({
		...draft,
		topicAudits: analysis.audits.filter(audit => !held.has(audit.targetKey)),
		proposedTopics: topicSources.filter(row => !row.keys.some(key => held.has(key))).map(row => row.topic),
		semanticOverlapGroups: analysis.semanticOverlapGroups.filter(group =>
			group.meaningUnitRefs.every(ref => !held.has(sourceByRef.get(ref))))
	}, retainedSeeds);
	if (!retained.validForReview || retained.errors.length) return;
	return { analysis: retained, held: seeds.filter(seed => held.has(seed.targetKey)) };
}
