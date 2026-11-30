// Exercise both Broker paths with deterministic model replies and real Foundation candidate validation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { assessBrokerConversation } from '../../src/lib/server/livingUnderstanding/brokerAssessment.ts';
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
test('a first call yields a grounded topic and a second call expands the same topic and retains earlier evidence', async () => {
	const initial = input('I enjoy creative work with other people.');
	const v1 = await assessBrokerConversation(
		initial,
		model([discovery, writing, review(), evidence(first)]),
		allow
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
});
test('unsupported final wording is held before candidate persistence', async () => {
	const held = {
		...evidence(first),
		issues: [{ topicIndex: 0, detail: 'Unsupported interpretation.' }]
	};
	await assert.rejects(
		assessBrokerConversation(
			input('I enjoy creative work.'),
			model([discovery, writing, review(), held]),
			allow
		),
		(e) => e.reason === 'BROKER_EVIDENCE_REVIEW'
	);
});
