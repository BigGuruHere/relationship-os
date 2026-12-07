// Exercise both Broker paths with deterministic model replies and real Foundation candidate validation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { assessBrokerConversation } from '../../src/lib/server/livingUnderstanding/brokerAssessment.ts';
import { foundationCallInitiation } from '../../src/lib/server/integrations/elevenlabs/foundationCallContext.ts';
import { initialFixture } from './fixtures/lu/conversations.mjs';

const first = 'The participant enjoys creative work with other people.';
const second =
	'The participant enjoys creative work with other people and would like to collaborate on a film.';
const key = 'suggested:work::creative work';
function input(text) {
	const { packet } = initialFixture();
	packet.text = text;
	packet.unresolvedMentions = [];
	packet.turns = [{ id: 'T1', speakerId: 'owner', start: 0, end: text.length }];
	return { packet, prior: [] };
}
function review() {
	const ref = key + '#M1';
	return {
		validationContractVersion: '8.14.0',
		semanticOverlapGroups: [],
		topicAudits: [
			{
				targetKey: key,
				semanticConcepts: ['Creative collaboration'],
				contaminationFlags: ['NONE'],
				recommendedOperation: 'KEEP',
				keepCoherent: true,
				titleFitsCurrentState: true,
				explanation: 'This is one coherent work preference.',
				meaningUnits: [
					{ unitId: 'M1', sourceExcerpt: first, temporalRole: 'CURRENT', purposeContext: first }
				]
			}
		],
		proposedTopics: [
			{
				targetKey: key,
				realm: 'Work',
				topicName: 'Creative work',
				operation: 'KEEP',
				sourceTargetKeys: [key],
				temporalScope: 'CURRENT',
				meaningUnitRefs: [ref],
				primaryMeaningUnitRefs: [ref],
				proposedUnderstanding: first,
				reason: 'One coherent preference.',
				meaningChecks: [
					{
						meaningUnitRef: ref,
						proposedMeaning: first,
						fidelity: 'SAME_MEANING',
						primaryHomeFit: 'PURPOSE_CONTEXT_FIT',
						explanation: 'The meaning remains in its original topic.'
					}
				]
			}
		]
	};
}
const evidence = (text) => ({
	issues: [],
	retirements: [],
	unresolvedMentions: [],
	meanings: [
		{
			topicIndex: 0,
			text,
			kind: 'PREFERENCE',
			basis: 'DIRECT_ACCOUNT',
			uncertainty: null,
			confidence: 'HIGH',
			evidence: [{ turnId: 'T1', quote: null, role: 'SUPPORTS' }]
		}
	]
});
function model(outputs) {
	let i = 0;
	return async () => {
		assert.ok(i < outputs.length);
		return { output: outputs[i++], invocationId: 'invocation-' + i, model: 'fixture' };
	};
}
const allow = async () => {};
const discovery = {
	areas: [
		{
			suggestedRealm: 'Work',
			suggestedTopic: 'Creative work',
			impact: 'SIGNIFICANT',
			reason: 'Creative collaboration matters.',
			relevantTurnIds: ['T1']
		}
	],
	operationalKnowledge: []
};
const writing = { revisedUnderstanding: first, existingKnowledge: [], newKnowledge: [] };

