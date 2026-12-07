// Synthetic provider responses for the real telephone-to-app database workflow.
export function brokerProviderFixture(system, prompt, phase) {
	const optionalTimeout = phase === 'dorian-import-optional-timeout';
	if (system.startsWith('Repair only the indicated evidence problems'))
		return { topics: optionalTimeout ? [{ topicIndex: 0, prose: 'The caller wants to find a marketing collaborator.' }] : [] };
	const goal = 'The caller is looking for a marketing collaborator.';
	const correction = 'The caller is now looking for a documentary editor.';
	const sourceMeaning = (text, turnIds) => ({ text, turnIds, basis: 'DIRECT_ACCOUNT' });
	const topics =
		phase === 'dorian-import-linked'
			? [['Work', 'Marketing collaborator', 'T002', goal],
				['Financing', 'Equity decision', 'T002', 'The caller will offer equity.'],
				['Hobbies', 'Clock restoration', 'T002', 'The caller likes restoring antique clocks.']]
			: phase === 'dorian-import' || optionalTimeout
			? [['Work', 'Marketing collaborator', 'T002', goal]]
			: [
					['Work', 'Marketing collaborator', 'T2', goal],
					['Financing', 'Equity decision', 'T4', 'The caller will offer equity.']
				];
	if (prompt.includes('EXISTING TOPICS AND CURRENT STATEMENTS:'))
		return {
			operationalKnowledge: [],
			areas: topics.map(([realm, title, id]) => ({
				suggestedRealm: realm,
				suggestedTopic: title,
				relevantTurnIds: [id],
				impact: 'SIGNIFICANT',
				reason: title
			}))
		};
	if (prompt.startsWith('SEMANTIC AREA:'))
		return {
			revisedUnderstanding: topics.find((t) => prompt.startsWith('SEMANTIC AREA: ' + t[0]))[3],
			existingKnowledge: [],
			newKnowledge: []
		};
	if (prompt.startsWith('CURRENT TOPIC UNDERSTANDINGS:')) {
		const seeds = JSON.parse(prompt.split('\n\n')[0].split('\n').slice(1).join('\n'));
		return {
			validationContractVersion: '8.14.0',
			semanticOverlapGroups: [],
			topicAudits: seeds.map((s) => ({
				targetKey: s.targetKey,
				semanticConcepts: [s.topicName],
				contaminationFlags: ['NONE'],
				recommendedOperation: 'KEEP',
				keepCoherent: true,
				titleFitsCurrentState: true,
				explanation: s.proposedUnderstanding,
				meaningUnits: [
					{
						unitId: 'M1',
						sourceExcerpt: s.proposedUnderstanding,
						temporalRole: 'CURRENT',
						purposeContext: s.proposedUnderstanding
					}
				]
			})),
			proposedTopics: seeds.map((s) => {
				const [realm, topicName] = s.topicName.split(' / ');
				const ref = s.targetKey + '#M1';
				return {
					realm,
					topicName,
					operation: 'KEEP',
					targetKey: s.targetKey,
					sourceTargetKeys: [s.targetKey],
					temporalScope: 'CURRENT',
					meaningUnitRefs: [ref],
					primaryMeaningUnitRefs: phase === 'dorian-import-linked' && realm !== 'Financing' ? [] : [ref],
					meaningChecks: [
						{
							meaningUnitRef: ref,
							proposedMeaning: s.proposedUnderstanding,
							fidelity: 'SAME_MEANING',
							primaryHomeFit: topicName === 'Clock restoration' ? 'AMBIGUOUS' : 'PURPOSE_CONTEXT_FIT',
							explanation: s.proposedUnderstanding
						}
					],
					proposedUnderstanding: s.proposedUnderstanding,
					...(s.relevantTurnIds ? { sourceMeanings: [sourceMeaning(s.proposedUnderstanding,
						topicName === 'Equity decision' ? ['T999'] : s.relevantTurnIds)] } : {}),
					reason: s.proposedUnderstanding
				};
			})
		};
	}
	if (system.startsWith('You are reviewing ONE new')) {
		const inventory = JSON.parse(prompt.match(/AUTHORITATIVE BASELINE[^\n]*\n([^\n]+)/)[1]);
		return {
			topicEffects: inventory.map((t) => ({
				topicIdentityId: t.topicIdentityId,
				effect: phase === 'dorian-correction' ? 'SUPERSEDED' : 'UNCHANGED',
				relevantTurnIds: phase === 'dorian-correction' ? ['T3'] : []
			})),
			newTopics:
				phase === 'dorian-quiet'
					? []
					: [
							{
								realm: 'Friendships',
								topicName: 'Catch-up time',
								temporalScope: 'CURRENT',
								relevantTurnIds: ['T2'],
								reason: 'New timing preference.'
							}
						]
		};
	}
	if (system.startsWith('Revise ONE authoritative'))
		return { revisedUnderstanding: correction };
	if (system.startsWith('Create ONE proposed'))
		return { revisedUnderstanding: 'Prefers mornings for regular catch-ups.' };
	if (prompt.includes('EDITABLE REFS:')) {
		const links = prompt.split('\n\nEDITABLE SOURCE LINKS:\n')[1];
		const priorMeaning = links ? JSON.parse(links).find(row => row.ref === 'P1').priorMeanings[0].ref : 'P1M1';
		return {
			topicResults: [
				{
					ref: 'P1',
					status: 'PASS',
					reason: 'New collaborator preference.',
					finalUnderstanding: correction,
					sourceMeanings: [sourceMeaning(correction, ['T3'])],
					retirements: [{ meaning: priorMeaning, reason: 'Explicit correction.' }]
				},
				{
					ref: 'NEW:0',
					status: 'PASS',
					reason: 'Distinct timing preference.',
					finalUnderstanding: 'Prefers mornings for regular catch-ups.',
					sourceMeanings: [sourceMeaning('Prefers mornings for regular catch-ups.', ['T2'])]
				}
			]
		};
	}
	const data = JSON.parse(prompt);
	return {
		unresolvedMentions: [],
		retirements: data.topics.flatMap((topic, topicIndex) =>
			topic.effect === 'SUPERSEDED'
				? [{ topicIndex, meaning: topic.previous.meanings[0].ref, reason: 'Explicit correction.' }]
				: []
		),
		issues: optionalTimeout ? [{
			topicIndex: 0, kind: 'MATERIAL_OMISSION', detail: 'The optional refinement needs another pass.'
		}] : [],
		meanings: data.topics.map((t, topicIndex) => ({
			topicIndex,
			kind: optionalTimeout ? 'INTENTION' : 'PREFERENCE',
			basis: t.title === 'Equity decision' ? 'UNRECOGNISED_BASIS' : 'DIRECT_ACCOUNT',
			uncertainty: null,
			confidence: 'HIGH',
			text: t.prose,
			evidence: [{ turnId: t.turns[0], role: 'SUPPORTS', quote: null }]
		}))
	};
}
