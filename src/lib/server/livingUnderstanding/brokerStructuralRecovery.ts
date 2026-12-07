import { validateTopicRestructureDraft } from './revisionPolicy.mjs';

type Draft = { topicAudits?: unknown; proposedTopics?: unknown };
type Seeds = { targetKey: string; topicName: string }[];
type Analysis = ReturnType<typeof validateTopicRestructureDraft>;
const pilotPlacement = { advisoryPlacement: true };

// Pick among existing faithful mappings. If equally suitable, prefer the topic
// that already held the detail and otherwise preserve the proposal's order.
export function completeBrokerPrimaryHomes(draft: Draft, seeds: Seeds) {
	const analysis = validateTopicRestructureDraft(draft, seeds, pilotPlacement);
	const rows = new Map<string, string[]>();
	const placementWarnings: string[] = [];
	const sources = new Map(analysis.audits.flatMap(audit =>
		audit.meaningUnits.map(unit => [unit.ref, audit.targetKey] as const)));
	for (const unit of analysis.ownership) {
		const owners = analysis.proposedTopics.filter(topic => topic.primaryMeaningUnitRefs.includes(unit.ref));
		if (owners.length === 1) continue;
		const candidates = (owners.length ? owners : analysis.proposedTopics).flatMap(topic => {
			const check = topic.meaningChecks.find(check => check.meaningUnitRef === unit.ref);
			if (check?.fidelity !== 'SAME_MEANING' ||
				(unit.temporalRole === 'CURRENT' && topic.temporalScope === 'HISTORICAL') ||
				(unit.temporalRole === 'HISTORICAL' && topic.temporalScope === 'CURRENT')) return [];
			const fit = check.primaryHomeFit === 'PURPOSE_CONTEXT_FIT' ? 2 : check.primaryHomeFit === 'AMBIGUOUS' ? 1 : 0;
			return [{ topic, fit, original: topic.targetKey === sources.get(unit.ref) }];
		}).sort((a, b) => b.fit - a.fit || Number(b.original) - Number(a.original));
		const selected = candidates[0];
		// Do not remove a flagged mapping merely because a sibling was faithful.
		if (!selected || (owners.length && candidates.length !== owners.length)) continue;
		for (const topic of owners) {
			const refs = rows.get(topic.targetKey) ?? topic.primaryMeaningUnitRefs;
			rows.set(topic.targetKey, refs.filter(ref => ref !== unit.ref));
		}
		const { topic } = selected;
		rows.set(topic.targetKey, [...(rows.get(topic.targetKey) ?? topic.primaryMeaningUnitRefs), unit.ref]);
		if (selected.fit < 2 || candidates[1]?.fit === selected.fit || owners.length > 1)
			placementWarnings.push(`Selected ${topic.label} as the primary topic for ${unit.ref}. The placement can be reviewed.`);
	}
	if (!rows.size || !Array.isArray(draft.proposedTopics)) return analysis;
	const revised = validateTopicRestructureDraft({
		...draft,
		proposedTopics: draft.proposedTopics.map(row => {
			const refs = rows.get(String(row?.targetKey ?? '').trim());
			return refs ? { ...row, primaryMeaningUnitRefs: refs } : row;
		})
	}, seeds, pilotPlacement);
	// Keep the original findings if adding a home exposed a conflict.
	if (revised.errors.length >= analysis.errors.length ||
		revised.errors.some(error => !analysis.errors.includes(error))) return analysis;
	return { ...revised, placementWarnings: [...revised.placementWarnings, ...placementWarnings] };
}

export function retainIndependentBrokerTopics(draft: Draft, seeds: Seeds, analysis: Analysis) {
	if (!analysis.errors.length) return;
	const sourceByRef = new Map(analysis.audits.flatMap(audit =>
		audit.meaningUnits.map(unit => [unit.ref, audit.targetKey] as const)));
	const scopedErrors = new Map<string, string>(analysis.ownership.map(unit => {
		const count = analysis.proposedTopics.filter(topic => topic.primaryMeaningUnitRefs.includes(unit.ref)).length;
		return [`Meaning unit ${unit.ref} must have exactly one primary semantic home; found ${count}.`, unit.ref] as const;
	}));
	const temporalRoles = new Map(analysis.ownership.map(unit => [unit.ref, unit.temporalRole]));
	for (const topic of analysis.proposedTopics) {
		for (const check of topic.meaningChecks) {
			if (check.fidelity !== 'SAME_MEANING') {
				scopedErrors.set(`Semantic mutation ${check.fidelity} detected for ${check.meaningUnitRef} in ${topic.label}.`, check.meaningUnitRef);
				scopedErrors.set(`Primary-home assignment for ${check.meaningUnitRef} in ${topic.label} is not grounded in purpose/context (${check.primaryHomeFit || 'missing'}).`, check.meaningUnitRef);
			}
		}
		for (const ref of topic.primaryMeaningUnitRefs) {
			if (temporalRoles.get(ref) === 'CURRENT' && topic.temporalScope === 'HISTORICAL')
				scopedErrors.set(`Current meaning ${ref} cannot have a historical primary home (${topic.label}).`, ref);
			if (temporalRoles.get(ref) === 'HISTORICAL' && topic.temporalScope === 'CURRENT')
				scopedErrors.set(`Historical meaning ${ref} cannot have a current-only primary home (${topic.label}).`, ref);
		}
	}
	const unresolvedRefs = analysis.errors.map(error => scopedErrors.get(error));
	// Partial recovery is allowed only when every surviving structural finding is a
	// known ownership, fidelity or timing issue. Malformed or unscoped decisions remain held.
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
	}, retainedSeeds, pilotPlacement);
	if (!retained.validForReview || retained.errors.length) return;
	return { analysis: retained, held: seeds.filter(seed => held.has(seed.targetKey)) };
}