for (const outcome of ['clear', 'ambiguous', 'different wording', 'changed meaning', 'changed timing']) {
	test('pilot preserves independent topics when placement is ' + outcome, async () => {
		const shared = 'The participant values creative collaboration in planning community events.';
		const other = 'The participant enjoys tinkering with old clocks.';
		const areas = [
			['Work', 'Creative work', shared],
			['Community', 'Event planning', other],
			['Home', 'Restoring clocks', 'The participant would like a quiet workshop at home.']
		];
		const sourceText = areas.map(([, , prose]) => prose).join('\n');
		const source = input(sourceText);
		let start = 0;
		source.packet.turns = areas.map(([, , prose], i) => {
			const turn = { id: 'T' + (i + 1), speakerId: 'owner', start, end: start + prose.length };
			start = turn.end + 1;
			return turn;
		});
		const structural = { ...review(), topicAudits: [], proposedTopics: [] };
		for (const [i, [realm, title, prose]] of areas.entries()) {
			const target = 'suggested:' + realm.toLowerCase() + '::' + title.toLowerCase();
			const ref = target + '#M1';
			const { topicAudits: [audit], proposedTopics: [topic] } = review();
			structural.topicAudits.push({ ...audit, targetKey: target,
				meaningUnits: [{ ...audit.meaningUnits[0], sourceExcerpt: prose, purposeContext: prose }] });
			structural.proposedTopics.push({
				...topic, targetKey: target, realm, topicName: title, reason: prose,
				sourceTargetKeys: [target], proposedUnderstanding: prose, meaningUnitRefs: [ref],
				primaryMeaningUnitRefs: i === 0 ? [] : [ref],
				meaningChecks: [{ ...topic.meaningChecks[0], meaningUnitRef: ref, proposedMeaning: prose }]
			});
		}
		const [work, community] = structural.proposedTopics;
		// Work can be the primary home while the same detail also informs Community.
		community.meaningUnitRefs.push(key + '#M1');
		community.meaningChecks.push({ ...work.meaningChecks[0],
			primaryHomeFit: outcome === 'ambiguous' ? 'PURPOSE_CONTEXT_FIT' : 'AMBIGUOUS' });
		community.proposedUnderstanding += ' ' + shared;
		community.sourceTargetKeys.push(key);
		if (outcome === 'different wording') {
			structural.topicAudits[0].meaningUnits[0].purposeContext = 'Describes a preference for mutually useful engagement.';
			work.reason = 'The activity fits an ongoing project.';
		}
		if (outcome === 'changed meaning') community.meaningChecks[1].fidelity = 'STRENGTHENED';
		if (outcome === 'changed timing') {
			work.primaryMeaningUnitRefs = [key + '#M1'];
			work.temporalScope = 'HISTORICAL';
		}
		const responses = model([
			{ ...discovery, areas: areas.map(([realm, title], i) => ({
				...discovery.areas[0], suggestedRealm: realm, suggestedTopic: title, relevantTurnIds: ['T' + (i + 1)]
			})) },
			...areas.map(([, , revisedUnderstanding]) => ({ ...writing, revisedUnderstanding })),
			structural
		]);
		const result = await assessBrokerConversation(source, responses, allow, undefined, [], undefined, undefined, true);
		const saved = result.candidate.streams[0].topics.map(topic => topic.title).sort();
		const heldBack = ['changed meaning', 'changed timing'].includes(outcome);
		assert.deepEqual(saved, heldBack ? ['Restoring clocks'] : ['Creative work', 'Event planning', 'Restoring clocks']);
		assert.equal(result.provenance.invocations.length, 5);
		const held = result.provenance.stageReview.find(panel => panel.heading === 'Topics held for structural review');
		assert.equal(Boolean(held), heldBack);
		const warning = result.provenance.stageReview.find(panel => panel.heading === 'Topic placement warnings');
		assert.equal(Boolean(warning), ['ambiguous', 'different wording'].includes(outcome));
		if (outcome === 'ambiguous')
			assert.match(warning.items[0].text, /Selected Work \/ Creative work as the primary topic/);
		if (heldBack) assert.equal(held.items.length, 2);
		else {
			const [meaning] = result.candidate.meanings.filter(row => row.text === shared);
			assert.equal(result.candidate.meanings.filter(row => row.text === shared).length, 1);
			const topics = result.candidate.streams[0].topics;
			assert.ok(topics.find(topic => topic.title === 'Creative work').meaningIds.includes(meaning.id));
			const event = topics.find(topic => topic.title === 'Event planning');
			assert.match(event.prose, /values creative collaboration/);
			assert.deepEqual(result.candidate.meanings.find(row => row.id === event.meaningIds[0]).evidence
				.map(item => item.turnId).sort(), ['T1', 'T2']);
		}
	});
}

test('pilot saves Broker’s funding correction from the topic reference alone', async () => {
	const turn = 'I’ll hold off on investor outreach until the three private trials are done.';
	const source = input(turn);
	source.packet.baselines[0].revisionId = 'revision-one';
	source.packet.baselines[0].topics = [
		{ topicId: 'funding', versionId: 'funding-v1', meaningVersionIds: ['funding-meaning-v1'] }
	];
	source.prior = [{
		subjectId: 'self', perspectiveId: 'view-self', topicId: 'funding', versionId: 'funding-v1',
		area: 'Work', title: 'Startup funding', timeScope: 'CURRENT', sourceAt: null,
		prose: 'The participant wants to start investor outreach.',
		meanings: [{ versionId: 'funding-meaning-v1', text: 'The participant wants to start investor outreach.' }]
	}];
	const revised = 'The participant will hold off on investor outreach until the three private trials finish.';
	const provider = model([
		{ topicEffects: [{ topicIdentityId: 'P1', effect: 'QUALIFIED', relevantTurnIds: ['T1'] }], newTopics: [] },
		{ revisedUnderstanding: revised },
		{ topicResults: [{ ref: 'P1', status: 'PASS', finalUnderstanding: revised }] }
	]);
	const result = await assessBrokerConversation(source, (request) => {
		assert.doesNotMatch(JSON.stringify(request.outputSchema), /sourceMeanings/);
		return provider(request);
	}, allow, undefined, [], undefined, undefined, true);
	const [topic] = result.candidate.streams[0].topics;
	assert.equal(topic.topicId, 'funding');
	assert.equal(topic.previousVersionId, 'funding-v1');
	assert.equal(topic.prose, revised);
	assert.deepEqual(topic.retainedMeaningVersionIds, ['funding-meaning-v1']);
	assert.deepEqual(result.candidate.meanings.map(row => row.evidence[0].quote), [turn]);
});

test('three calls create, expand and add distinct topics while preserving earlier evidence', async () => {
	const initial = input('I enjoy creative work with other people.');
	const panels = [];
	const v1 = await assessBrokerConversation(
		initial,
		model([
			discovery,
			writing,
			review(),
			{
				...evidence(first),
				issues: [
					{
						topicIndex: 0,
						kind: 'COVERAGE_OBSERVATION',
						detail: 'Another project could be explored.'
					}
				]
			}
		]),
		allow,
		undefined,
		panels
	);
	assert.ok(panels.some((p) => p.heading === 'Coverage observation'));
	assert.ok(
		panels
			.find((p) => p.heading === 'Structural contamination audit')
			.items[0].text.includes('Creative collaboration')
	);
	assert.equal(panels.find((p) => p.heading === 'Semantic overlap validation').items.length, 0);
	assert.ok(
		panels.find((p) => p.heading === 'Coverage check').items[0].text.includes('1 proposed')
	);
	const topic = v1.candidate.streams[0].topics[0];
	assert.equal(topic.prose, first);
	assert.equal(v1.candidate.meanings[0].evidence[0].quote, initial.packet.text);
	const next = input('I would like to collaborate on a film.');
	next.packet.source.versionId = 'second-call';
	next.packet.baselines[0].revisionId = 'revision-one';
	next.packet.baselines[0].topics = [
		{ topicId: 'topic-one', versionId: 'topic-v1', meaningVersionIds: ['meaning-v1'] }
	];
	next.prior = [
		{
			subjectId: 'self',
			perspectiveId: 'view-self',
			topicId: 'topic-one',
			versionId: 'topic-v1',
			area: topic.area,
			title: topic.title,
			prose: topic.prose,
			timeScope: topic.timeScope,
			sourceAt: null,
			meanings: [{ versionId: 'meaning-v1', text: first }]
		}
	];
	const impact = {
		topicEffects: [
			{
				topicIdentityId: 'P1',
				effect: 'EXPANDED',
				temporalScope: 'CURRENT',
				relevantTurnIds: ['T1']
			}
		],
		newTopics: []
	};
	const boundary = {
		topicResults: [
			{
				ref: 'P1',
				status: 'PASS',
				reason: 'Consistent with the existing topic.',
				finalUnderstanding: second
			}
		]
	};
	const v2 = await assessBrokerConversation(
		next,
		model([
			impact,
			{ revisedUnderstanding: second },
			boundary,
			evidence('Wants to collaborate on a film.')
		]),
		allow
	);
	const expanded = v2.candidate.streams[0].topics[0];
	assert.equal(expanded.topicId, 'topic-one');
	assert.equal(expanded.prose, second);
	assert.deepEqual(expanded.retainedMeaningVersionIds, ['meaning-v1']);
	assert.equal(v2.candidate.meanings[0].evidence[0].sourceVersionId, 'second-call');

	// Replay a correction and a genuinely new interest together on the second call.
	const corrected = 'The participant prefers creative work alone.';
	const hobby = 'The participant enjoys birdwatching.';
	const correction = input('I meant I prefer creative work alone. I also enjoy birdwatching.');
	correction.prior = [{ ...next.prior[0], sourceAt: '2026-10-01T00:00:00Z' }];
	correction.packet.source.occurredAt = '2026-10-02T00:00:00Z';
	correction.packet.baselines = next.packet.baselines;
	correction.packet.source.versionId = 'correction-call';
	const correctedEvidence = evidence(corrected);
	correctedEvidence.meanings.push({ ...evidence(hobby).meanings[0], topicIndex: 1 });
	correctedEvidence.retirements.push({
		topicIndex: 0,
		meaning: 'P1M1',
		reason: 'Explicit correction'
	});
	const revised = await assessBrokerConversation(
		correction,
		model([
			{
				topicEffects: [{ ...impact.topicEffects[0], effect: 'SUPERSEDED' }],
				newTopics: [
					{
						realm: 'Hobbies',
						topicName: 'Birdwatching',
						reason: 'Distinct interest.',
						temporalScope: 'CURRENT',
						relevantTurnIds: ['T1']
					}
				]
			},
			{ revisedUnderstanding: corrected },
			{ revisedUnderstanding: hobby },
			{
				topicResults: [
					{ ...boundary.topicResults[0], finalUnderstanding: corrected },
					{ ref: 'NEW:0', status: 'PASS', reason: 'Distinct interest.', finalUnderstanding: hobby }
				]
			},
			correctedEvidence
		]),
		allow
	);
	const current = revised.candidate.streams[0].topics;
	assert.deepEqual(current[0].retiredMeanings, [
		{ versionId: 'meaning-v1', reason: 'Explicit correction' }
	]);
	assert.deepEqual(current[0].retainedMeaningVersionIds, []);
	assert.equal(current[0].previousVersionId, 'topic-v1');
	for (const channel of ['WEB', 'TELEPHONE']) {
		const call = foundationCallInitiation({
			channel,
			topics: current,
			returning: true,
			name: '',
			lastCallAt: '',
			lastCallSummary: ''
		});
		assert.deepEqual(
			JSON.parse(call.dynamicVariables.living_understanding).map((t) => t.prose),
			[corrected, hobby]
		);
	}

	// A later source with an unrelated enduring area should leave the prior topic intact.
	const third = input('I like repairing mechanical clocks on Saturdays.');
	third.packet.baselines[0] = { ...next.packet.baselines[0], revisionId: 'revision-two' };
	third.prior = [{ ...next.prior[0], prose: second }];
	const clock = 'The participant enjoys repairing mechanical clocks on Saturdays.';
	const v3 = await assessBrokerConversation(
		third,
		model([
			{
				topicEffects: [{ topicIdentityId: 'P1', effect: 'UNCHANGED' }],
				newTopics: [
					{
						realm: 'Personal interests',
						topicName: 'Mechanical clock repair',
						reason: 'Distinct hobby.',
						temporalScope: 'CURRENT',
						relevantTurnIds: ['T1']
					}
				]
			},
			{ revisedUnderstanding: clock },
			{
				topicResults: [
					{ ref: 'NEW:0', status: 'PASS', reason: 'Distinct hobby.', finalUnderstanding: clock }
				]
			},
			evidence(clock)
		]),
		allow
	);
	assert.ok(v3.candidate.streams[0].topics.some((t) => t.effect === 'NEW' && t.prose === clock));
	assert.ok(
		v3.candidate.streams[0].topics.some(
			(t) => t.effect === 'UNCHANGED' && t.topicId === 'topic-one'
		)
	);
});
test('unsupported final wording is held before candidate persistence', async () => {
	const held = {
		...evidence(first),
		issues: [{ topicIndex: 0, kind: 'UNSUPPORTED_CLAIM', detail: 'Unsupported interpretation.' }]
	};
	await assert.rejects(
		assessBrokerConversation(
			input('I enjoy creative work.'),
			model([discovery, writing, review(), held, { topics: [] }]),
			allow
		),
		(e) => e.reason === 'BROKER_EVIDENCE_REVIEW'
	);
});

test('Broker discovery context reaches structural validation and the bounded repair', async () => {
	// Capture actual outbound requests without a provider account or real participant data.
	const requests = [];
	const unit = {
		kind: 'PREFERENCE',
		certainty: 'DIRECT',
		statement: first,
		operationalReasons: ['RETRIEVAL'],
		areaIndexes: [1],
		evidenceTurnIds: ['T1']
	};
	const provider = model([
		{ ...discovery, operationalKnowledge: [unit] },
		writing,
		{ ...review(), proposedTopics: [] },
		review(),
		evidence(first)
	]);
	const result = await assessBrokerConversation(
		input('I enjoy creative work.'),
		async (request) => {
			requests.push(request);
			return provider(request);
		},
		allow
	);
	const structural = requests.filter((r) =>
		r.userPrompt.startsWith('CURRENT TOPIC UNDERSTANDINGS:')
	);
	assert.equal(structural.length, 2);
	for (const request of structural) {
		const line = request.userPrompt.match(/CURRENT OPERATIONAL KNOWLEDGE[^\n]*\n([^\n]+)/)[1];
		assert.equal(JSON.parse(line)[0].statement, first);
	}
	assert.ok(
		result.provenance.stageReview.some((p) => p.heading === 'Structural validation warnings')
	);
	assert.ok(
		result.provenance.stageReview.some((p) => p.heading === 'Coverage check' && p.attempt === 2)
	);
});

test('an unfamiliar meaning kind preserves checked evidence without another model call', async () => {
	const source = input('I enjoy creative work with other people.');
	const checked = evidence(first);
	checked.meanings[0].kind = 'Unsupported private label';
	let requests = 0;
	const replies = model([discovery, writing, review(), checked]);
	const result = await assessBrokerConversation(source, (request) => {
		requests++;
		return replies(request);
	}, allow);
	assert.equal(requests, 4);
	assert.equal(result.candidate.streams[0].topics[0].prose, first);
	assert.equal(result.candidate.meanings[0].kind, 'OTHER');
	assert.equal(result.candidate.meanings[0].evidence[0].quote, source.packet.text);
	const diagnostic = result.provenance.stageReview.find(p => p.heading === 'Evidence classification repaired');
	assert.deepEqual(diagnostic.items, [{ title: 'meanings.0.kind', text: 'invalid_value' }]);
	assert.ok(!JSON.stringify(result.provenance.stageReview).includes('Unsupported private label'));
});

test('invalid evidence output names the rejected field without exposing its value', async () => {
	// Simulate a malformed response after a successful structural review.
	const panels = [];
	const malformed = evidence(first);
	malformed.meanings[0].topicIndex = 'private invalid value';
	await assert.rejects(
		assessBrokerConversation(
			input('I enjoy creative work.'),
			model([discovery, writing, review(), malformed]),
			allow,
			undefined,
			panels
		),
		(e) => e.reason === 'BROKER_INVALID_EVIDENCE_RESPONSE'
	);
	const diagnostic = panels.find((p) => p.heading === 'Evidence response validation');
	assert.deepEqual(diagnostic.items, [{ title: 'meanings.0.topicIndex', text: 'invalid_type' }]);
	assert.ok(!JSON.stringify(panels).includes('private invalid value'));
});

test('a focused evidence repair saves the supported meaning after removing unsupported prose', async () => {
	// Use a different subject matter from the hosted regression to exercise the general path.
	const qualified = 'The participant enjoys creative work with other people and may try film.';
	const held = {
		...evidence(first),
		issues: [{ topicIndex: 0, kind: 'LOST_QUALIFICATION', detail: 'Film is only a possibility.' }]
	};
	const replies = model([
		discovery,
		writing,
		review(),
		held,
		{ topics: [{ topicIndex: 0, prose: qualified }] },
		evidence(qualified)
	]);
	const result = await assessBrokerConversation(
		input('I enjoy creative work with other people and might try film.'),
		(request) => {
			if (request.systemPrompt.includes('originalDraft') && request.userPrompt.includes(qualified))
				assert.equal(JSON.parse(request.userPrompt).topics[0].originalDraft, first);
			return replies(request);
		},
		allow
	);
	assert.equal(result.candidate.streams[0].topics[0].prose, qualified);
	assert.ok(
		result.provenance.stageReview.some((panel) => panel.heading === 'Evidence repair preview')
	);
});

for (const grounded of [true, false]) {
	test('material nuance gets one repair and ' + (grounded ? 'saves with evidence' : 'preserves the checked original on failure'), async () => {
		// Synthetic analogue of the missing reason and now-versus-later distinction.
		const source = input('I enjoy creative work with other people. For now I can edit short clips myself. I want to finish my evening classes before taking on a full film because I need more time for it.');
		const nuance = 'For now the participant can edit short clips and wants to finish evening classes before taking on a full film so they have time for it.';
		const repaired = first + ' ' + nuance;
		const omission = { topicIndex: 0, kind: 'MATERIAL_OMISSION', detail: 'T1 explains what they can do now and why a full film comes later.' };
		const check = evidence(first);
		if (grounded) check.meanings.push(evidence(nuance).meanings[0]);
		else check.issues.push({ topicIndex: 0, kind: 'UNSUPPORTED_CLAIM', detail: 'The rewrite invents an ongoing project.' });
		let repairs = 0;
		const replies = model([discovery, writing, review(), { ...evidence(first), issues: [omission] },
			{ topics: [{ topicIndex: 0, prose: grounded ? repaired : repaired + ' They have started filming.' }] }, check
		]);
		const result = await assessBrokerConversation(source, (request) => {
			if (request.userPrompt.startsWith('SEMANTIC AREA:')) {
				assert.match(request.systemPrompt, /explicit reasons, trade-offs, preferences and timing/);
			}
			if (request.repair && request.stage === 'compose') {
				repairs++;
				const { topics } = JSON.parse(request.userPrompt);
				assert.deepEqual(topics[0].findings, [omission]);
				assert.deepEqual(topics[0].turns.map((turn) => turn.id), ['T1']);
			}
			return replies(request);
		}, allow);
		assert.equal(repairs, 1);
		assert.equal(result.candidate.streams[0].topics[0].prose, grounded ? repaired : first);
		assert.deepEqual(result.candidate.meanings.map((meaning) => meaning.text), grounded ? [first, nuance] : [first]);
		assert.ok(result.candidate.meanings.every((meaning) => meaning.evidence[0].quote === source.packet.text));
	});
}

test('the repaired topic stays held when its recheck catches lost supported meaning', async () => {
	const issue = {
		...evidence(first),
		issues: [{ topicIndex: 0, kind: 'LOST_QUALIFICATION', detail: 'A supported detail was lost.' }]
	};
	await assert.rejects(
		assessBrokerConversation(
			input('I enjoy creative work with other people.'),
			model([
				discovery,
				writing,
				review(),
				issue,
				{ topics: [{ topicIndex: 0, prose: 'The participant enjoys work.' }] },
				issue
			]),
			allow
		),
		(error) => error.reason === 'BROKER_EVIDENCE_REVIEW'
	);
});

for (const repairSucceeds of [true, false]) {
	test(
		'an out-of-topic citation ' + (repairSucceeds ? 'can be repaired' : 'holds only its own topic'),
		async () => {
			const creative = 'I enjoy creative work with other people.';
			const clock = 'I like repairing mechanical clocks on Saturdays.';
			const source = input(creative + '\n' + clock);
			source.packet.turns = [
				{ id: 'T1', speakerId: 'owner', start: 0, end: creative.length },
				{ id: 'T2', speakerId: 'owner', start: creative.length + 1, end: source.packet.text.length }
			];
			const clockProse = 'The participant enjoys repairing mechanical clocks on Saturdays.';
			const clockReview = JSON.parse(
				JSON.stringify(review())
					.replaceAll(first, clockProse)
					.replaceAll(key, 'suggested:work::clock repair')
					.replaceAll('Creative work', 'Clock repair')
			);
			const structural = review();
			structural.topicAudits.push(...clockReview.topicAudits);
			structural.proposedTopics.push(...clockReview.proposedTopics);
			const clockMeaning = evidence(clockProse).meanings[0];
			const good = {
				...evidence(first),
				meanings: [
					evidence(first).meanings[0],
					{
						...clockMeaning,
						topicIndex: 1,
						evidence: [{ turnId: 'T2', quote: null, role: 'SUPPORTS' }]
					}
				]
			};
			const bad = { ...good, meanings: [good.meanings[0], { ...clockMeaning, topicIndex: 1 }] };
			const replies = model([
				{
					...discovery,
					areas: [
						...discovery.areas,
						{
							suggestedRealm: 'Work',
							suggestedTopic: 'Clock repair',
							impact: 'SIGNIFICANT',
							reason: 'A separate activity.',
							relevantTurnIds: ['T2']
						}
					]
				},
				writing,
				{ ...writing, revisedUnderstanding: clockProse },
				structural,
				bad,
				{ topics: [{ topicIndex: 1, prose: clockProse }] },
				repairSucceeds ? good : bad,
				...(repairSucceeds ? [] : [evidence(first)])
			]);
			const panels = [];
			const result = await assessBrokerConversation(
				source,
				(request) => {
					if (request.userPrompt.startsWith('SEMANTIC AREA: Work / Creative work')) {
						assert.match(request.userPrompt, /Work \/ Clock repair: A separate activity\./);
					}
					if (request.repair && request.stage === 'compose') {
						const { topics } = JSON.parse(request.userPrompt);
						assert.deepEqual(
							topics.map((topic) => topic.topicIndex),
							[1]
						);
						assert.deepEqual(
							topics[0].turns.map((turn) => turn.id),
							['T2']
						);
					}
					return replies(request);
				},
				allow,
				undefined,
				panels
			);
			assert.match(
				panels.find((panel) => panel.heading === 'Citation validation').items[0].text,
				/Citation outside this topic: T1.*Allowed participant turns: T2/
			);
			assert.deepEqual(
				result.candidate.streams[0].topics.map((topic) => topic.title),
				repairSucceeds ? ['Creative work', 'Clock repair'] : ['Creative work']
			);
		}
	);
}

test('a repeatedly timed-out topic writer leaves the completed sibling eligible', async () => {
	const creative = 'I enjoy creative work with other people.';
	const clock = 'I like repairing mechanical clocks on Saturdays.';
	const source = input(creative + '\n' + clock);
	source.packet.turns[0].end = creative.length;
	source.packet.turns.push({
		id: 'T2', speakerId: 'owner', start: creative.length + 1, end: source.packet.text.length
	});
	const discover = {
		...discovery,
		areas: [
			...discovery.areas,
			{
				suggestedRealm: 'Work', suggestedTopic: 'Clock repair', impact: 'SIGNIFICANT',
				reason: 'A separate activity.', relevantTurnIds: ['T2']
			}
		]
	};
	const checkpoints = new Map();
	const initial = model([discover, writing]);
	let timeouts = 0;
	const provider = (otherwise) => (request) => {
		if (request.userPrompt.startsWith('SEMANTIC AREA: Work / Clock repair')) {
			timeouts++;
			throw new DOMException('Fixture timeout', 'TimeoutError');
		}
		return otherwise(request);
	};
	const assess = (provider) =>
		assessBrokerConversation(source, provider, allow, undefined, [], undefined, checkpoints);
	await assert.rejects(assess(provider(initial)), (error) => error.reason === 'MODEL_TIMEOUT');
	const result = await assess(provider(model([review(), evidence(first)])));
	assert.equal(timeouts, 2);
	assert.deepEqual(result.candidate.streams[0].topics.map((topic) => topic.title), ['Creative work']);
	assert.equal(result.candidate.meanings[0].evidence[0].quote, creative);
	assert.deepEqual(
		result.provenance.stageReview.find((panel) => panel.reason === 'PARTIAL_REVIEW').items,
		[{ title: 'Work / Clock repair', text: 'MODEL_TIMEOUT' }]
	);
});

for (const repaired of [true, false]) {
	test(
		'an inexact quote ' +
			(repaired
				? 'recovers from the original turn'
				: 'preserves a sibling meaning within its topic'),
		async () => {
			const source = input('I enjoy creative work with other people. I might try film.');
			const film = 'The participant might try film.';
			const paragraph = first + ' ' + film;
			const structural = JSON.parse(JSON.stringify(review()).replaceAll(first, paragraph));
			const broken = evidence(first);
			broken.meanings.push({
				...evidence(film).meanings[0],
				evidence: [{ turnId: 'T1', quote: 'I might make films.', role: 'SUPPORTS' }]
			});
			const fixed = structuredClone(broken);
			fixed.meanings[1].evidence[0].quote = null;
			const result = await assessBrokerConversation(
				source,
				model([
					discovery,
					{ ...writing, revisedUnderstanding: paragraph },
					structural,
					broken,
					{ topics: [{ topicIndex: 0, prose: paragraph }] },
					repaired ? fixed : broken,
					...(repaired ? [] : [evidence(first)])
				]),
				allow
			);
			assert.equal(result.candidate.streams[0].topics[0].prose, repaired ? paragraph : first);
			assert.deepEqual(
				result.candidate.meanings.map((m) => m.text),
				repaired ? [first, film] : [first]
			);
			assert.ok(result.candidate.meanings.every((m) => m.evidence[0].quote === source.packet.text));
			if (!repaired)
				assert.ok(
					result.provenance.stageReview.some(
						(p) => p.heading === 'Details held for citation review' && p.items[0].text === film
					)
				);
		}
	);
}

test('an exact acknowledgement cannot displace a supported meaning in the same paragraph', async () => {
	const creative = 'I enjoy creative work with other people.';
	const acknowledgement = 'Okay.';
	const source = input(creative + '\n' + acknowledgement);
	source.packet.turns.push({
		id: 'T2', speakerId: 'owner', start: creative.length + 1, end: source.packet.text.length
	});
	source.packet.turns[0].end = creative.length;
	const unsupported = 'The participant has committed to making a film.';
	const paragraph = first + ' ' + unsupported;
	const badEvidence = evidence(first);
	badEvidence.meanings.push({
		...evidence(unsupported).meanings[0],
		evidence: [{ turnId: 'T2', quote: acknowledgement, role: 'SUPPORTS' }]
	});
	const result = await assessBrokerConversation(source, model([
		{ ...discovery, areas: [{ ...discovery.areas[0], relevantTurnIds: ['T1', 'T2'] }] },
		{ ...writing, revisedUnderstanding: paragraph },
		JSON.parse(JSON.stringify(review()).replaceAll(first, paragraph)),
		badEvidence,
		{ topics: [] },
		evidence(first)
	]), allow);
	assert.equal(result.candidate.streams[0].topics[0].prose, first);
	assert.deepEqual(result.candidate.meanings.map((meaning) => meaning.evidence[0].quote), [creative]);
	assert.ok(result.provenance.stageReview.some((panel) => panel.heading === 'Citation validation' &&
		panel.items.some((item) => item.text.includes('AMBIGUOUS_ASSENT'))));
});

test('a larger discovery preserves a supported area after twelve rejected entries', async () => {
	// Invalid context references must stay outside writing and final evidence.
	const invalid = { ...discovery.areas[0], relevantTurnIds: ['T999'] };
	const panels = [];
	const result = await assessBrokerConversation(
		input('I enjoy creative work with other people.'),
		model([
			{ ...discovery, areas: [...Array(12).fill(invalid), ...discovery.areas] },
			writing,
			review(),
			evidence(first)
		]),
		allow,
		undefined,
		panels
	);
	assert.equal(result.candidate.streams[0].topics[0].prose, first);
	assert.match(panels.find((p) => p.heading === 'Discovery validation').items[0].text, /1 of 13/);
});

test('a whole-review owner pronoun finding can be repaired alongside an inexact quote', async () => {
	// The immutable participant turn includes a pronoun referring to another person.
	const source = input('My sister says she enjoys our creative work. I enjoy it too.');
	const broken = evidence(first);
	broken.meanings[0].evidence[0].quote = 'I enjoy creative work.';
	broken.issues.push({
		topicIndex: null,
		kind: 'UNSUPPORTED_OWNER_PRONOUN',
		detail: 'Owner pronouns were assumed.'
	});
	const original = 'He enjoys creative work with his sister.';
	const fixed = 'The participant enjoys creative work with their sister.';
	const structural = JSON.parse(JSON.stringify(review()).replaceAll(first, original));
	const result = await assessBrokerConversation(
		source,
		model([
			discovery,
			{ ...writing, revisedUnderstanding: original },
			structural,
			broken,
			{ topics: [{ topicIndex: 0, prose: fixed }] },
			evidence(fixed)
		]),
		allow
	);
	assert.equal(result.candidate.streams[0].topics[0].prose, fixed);
	assert.equal(result.candidate.meanings[0].evidence[0].quote, source.packet.text);
});
