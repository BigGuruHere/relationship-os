import { checkDorianCallbacks } from './dorian-callback-cases.mjs';
import { brokerProviderFixture } from './broker-provider-fixture.mjs';
// Runs inside the disposable LUR-2 fixture and exercises the real model gateway
// through a synthetic transport. All repository operations use the guarded client.
import assert from 'node:assert/strict';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { reviewBrowser } from '../browser/lu-review-forms.mjs';

function turnCapture(id, date, text) {
	return {
		format: 'conversation-v1',
		binding: { provider: 'ELEVENLABS', conversationId: 'conv_' + id, agentId: 'synthetic-agent' },
		occurredAt: date,
		completeness: 'COMPLETE',
		turns: [
			{ id: 'T1', role: 'AGENT', text: 'Would mornings work for your regular catch-ups?' },
			{ id: 'T2', role: 'OWNER', text },
			...(id === 'assessment_first' ? [
				{ id: 'T3', role: 'OWNER', text: 'I find this friend easy to talk to.' },
				{ id: 'T4', role: 'OWNER', text: 'I want to see this friend more often.' }
			] : [])
		]
	};
}

export async function runLuAssessmentCases({ db, load, vite, otherPersonId, grant, personId, conversations, lu, count }) {
	const { assessFoundationConversation } = await load('server/foundation/luAssessment');
	const route = await vite.ssrLoadModule('/src/routes/people/[id]/notes/[noteId]/review/+page.server.ts');
	const personRoute = await vite.ssrLoadModule('/src/routes/people/[id]/+page.server.ts');
	const owner = { user: { id: 'other', role: 'owner' }, env: 'dev', sessionId: 'fixture-session' };
	let browser;
	let origin = 'https://dev.relish.live';
	const pathname = (id) => '/people/' + personId + '/notes/' + id + '/review';
	const event = (id, query = '', locals = owner, params = { id: personId, noteId: id }) => ({
		url: new URL(pathname(id) + '?conversation=1' + query, origin),
		locals, params, setHeaders() {}
	});
	const action = (name, id, fields, query, locals = owner, requestOrigin = origin) => {
		const input = event(id, query, locals);
		return route.actions[name]({ ...input, request: new Request(input.url, {
			method: 'POST', headers: { origin: requestOrigin }, body: new URLSearchParams(fields)
		}) });
	};
	const status = (code) => (cause) => cause.status === code;
	async function redirectTo(promise) {
		try { await promise; } catch (cause) {
			assert.equal(cause.status, 303);
			return new URL(cause.location, origin);
		}
		assert.fail('Expected review redirect');
	}
	const save = await grant('SAVE_CONVERSATION', 'other');
	const revise = await grant('REVISE_CONVERSATION_SOURCE', 'other');
	const prepare = await grant('PREPARE_LU', 'other');
	const store = await grant('STORE_LU_CANDIDATE', 'other');
	const approve = await grant('APPROVE_LU', 'other');
	const read = await grant('READ_LU', 'other');
	const first = (
		await conversations.savePersonConversation(
			save,
			personId,
			turnCapture('assessment_first', '2026-11-10T03:00:00Z', 'Yes, mornings are best for me.'),
			'First private summary',
			{ kind: 'HUMAN_AUTHORED' }
		)
	).sourceId;
	const next = (
		await conversations.savePersonConversation(
			save,
			personId,
			turnCapture('assessment_next', '2026-11-11T03:00:00Z', 'Only on weekends now.'),
			'Second private summary',
			{ kind: 'HUMAN_AUTHORED' }
		)
	).sourceId;
	const quiet = (
		await conversations.savePersonConversation(
			save,
			personId,
			turnCapture('assessment_quiet', '2026-11-11T04:00:00Z', 'Thanks, Dorian.'),
			'Short private summary',
			{ kind: 'HUMAN_AUTHORED' }
		)
	).sourceId;
	const calls = [];
	const previousFetch = globalThis.fetch;
	const env = ['DATING_REVISION_MODEL', 'OPENAI_API_KEY', 'RELISH_FOUNDATION_LU_REVIEW', 'APP_ORIGIN_DEV',
		'RELISH_FOUNDATION_DORIAN', 'RELISH_FOUNDATION_DORIAN_AGENT_ID', 'RELISH_FOUNDATION_DORIAN_TOOL_SECRET',
		'RELISH_FOUNDATION_DORIAN_AUTO_LU', 'RELISH_FOUNDATION_DORIAN_EVIDENCE_REVIEW',
		'QSTASH_TOKEN', 'QSTASH_CURRENT_SIGNING_KEY', 'QSTASH_NEXT_SIGNING_KEY',
		'ELEVENLABS_API_KEY', 'ELEVENLABS_OUTBOUND_PHONE_NUMBER_ID', 'APP_ORIGIN', 'RAILWAY_ENVIRONMENT_ID', 'RELISH_LEGAL_DOCUMENTS_PUBLISHED',
		'ELEVENLABS_TOOL_SECRET', 'RELISH_PILOT_TERMS_VERSION', 'RELISH_PILOT_CONVERSATIONAL_TERMS', 'RELISH_FOUNDATION_DORIAN_PHONE_AGENT_ID',
		'RELISH_CONTROL_PLANE_ENABLED', 'RELISH_CONTROL_PLANE_ENV', 'RELISH_FOUNDATION_DORIAN_CONSOLE',
		'RELISH_DORIAN_PHONE_FIRST', 'RELISH_EXCHANGE_REALM', 'RELISH_EXCHANGE_TEST_PHONES', 'RELISH_EXCHANGE_BROWSER_ENABLED',
		'RELISH_DEV_FOUNDATION_PILOT_TARGET', 'TELNYX_API_KEY', 'RELISH_DORIAN_SMS_NUMBER', 'TELEPHONY_DEFAULT_COUNTRY',
		'LOGIN_THROTTLE_SECRET', 'SESSION_COOKIE_SECRET', 'SESSION_DAYS'];
	const previousEnv = Object.fromEntries(env.map((key) => [key, process.env[key]]));
	delete process.env.RELISH_FOUNDATION_DORIAN_AUTO_LU;
	delete process.env.RAILWAY_ENVIRONMENT_ID;
	let phase = 'initial';
	let beforeResponse;
	let brokerRepairDeadline;
	let brokerTopicTimeout;
	let brokerEvidenceTimeout;
	const brokerRequests = [];
	let summaryRequests = 0;
	let brokerRepairTimedOut = false;
	let rejectEdit = false;
	let rejectAssessment = false;
	let mismatchQuote = false;
	process.env.DATING_REVISION_MODEL = 'synthetic-lu-model';
	process.env.OPENAI_API_KEY = 'synthetic-intercepted-lu-key';
	globalThis.fetch = async (url, init) => {
		assert.equal(String(url), 'https://api.openai.com/v1/chat/completions');
		const body = JSON.parse(init.body);
		assert.equal(body.model, 'synthetic-lu-model');
		const prompt = body.messages[1].content.split(
			'\n\nReturn strict JSON matching this schema:'
		)[0];
		if (body.messages[0].content.startsWith('Create a private next-call handoff')) {
			summaryRequests++;
			if (phase === 'dorian-quiet') throw new DOMException('Synthetic handoff timeout', 'TimeoutError');
			const turns = JSON.parse(prompt);
			const ownerTurn = turns.find(turn => turn.role === 'OWNER' && /marketing collaborator|documentary editor/.test(turn.text));
			const items = ownerTurn ? [{
				text: ownerTurn.text.includes('documentary editor') ? 'The caller is now looking for a documentary editor.' :
					'The caller is looking for a marketing collaborator.',
				turnId: ownerTurn.id
			}, { text: 'Unsupported item from the agent.', turnId: turns.find(turn => turn.role === 'AGENT').id }] : [];
			return Response.json({ choices: [{ message: { content: JSON.stringify({ items }) } }] });
		}
		if (process.env.RELISH_FOUNDATION_DORIAN_AUTO_LU === 'YES') {
      if (process.env.RELISH_FOUNDATION_DORIAN_EVIDENCE_REVIEW !== 'YES')
        assert.doesNotMatch(body.messages[0].content, /^(Extract the supported new|Repair only the indicated evidence problems)/);
      if (phase === 'dorian-import-linked')
        assert.doesNotMatch(body.messages[0].content, /^You are repairing an INVALID structural review/);
      if (phase === 'dorian-mixed') {
        const evidence = body.messages[0].content.startsWith('Extract the supported new');
        brokerRequests.push(evidence ? 'Evidence review' : prompt.split('\n', 1)[0]);
        if (brokerTopicTimeout && prompt.startsWith('SEMANTIC AREA: Financing')) {
          brokerTopicTimeout = false;
          throw new DOMException('Synthetic topic writing timeout', 'TimeoutError');
        }
        if (brokerEvidenceTimeout && evidence) {
          brokerEvidenceTimeout = false;
          throw new DOMException('Synthetic evidence review timeout', 'TimeoutError');
        }
      }
      if (brokerRepairDeadline && body.messages[0].content.startsWith('Extract the supported new') &&
          JSON.parse(prompt).topics.some(topic => topic.originalDraft)) {
        brokerRepairTimedOut = true;
        brokerRepairDeadline.abort(new DOMException('Synthetic optional repair deadline', 'TimeoutError'));
        assert.equal(init.signal.reason, brokerRepairDeadline.signal.reason);
        init.signal.throwIfAborted();
      }
      const output = brokerProviderFixture(body.messages[0].content,prompt,phase);
      return Response.json({choices:[{message:{content:JSON.stringify(output)}}]});
    }
    const data = JSON.parse(prompt);
		const stage = data.topic ? (data.neighbours ? 'focused-compose' : 'edit-audit')
			: data.draft ? 'audit' : data.decomposition ? 'compose' : 'decompose';
		calls.push({ stage, data });
		if (beforeResponse) await beforeResponse(stage, init.signal);
		let output;
		if (data.targetSpeaker === 'OWNER' && data.source) {
            // Topic-first discovery sees the full transcript and only the self inventory.
            const existing = data.prior.find(p => p.title === 'Catch-up time');
            // Replay a plausible invalid follow-up reference before returning the exact permitted ID.
            const topicRef = existing && !data.correction ? 'invented-saved-topic' : existing?.existingTopicId ?? '';
            output = { areas: [{ existingTopicId: topicRef, suggestedRealm: 'Friendships',
                suggestedTopic: 'Catch-up time', impact: 'SIGNIFICANT', reason: "The owner's preferred timing for social contact.", relevantTurnIds: [data.source.turns.find(t=>t.role==='OWNER').id] }],
                exclusions: data.source.turns.filter(t=>t.role==='OWNER').slice(1).map(t=>({turnId:t.id,reason:'NO_DURABLE_MEANING'})), unresolvedMentions: [] };
            if (phase === 'dorian-mixed') {
                const [goal, equity] = data.source.turns.filter(turn => turn.role === 'OWNER');
                output.areas = [
                    { existingTopicId: '', suggestedRealm: 'Work', suggestedTopic: 'Marketing collaborator',
                        impact: 'SIGNIFICANT', reason: 'The caller has a current collaborator goal.', relevantTurnIds: [goal.id] },
                    { existingTopicId: '', suggestedRealm: 'Financing', suggestedTopic: 'Equity decision',
                        impact: 'SIGNIFICANT', reason: 'The caller is weighing an equity decision.', relevantTurnIds: [equity.id] }
                ];
                output.exclusions = [];
            }
            if (phase === 'dorian-quiet') {
                output.areas = [];
                output.exclusions = data.source.turns.filter(turn => turn.role === 'OWNER')
                    .map(turn => ({ turnId: turn.id, reason: 'CONVERSATIONAL' }));
            }
            if (data.prior.length) output.topicEffects = data.prior.map(p => ({
                existingTopicId: p.existingTopicId, effect: p === existing && output.areas.length ? 'QUALIFIED' : 'UNCHANGED',
                reason: 'The source qualifies the timing preference.',
                relevantTurnIds: p === existing ? output.areas[0]?.relevantTurnIds ?? [] : []
            }));
        } else if (data.area) {
            const ownerTurn = data.turns.find(turn => turn.role === 'OWNER');
            const exactQuote = data.prior ? 'Only on weekends now.' : 'Mornings are best for me.';
            output = { prose: data.prior && data.auditRepair ? 'Prefers morning catch-ups on weekends.' :
                    data.prior ? 'Prefers all catch-ups on weekends.' : 'Prefers mornings for regular catch-ups.',
                effect: data.prior ? 'QUALIFIED' : 'NEW', timeScope: 'CURRENT', retire: [], meanings: [{
                    text: exactQuote, kind: 'PREFERENCE', basis: 'DIRECT_ACCOUNT',
                    uncertainty: null, confidence: 'HIGH', evidence: [{turnId:ownerTurn.id,quote:exactQuote,role:'SUPPORTS'}]
                }] };
            if (phase === 'dorian-mixed') {
                output.prose = data.area.title === 'Marketing collaborator'
                    ? 'The caller is looking for a marketing collaborator.'
                    : 'The caller will offer equity.';
                output.meanings[0].text = output.prose;
                output.meanings[0].evidence[0].quote = ownerTurn.text;
            }
            if (data.auditRepair?.findings.some((finding) => finding.newFinding)) {
                output.prose = 'Now prefers morning catch-ups on weekends.';
            }
            if (data.auditRepair) {
                // Simulate a saved-topic rewrite returning fields that previously caused TOPIC_TARGET.
                output.title = 'A replacement title';
                output.effect = 'NEW';
                output.timeScope = 'HISTORICAL';
                output.retire = [{ meaning: 'foreign-meaning', reason: 'Do not apply.' }];
            }
        } else if (data.areas) {
            // Make the follow-up reject the first draft and verify the revised complete draft.
            const changed = data.draft.find(topic => topic.topicRef === 'A1');
            output = phase === 'dorian-held'
                ? { issues: ['UNSUPPORTED_PROSE', 'OMITTED_MEANING'],
                    findings: ['Gendered wording is unsupported.', 'The rewrite omitted the supported timing detail.'],
                    topicRepairs: [
                        { issue: 'UNSUPPORTED_PROSE', editTopics: ['A1'], instruction: 'Remove unsupported gendered wording.' },
                        { issue: 'OMITTED_MEANING', editTopics: ['A1'], instruction: 'Retain the supported timing detail.' }
                    ] }
                : phase === 'dorian-auto-follow-up' && changed?.prose === 'Prefers morning catch-ups on weekends.'
                ? { issues: ['OMITTED_MEANING'], findings: ['The owner expresses a current change.'],
                    topicRepairs: [{ issue: 'OMITTED_MEANING', editTopics: ['A1'], instruction: 'Preserve “now” from the owner’s source turn T2.', newFinding: true }] }
                : changed?.prose === 'Prefers all catch-ups on weekends.'
                ? { issues: ['UNSUPPORTED_PROSE'], findings: ['The wording overstates the timing preference.'],
                    topicRepairs: [{issue:'UNSUPPORTED_PROSE', editTopics:['A1'], instruction:'Keep the prior morning preference and qualify it with weekends.'}] }
                : { issues: [], findings: [] };
            if (phase === 'dorian-mixed') {
                if (data.heldDrafts) {
                    assert.deepEqual(data.heldDrafts.map(item => item.topicRef), ['A2']);
                    assert.deepEqual(data.draft.map(item => item.title), ['Marketing collaborator']);
                    assert.equal(data.meanings.length, 1);
                } else {
                    output = {
                        issues: ['LOST_QUALIFICATION'], findings: ['A2 converts an open question into a decision.'],
                        topicRepairs: [{ issue: 'LOST_QUALIFICATION', editTopics: ['A2'],
                            instruction: 'Keep the equity decision open.' }],
                        topicHolds: [{ issue: 'LOST_QUALIFICATION', topics: ['A2'] }]
                    };
                }
            }
        } else if (stage === 'decompose') {
			const [agent, answer, ...additional] = data.source.turns;
			assert.equal(agent.role, 'AGENT');
			assert.equal(answer.role, 'OWNER');
			output =
				phase === 'quiet'
					? {
							meanings: [],
							exclusions: [{ turnId: 'T2', reason: 'CONVERSATIONAL' }],
							unresolvedMentions: []
						}
					: {
							meanings: [
								{
									id: 'M1',
									destination: 'D1',
									area: 'Friendships',
									topic: 'Catch-up time',
									text: answer.text,
									kind: 'PREFERENCE',
									basis: 'DIRECT_ACCOUNT',
									confidence: 'HIGH',
									uncertainty: null,
									evidence: [
										{ turnId: agent.id, quote: null, role: 'CONTEXT' },
										{ turnId: answer.id, quote: mismatchQuote ? 'Mornings suit me.' : null, role: 'SUPPORTS' }
									]
								},
								...additional.map((turn, index) => ({
									id: 'M' + (index + 2), destination: 'D' + (index + 2),
									area: 'Friendships', topic: index === 0 ? 'Conversation' : 'Time together',
									text: turn.text, kind: index === 0 ? 'OTHER' : 'WANT',
									basis: index === 0 ? 'EXPRESSED_OPINION' : 'DIRECT_ACCOUNT', confidence: 'HIGH', uncertainty: null,
									evidence: [{ turnId: turn.id, quote: turn.text, role: 'SUPPORTS' }]
								}))
							],
							exclusions: [],
							unresolvedMentions: []
						};
		} else if (stage === 'compose') {
			const topic = {
				destination: 'D1',
				area: 'Friendships',
				title: 'Catch-up time',
				primary: ['M1'],
				contextual: [],
				retire: [],
				timeScope: 'CURRENT'
			};
			output = {
				topics:
					phase === 'quiet'
						? data.prior.map((p) => ({
								...topic,
								destination: p.destination,
								prior: p.ref,
								effect: 'UNCHANGED',
								prose: null,
								timeScope: null,
								primary: []
							}))
						: [
								{
									...topic,
									prior: data.prior[0]?.ref ?? null,
									effect: data.prior.length ? 'QUALIFIED' : 'NEW',
									prose: data.prior.length
										? 'Prefers mornings for catch-ups, on weekends only now.'
										: 'Prefers mornings for regular catch-ups.'
								},
								...data.decomposition.meanings.slice(1).map((meaning) => ({
									...topic, destination: meaning.destination, title: meaning.topic,
									prior: null, effect: 'NEW', prose: meaning.text, primary: [meaning.id]
								}))
							]
			};
		} else if (stage === 'focused-compose') {
			output = { prose: data.meanings[0].text };
		} else if (stage === 'audit' && rejectAssessment) {
			output = {
				issues: ['MISATTRIBUTION'],
				attributionFindings: [{ target: 'TOPIC', topicIndex: 0, issue: 'ONE_SIDED_AS_SHARED' }]
			};
		} else output = { issues: stage === 'edit-audit' && rejectEdit ? ['UNSUPPORTED_PROSE'] : [] };
		return Response.json({ choices: [{ message: { content: JSON.stringify(output) } }] });
	};
	const assess = (id, key) => assessFoundationConversation(owner, personId, id, key);
	async function analyse(id, { browserFlow = false } = {}) {
		if (browser && browserFlow) {
			await browser.page.goto(origin + pathname(id) + '?conversation=1');
			await browser.page.getByRole('button', { name: 'Analyse conversation' }).click();
			await browser.page.waitForURL(/candidate=/);
			return new URL(browser.page.url()).searchParams.get('candidate');
		}
		const current = await route.load(event(id));
		const fields = { sourceVersion: String(current.conversation.sourceVersion), requestKey: current.requestKey };
		const result = await redirectTo(action('assessConversation', id, fields));
		const beforeReplay = calls.length;
		assert.equal(String(await redirectTo(action('assessConversation', id, {
			...fields, sourceVersion: String((await route.load(event(id))).conversation.sourceVersion)
		}))), String(result));
		assert.equal(calls.length, beforeReplay);
		return result.searchParams.get('candidate');
	}
	async function approveTopic(id, candidate, key) {
		if (browser) {
			await browser.page.goto(origin + pathname(id) + '?conversation=1&candidate=' + candidate);
			await browser.page.getByRole('checkbox', { name: 'Approve Catch-up time' }).check();
			await browser.page.getByRole('button', { name: 'Approve selected' }).click();
			await browser.page.waitForURL(/status=APPROVE/);
			assert.equal(await browser.page.locator('details').filter({ hasText: 'Full transcript' }).getAttribute('open'), null);
			assert.equal(await browser.page.getByText('Selected updates saved.').count(), 1);
		} else {
			const fields = { selected: key, decision: 'APPROVE' };
			const query = '&candidate=' + candidate;
			const result = await redirectTo(action('decide', id, fields, query));
			assert.equal(result.searchParams.get('status'), 'APPROVE');
			assert.equal(String(await redirectTo(action('decide', id, fields, query))), String(result));
		}
	}
	try {
		process.env.APP_ORIGIN_DEV = origin;
		if (process.env.RELISH_BROWSER_LU_TEST === 'YES') {
			browser = await reviewBrowser(vite, route, owner);
			origin = browser.origin;
		}
		delete process.env.RELISH_FOUNDATION_LU_REVIEW;
		const initial = await route.load(event(first));
		const firstFields = { sourceVersion: '1', requestKey: initial.requestKey };
		assert.equal(initial.enabled, false);
		await assert.rejects(action('compareWriting', first, firstFields), status(404));
		await assert.rejects(action('assessConversation', first, firstFields), status(404));
		await assert.rejects(assess(first, 'initial'), /unavailable/);
		assert.equal(calls.length, 0);
		process.env.RELISH_FOUNDATION_LU_REVIEW = 'YES';
		await assert.rejects(route.load(event(first, '', { ...owner, user: { id: 'stranger', role: 'owner' } })), status(404));
		await assert.rejects(route.load(event(first, '', { ...owner, env: 'prod' })), status(404));
		await assert.rejects(route.load(event(first, '', { ...owner, user: { id: 'other', role: 'member' } })), status(404));
		await assert.rejects(route.load(event(first, '', owner, { id: otherPersonId, noteId: first })), status(404));
		await assert.rejects(action('assessConversation', first, firstFields, '', owner, 'https://example.test'), status(403));
		await assert.rejects(action('compareWriting', first, firstFields, '', owner, 'https://example.test'), status(403));

		const nativeTimeout = AbortSignal.timeout;
		const budgets = [];
		const overall = new AbortController();
		let failed;
		try {
			AbortSignal.timeout = (milliseconds) => {
				budgets.push(milliseconds);
				return milliseconds === 240_000 ? overall.signal : nativeTimeout(milliseconds);
			};
			beforeResponse = async (stage, signal) => {
				if (stage === 'compose') {
					beforeResponse = undefined;
					overall.abort(new DOMException('Synthetic assessment deadline', 'TimeoutError'));
					assert.equal(signal.reason, overall.signal.reason);
					signal.throwIfAborted();
				}
			};
			failed = await action('assessConversation', first, firstFields);
		} finally {
			AbortSignal.timeout = nativeTimeout;
			beforeResponse = undefined;
		}
		assert.deepEqual(budgets.filter((ms) => [240_000, 90_000, 45_000].includes(ms)), [240_000, 90_000, 45_000]);
		assert.equal(failed.status, 503);
		assert.match(failed.data.message, /Analysis took too long/);
		assert.equal(failed.data.retryKey, firstFields.requestKey);
		assert.equal(await count('FoundationLuCandidate'), 1);
		const recoveredTimeout = await route.load(event(first));
		assert.equal(recoveredTimeout.candidate, null);
		assert.equal(recoveredTimeout.failedReview.reason, 'MODEL_TIMEOUT');
		assert.equal(recoveredTimeout.failedReview.message, failed.data.message);
		assert.equal(await count('FoundationLuRevision'), 0);
		assert.equal((await route.load(event(first))).conversation.summary, 'First private summary');
		assert.equal((await action('assessConversation', first, firstFields)).status, 409);
		const warn = console.warn;
		const diagnostics = [];
		rejectAssessment = true;
		try {
			console.warn = (message) => diagnostics.push(JSON.parse(message));
			const invalid = await action('assessConversation', first, { ...firstFields, sourceVersion: '2' });
			assert.equal(invalid.status, 422);
			assert.equal(invalid.data.retryKey, firstFields.requestKey);
			assert.equal(diagnostics.length, 1);
			const { reference } = diagnostics[0];
			assert.match(reference, /^[a-f0-9-]{36}$/);
			assert.ok(invalid.data.message.endsWith(reference));
			const { stages, audits, repairs, durationMs, ...logFields } = diagnostics[0];
			assert.ok(durationMs >= 0);
			assert.deepEqual(logFields, {
				component: 'relish.lu.review', operation: 'analyse', reference,
				outcome: 'FAILED', model: 'synthetic-lu-model', promptVersion: 'foundation-lu-2026-11-v7',
				stage: 'audit', attempt: 2, reason: 'MISATTRIBUTION'
			});
			assert.deepEqual(stages.map(({ durationMs: ms, ...stage }) => {
				assert.ok(ms >= 0);
				return stage;
			}), [1, 2].flatMap((attempt) => ['decompose', 'compose', 'audit']
				.map((stage) => ({ stage, attempt, outcome: 'COMPLETED' }))));
			assert.deepEqual(audits, [1, 2].map((attempt) => ({
				attempt, issues: ['MISATTRIBUTION'], attributionIssues: ['ONE_SIDED_AS_SHARED']
			})));
			assert.deepEqual(repairs, [{ stage: 'audit', reason: 'MISATTRIBUTION' }]);
			const reopened = await route.load(event(first));
			assert.equal(reopened.candidate, null);
			assert.equal(reopened.failedReview.reference, reference);
			assert.deepEqual(reopened.failedReview.stageReview, JSON.parse(JSON.stringify(invalid.data.stageReview)));
			assert.equal((await route.load(event(first, '&candidate=' + reference))).candidate, null);
			assert.equal((await action('decide', first, { decision: 'REJECT' }, '&candidate=' + reference)).status, 409);
			const panels = invalid.data.stageReview;
			assert.deepEqual(panels.map(({ stage, attempt, reason }) => [stage, attempt, reason]), [
				['decompose', 1, undefined], ['compose', 1, undefined], ['audit', 1, undefined],
				['audit', 1, 'MISATTRIBUTION'],
				['decompose', 2, undefined], ['compose', 2, undefined], ['audit', 2, undefined],
				['audit', 2, 'MISATTRIBUTION']
			]);
			assert.ok(panels[0].items[0].text.includes('Whole turn'));
			assert.ok(panels[1].items[0].text.includes('Primary meanings: M1'));
			assert.equal(JSON.stringify(diagnostics).includes('stageReview'), false);
			const finding = invalid.data.reviewFindings[0];
			assert.equal(finding.claim, 'Prefers mornings for regular catch-ups.');
			assert.equal(finding.evidence[0].speaker, 'AGENT');
			assert.ok(finding.evidence.some((item) => item.speaker === 'OWNER' && item.role === 'SUPPORTS'));
			assert.equal(JSON.stringify(diagnostics).includes(finding.claim), false);
			const retry = calls.at(-3).data.attributionRepair;
			assert.deepEqual(retry, [{ issue: 'ONE_SIDED_AS_SHARED', claim: finding.claim, turnIds: ['T1', 'T2'] }]);
			if (browser) {
				await browser.page.goto(origin + pathname(first) + '?conversation=1');
				// Open a clean GET, with no action response available to the page.
				await browser.page.getByText('Analysis steps', { exact: true }).click();
				await browser.page.getByText('Extraction · Attempt 1', { exact: true }).click();
				assert.ok(await browser.page.getByRole('button', { name: 'Copy item' }).first().isVisible());
				await browser.page.getByText('Why these suggestions were held', { exact: true }).click();
				assert.equal(await browser.page.getByText(finding.claim, { exact: true }).count(), 1);
				assert.ok(await browser.page.getByText('Dorian · context · Turn T1', { exact: true }).count());
			}
		} finally {
			console.warn = warn;
			rejectAssessment = false;
		}
		assert.equal(await count('FoundationLuCandidate'), 2);
		assert.equal(await count('FoundationLuRevision'), 0);
		mismatchQuote = true;
		const retried = await redirectTo(action('assessConversation', first, { ...firstFields, sourceVersion: '2' }));
		mismatchQuote = false;
		const ready = retried.searchParams.get('candidate');
		const query = '&candidate=' + ready;
		assert.equal((await route.load(event(first))).failedReview, null);
		const initialReview = await route.load(event(first, query));
		assert.deepEqual(initialReview.candidate.stageReview.map(({ stage, reason }) => [stage, reason]), [
			['decompose', undefined], ['decompose', 'REPAIRED_CITATIONS'], ['compose', undefined], ['audit', undefined]
		]);
		assert.ok(initialReview.candidate.stageReview[0].items.some(({ title }) => title.includes('My view of our relationship')));
		assert.deepEqual(initialReview.candidate.groups.map((group) => group.group), ['self', 'person', 'relationship']);
		const initialTopic = initialReview.candidate.groups[0].topics[0];
		assert.equal(initialTopic.prose, 'Prefers mornings for regular catch-ups.');
		assert.equal(initialTopic.meanings[0].evidence[0].role, 'CONTEXT');
		assert.equal(initialTopic.meanings[0].evidence[1].quote, 'Yes, mornings are best for me.');
		assert.equal((await route.load(event(next, query))).candidate, null);
		assert.equal((await action('decide', next, { selected: initialTopic.key, decision: 'APPROVE' }, query)).status, 409);
		assert.equal(await count('FoundationLuRevision'), 0);
		const input = await lu.prepareLuAssessment(prepare, personId, first);
		const original = await lu.resumeLuAssessment(store, personId, input, firstFields.requestKey);
		assert.equal(original.provenance.invocations.length, 3);
		assert.deepEqual(original.provenance.repairs, [{ stage: 'decompose', reason: 'INVALID_QUOTE' }]);
		assert.ok(original.provenance.invocations.every((inv) => inv.model === 'synthetic-lu-model'));
		assert.equal(original.candidate.meanings[0].generation.invocationId, original.provenance.invocations[0].invocationId);
		const beforeComparison = calls.length;
		const beforeCandidates = await count('FoundationLuCandidate');
		if (browser) {
			await browser.page.goto(origin + pathname(first) + '?conversation=1' + query);
			await browser.page.getByText('Compare writing approaches', { exact: true }).first().click();
			await browser.page.getByRole('button', { name: 'Compare writing approaches' }).click();
			await browser.page.getByText('One topic at a time', { exact: true }).first().waitFor();
			assert.equal(await browser.page.getByText('Audit passed.', { exact: true }).count(), 2);
		} else {
			const result = await action('compareWriting', first, { sourceVersion: '2' }, query);
			assert.equal(result.comparisonSourceVersion, 2);
			assert.equal(result.comparison.topics.length, 3);
			assert.equal(result.comparison.topics[0].together, initialTopic.prose);
			assert.equal(result.comparison.topics[0].focused, 'Yes, mornings are best for me.');
			assert.deepEqual(result.comparison.together.issues, []);
			assert.deepEqual(result.comparison.focused.issues, []);
		}
		assert.deepEqual(calls.slice(beforeComparison).map(({ stage }) => stage),
			['decompose', 'compose', 'audit', 'focused-compose', 'focused-compose', 'focused-compose', 'audit']);
		assert.equal(await count('FoundationLuCandidate'), beforeCandidates);
		assert.equal(await count('FoundationLuRevision'), 0);
		assert.equal((await route.load(event(first, query))).candidate.id, ready);
		const editFields = { topic: initialTopic.key, prose: 'Morning catch-ups suit me best.' };
		rejectEdit = true;
		const invalidEdit = await action('editProposal', first, editFields, query);
		assert.equal(invalidEdit.status, 422);
		assert.equal(invalidEdit.data.draft.prose, editFields.prose);
		rejectEdit = false;
		let edited;
		if (browser) {
			await browser.page.goto(origin + pathname(first) + '?conversation=1' + query);
			const catchUpTopic = browser.page.locator('article').filter({
				has: browser.page.getByRole('heading', { name: 'Catch-up time', exact: true })
			});
			await catchUpTopic.getByText('Edit wording', { exact: true }).click();
			await catchUpTopic.getByRole('textbox', { name: 'Paragraph' }).fill(editFields.prose);
			await catchUpTopic.getByRole('button', { name: 'Validate edit' }).click();
			await browser.page.waitForURL((url) => url.searchParams.has('candidate') && url.searchParams.get('candidate') !== ready);
			edited = new URL(browser.page.url()).searchParams.get('candidate');
		} else {
			const result = await redirectTo(action('editProposal', first, editFields, query));
			edited = result.searchParams.get('candidate');
			const beforeReplay = calls.length;
			assert.equal(String(await redirectTo(action('editProposal', first, editFields, query))), String(result));
			assert.equal(calls.length, beforeReplay);
		}
		const editedReview = await route.load(event(first, '&candidate=' + edited));
		assert.equal(editedReview.candidate.groups[0].topics[0].ownerEdited, true);
		assert.equal(editedReview.candidate.groups[0].topics[0].prose, editFields.prose);
		await approveTopic(first, edited, initialTopic.key);
		const destination = input.packet.destinations[0];
		assert.equal((await route.load(event(first))).history.length, 1);
		const v1 = await lu.readLuRevision(read, destination);
		assert.equal(v1.topics[0].effect, 'NEW');
		assert.equal(v1.topics[0].ownerEdited, true);
		assert.equal(v1.topics[0].prose, editFields.prose);
		phase = 'followup';
		const followup = await analyse(next, { browserFlow: true });
		const nextTopic = (await route.load(event(next, '&candidate=' + followup))).candidate.groups[0].topics[0];
		assert.equal(nextTopic.before, editFields.prose);
		await approveTopic(next, followup, nextTopic.key);
		const v2 = await lu.readLuRevision(read, destination);
		assert.equal(v2.revisionNumber, 2);
		assert.equal(v2.topics[0].effect, 'QUALIFIED');
		assert.equal(v2.topics[0].meaningVersionIds[0], v1.topics[0].meaningVersionIds[0]);
		assert.deepEqual(await lu.readLuRevision(read, destination, 1), v1);
		const historic = await route.load(event(next, '&group=self&revision=1&topic=' + v1.topics[0].topicId +
			'&evidence=' + v1.topics[0].versionId));
		assert.equal(historic.history[0].revision, 1);
		const quotes = historic.history[0].topics[0].evidence;
		assert.ok(quotes.some((quote) => quote.speaker === 'AGENT' && quote.role === 'CONTEXT'));
		assert.ok(quotes.some((quote) => quote.speaker === 'OWNER' && quote.link.includes(first) && quote.quote === 'Yes, mornings are best for me.'));
		if (browser) {
			await browser.page.getByRole('link', { name: 'Earlier wording' }).click();
			assert.equal(await browser.page.getByText(editFields.prose, { exact: true }).count(), 1);
			await browser.page.getByRole('link', { name: 'View evidence' }).click();
			assert.ok(await browser.page.getByRole('link', { name: 'Open source transcript' }).count());
		}
		delete process.env.RELISH_FOUNDATION_LU_REVIEW;
		assert.equal((await route.load(event(next))).history[0].revision, 2);
		await assert.rejects(action('decide', next, { decision: 'DEFER' }, '&candidate=' + followup), status(404));
		process.env.RELISH_FOUNDATION_LU_REVIEW = 'YES';

		phase = 'quiet';
		const quietReview = await route.load(event(quiet));
		await redirectTo(action('assessConversation', quiet, { sourceVersion: '1', requestKey: quietReview.requestKey }));
		const noChange = await assess(quiet, 'quiet');
		assert.equal(noChange.outcome, 'NO_CHANGE');
		assert.deepEqual(await assess(quiet, 'quiet'), noChange);
		assert.equal(await count('FoundationLuRevision'), 2);

		phase = 'followup';
		const deferred = await analyse(next);
		assert.equal((await redirectTo(action('decide', next, { decision: 'DEFER' }, '&candidate=' + deferred))).searchParams.get('status'), 'DEFER');
		const rejected = await analyse(next);
		assert.equal((await redirectTo(action('decide', next, { decision: 'REJECT' }, '&candidate=' + rejected))).searchParams.get('status'), 'REJECT');
		assert.equal(await count('FoundationLuRevision'), 2);
		const pending = await assess(next, 'pending-review');
		// Change eligibility without changing the current topic head or current source.
		const before = await count('FoundationLuCandidate');
		beforeResponse = async () => {
			beforeResponse = undefined;
			await conversations.reviseConversationSource(revise, personId, first, 2, 'STORED_ONLY');
		};
		const beforeCalls = calls.length;
		await assert.rejects(assess(next, 'permission-change'), /conflicts/);
		assert.equal(calls.length, beforeCalls + 1);
		assert.equal(await count('FoundationLuCandidate'), before);
		await assert.rejects(assess(quiet, 'quiet'), /conflicts/);
		assert.equal(await lu.readLuRevision(read, destination), null);
		await assert.rejects(
			lu.approveLuCandidate(approve, pending.candidateId, {
				requestKey: 'stale-approval',
				decision: 'APPROVE',
				selected: [
					{
						subjectId: destination.subjectId,
						perspectiveId: destination.perspectiveId,
						topicKey: 'P1'
					}
				]
			}),
			/conflicts/
		);
		beforeResponse = async () => {
			beforeResponse = undefined;
			await conversations.reviseConversationSource(revise, personId, next, 2, 'STORED_ONLY');
		};
		await assert.rejects(assess(next, 'current-source-withdrawal'), /unavailable/);
		assert.equal(await count('FoundationLuCandidate'), before);
		assert.equal(await count('FoundationLuRevision'), 2);
        // Exercise two manual imports through the public form action and the existing review route.
        const importTranscript = (fields, locals = owner, requestOrigin = origin, id = personId) => {
            const url = new URL('/people/' + id + '?/importTranscript', origin);
            return personRoute.actions.importTranscript({
                locals, params: { id }, url,
                request: new Request(url, { method: 'POST', headers: { origin: requestOrigin }, body: new URLSearchParams(fields) })
            });
        };
        const firstOwnerTurn = 'Mornings are best for me. Thanks for asking about the catch-ups. We still have time to settle the arrangements next week.';
        const firstFieldsForImport = { importId: randomUUID(), summary: 'Catch-up preferences', utcTime: '2026-11-12T03:00',
            transcript: 'Context: What time works for you?\nYou: ' + firstOwnerTurn };
        await assert.rejects(importTranscript(firstFieldsForImport, owner, 'https://wrong.example'), status(403));
        await assert.rejects(importTranscript(firstFieldsForImport, { ...owner, env: 'prod' }), status(404));
        await assert.rejects(importTranscript(firstFieldsForImport, { ...owner, user: { ...owner.user, role: 'member' } }), status(404));
        await assert.rejects(importTranscript(firstFieldsForImport, owner, origin, otherPersonId), status(404));
        assert.equal((await importTranscript({ ...firstFieldsForImport, transcript: 'Mystery: Mornings are best for me.' })).status, 400);
        assert.equal((await importTranscript({ ...firstFieldsForImport, transcript: 'Context: What time works for you?' })).status, 400);

        let importedFirst;
        let importedV1;
        for (let round = 0; round < 2; round++) {
            const submitted = round
                ? { importId: randomUUID(), summary: 'Weekend follow-up', utcTime: '2026-11-13T03:00', transcript: 'You: Only on weekends now.' }
                : firstFieldsForImport;
            const callsBeforeImport = calls.length;
            const imported = await redirectTo(importTranscript(submitted));
            assert.equal(String(await redirectTo(importTranscript(submitted))), String(imported));
            assert.equal((await importTranscript({ ...submitted, transcript: 'You: A different transcript.' })).status, 409);
            assert.equal(calls.length, callsBeforeImport);
            assert.match(imported.pathname, /\/notes\/[0-9a-f-]+\/review$/);
            const source = imported.pathname.split('/').at(-2);
            if (!round) importedFirst = source;
            const stored = await conversations.readPersonConversation(await grant('READ_CONVERSATION', 'other'), personId, source);
            assert.equal(stored.imported, true);
            assert.equal(stored.sourceVersion, 1);
            assert.equal(stored.turns.at(-1).role, 'OWNER');
            assert.equal(stored.turns.at(-1).text, round ? 'Only on weekends now.' : firstOwnerTurn);
            if (!round) assert.equal(stored.turns[0].role, 'UNRESOLVED');
            const initialSelf = await route.load(event(source));
            const fields = { method: 'SELF_TOPICS', sourceVersion: String(initialSelf.conversation.sourceVersion), requestKey: initialSelf.requestKey };
            const location = await redirectTo(action('assessConversation', source, fields));
            const candidateId = location.searchParams.get('candidate');
            const reviewed = await route.load(event(source, '&candidate=' + candidateId));
            assert.deepEqual(reviewed.candidate.groups.map(g=>g.group), ['self']);
            assert.ok(reviewed.candidate.stageReview.some(panel =>
                panel.items.some(item => item.title === 'Area of understanding: Catch-up time')));
            if (round) assert.ok(reviewed.candidate.stageReview.some(panel =>
                panel.stage === 'decompose' && panel.reason === 'DISCOVERY_UNKNOWN_TOPIC'));
            const oldCalls = calls.length;
            fields.sourceVersion = String(reviewed.conversation.sourceVersion);
            assert.equal(String(await redirectTo(action('assessConversation', source, fields))), String(location));
            assert.equal(calls.length, oldCalls);
            const topic = reviewed.candidate.groups[0].topics[0];
            assert.equal(topic.effect, round ? 'QUALIFIED' : 'NEW');
            assert.equal(reviewed.candidate.sourceVersion, reviewed.conversation.sourceVersion);
            assert.equal(topic.meanings[0].evidence[0].turnId, stored.turns.at(-1).id);
            assert.equal(topic.meanings[0].evidence[0].quote, round ? 'Only on weekends now.' : 'Mornings are best for me.');
            if (browser && !round) {
                await browser.page.goto(location.href);
                await browser.page.getByText('Supporting evidence', { exact: true }).click();
                const quote = browser.page.locator('blockquote').getByText('Mornings are best for me.', { exact: true });
                const fullTurn = browser.page.locator('blockquote').getByText(firstOwnerTurn, { exact: true });
                assert.equal(await quote.isVisible(), true);
                assert.equal(await fullTurn.isVisible(), false);
                await browser.page.getByText('Read full source turn', { exact: true }).click();
                assert.equal(await fullTurn.isVisible(), true);
            }
            if (round) {
                assert.equal(topic.prose, 'Prefers morning catch-ups on weekends.');
                assert.equal(topic.title, 'Catch-up time');
                assert.equal(topic.timeScope, 'CURRENT');
                assert.equal(topic.before, importedV1.topics[0].prose);
                assert.deepEqual(await lu.readLuRevision(read, destination), importedV1);
                assert.ok(reviewed.candidate.stageReview.some(panel => panel.stage === 'audit' && panel.attempt === 2));
            }
            await redirectTo(action('decide', source, {decision:'APPROVE',selected:topic.key}, '&candidate='+candidateId));
            const history = (await route.load(event(source))).history;
            assert.ok(history.some(h=>h.group==='self'));
            const snapshot = await lu.readLuRevision(read, destination);
            if (!round) {
                importedV1 = snapshot;
            } else {
                const currentTopic = snapshot.topics.find(item => item.topicId === importedV1.topics[0].topicId);
                assert.ok(currentTopic);
                assert.equal(snapshot.revisionNumber, importedV1.revisionNumber + 1);
                assert.deepEqual(await lu.readLuRevision(read, destination, importedV1.revisionNumber), importedV1);
                const evidence = await route.load(event(source, '&group=self&topic=' + currentTopic.topicId + '&evidence=' + currentTopic.versionId));
                const quotes = evidence.history[0].topics[0].evidence;
                assert.ok(quotes.some(quote => quote.link.includes(importedFirst) && quote.quote === 'Mornings are best for me.'));
                assert.ok(quotes.some(quote => quote.link.includes(source) && quote.quote === 'Only on weekends now.'));
            }
        }

		// Exercise the participant launch, durable worker, operator approval and private next-call tool.
		process.env.RELISH_FOUNDATION_DORIAN = 'YES';
		process.env.RELISH_FOUNDATION_DORIAN_AGENT_ID = 'synthetic-agent';
		process.env.RELISH_FOUNDATION_DORIAN_TOOL_SECRET = 'synthetic-tool-secret';
		process.env.ELEVENLABS_API_KEY = 'synthetic-elevenlabs-key';
		// Exercise the full Dorian route flow on the canonical production origin.
		const policyOrigin = 'https://app.relish.live';
		origin = policyOrigin;
		owner.env = 'prod';
		process.env.APP_ORIGIN = policyOrigin;
		process.env.RELISH_LEGAL_DOCUMENTS_PUBLISHED = 'YES';
		process.env.RELISH_PILOT_TERMS_VERSION = 'fixture-v1';
		process.env.RELISH_PILOT_CONVERSATIONAL_TERMS = 'YES';
		const callRoute = await vite.ssrLoadModule('/src/routes/dorian/+page.server.ts');
		const { policyInstructionForCaller } = await load('server/core/relishCallPolicy');
		const operator = await vite.ssrLoadModule('/src/routes/operator/dorian-foundation/[id]/+page.server.ts');
		const tool = await vite.ssrLoadModule('/src/routes/api/webhooks/elevenlabs/tools/foundation-memory/+server.ts');
		const { processDorianFoundationCall } = await load('server/foundation/dorianCalls');
		const participant = { ...owner, sessionId: 'participant-browser-session', user: { id: 'stranger', role: 'member' } };
		// A private default-profile name personalises only its own account.
		await db.query('INSERT INTO "Profile" (id, "userId", "displayName", "isDefault") VALUES ($1,$2,$3,true)', ['startup-profile', 'stranger', 'Alex Smith']);
		const launchUrl = new URL('/dorian', origin);
		async function launch(number, locals = participant, consent = '', policyVersion = 'fixture-v1', requestOrigin = origin) {
			const conversationId = 'conv_pilot_' + number;
			const response = await callRoute.actions.start({ locals, url: launchUrl, setHeaders() {},
				request: new Request(launchUrl, { method: 'POST', headers: { origin: requestOrigin },
					body: new URLSearchParams({ consent, policyVersion }) }),
				fetch: async () => Response.json({ token: 'synthetic-call-token', conversation_id: conversationId })
			});
			return { conversationId, response };
		}
		// A fixed past deadline keeps the fixture independent of database and worker clock skew.
		async function makeCallDue(conversationId) {
			await db.query('UPDATE "DorianFoundationCall" SET "nextAttemptAt"=$1 WHERE "conversationId"=$2',
				[new Date(0), conversationId]);
		}
		async function finishCall(conversationId, agentId, signingKey = 'synthetic-post-call-secret', type = 'post_call_transcription') {
			const postCall = await vite.ssrLoadModule('/src/routes/api/webhooks/elevenlabs/+server.ts');
			const url = new URL('/api/webhooks/elevenlabs', origin);
			const body = JSON.stringify({ type, data: {
				conversation_id: conversationId, agent_id: agentId,
				transcript: [{ role: 'user', message: 'Fixture participant speech.' }]
			} });
			const timestamp = Math.floor(Date.now() / 1000);
			const signature = createHmac('sha256', signingKey).update(timestamp + '.' + body).digest('hex');
			return postCall.POST({request: new Request(url, {
				method: 'POST', headers: {'elevenlabs-signature': 't=' + timestamp + ',v0=' + signature}, body
			})});
		}
		process.env.ELEVENLABS_POST_CALL_WEBHOOK_SECRET = 'synthetic-post-call-secret';
		process.env.ELEVENLABS_WEBHOOK_MAX_AGE_SECONDS = '300';

		async function memory(conversationId, secret = 'synthetic-tool-secret') {
			const url = new URL('/api/webhooks/elevenlabs/tools/foundation-memory', origin);
			return tool.POST({ url, locals: { env: 'prod' }, request: new Request(url, {
				method: 'POST', headers: { authorization: 'Bearer ' + secret }, body: JSON.stringify({ conversation_id: conversationId })
			}) });
		}
		process.env.ELEVENLABS_TOOL_SECRET = 'synthetic-shared-name-tool-secret';
		const nameTool = await vite.ssrLoadModule('/src/routes/api/webhooks/elevenlabs/tools/save-preferred-name/+server.ts');
		async function saveName(conversationId, session, name, secret = process.env.ELEVENLABS_TOOL_SECRET) {
			return nameTool.POST({ request: new Request(new URL('/api/webhooks/elevenlabs/tools/save-preferred-name', origin), {
				method: 'POST', headers: { authorization: 'Bearer ' + secret },
				body: JSON.stringify({ conversation_id: conversationId, relish_network_session: session, preferred_name: name })
			}) });
		}
		assert.equal((await launch('missing-consent', participant, '')).response.status, 400);
		assert.equal((await launch('stale-consent', participant, '1', 'fixture-v0')).response.status, 400);
		const termsState = locals => callRoute.load({ locals, url: launchUrl, setHeaders() {} });
		assert.equal((await termsState(participant)).accepted, false);
		// Seed the exact record made by the voice acceptance tool for a separate account.
		await db.query(`INSERT INTO "RelishCallPolicyAcceptance"
			(id, "userId", "policyVersion", "termsUrl", "privacyUrl", "sessionId", "conversationId", method)
			VALUES ('voice-fixture', $1, 'fixture-v1', $2, $3, 'phone-fixture', 'conv_phone_fixture', 'VOICE_EXPLICIT')`,
			[owner.user.id, policyOrigin + '/legal/terms', policyOrigin + '/legal/privacy']);
		assert.equal((await termsState(owner)).accepted, true);
		assert.equal((await termsState(participant)).accepted, false);
		for (const round of [1, 2]) {
			const { conversationId, response } = round === 1
				? await launch(round, participant, '1')
				: await launch(round, { ...participant, sessionId: 'later-browser-session' });
			assert.equal((await termsState(participant)).accepted, true);
			assert.equal((await policyInstructionForCaller(participant.user.id)).accepted, true);
			assert.equal((await db.query('SELECT method FROM "RelishCallPolicyAcceptance" WHERE "userId"=$1',
				[participant.user.id])).rows[0].method, 'BROWSER_EXPLICIT');
			assert.deepEqual(Object.keys(response).sort(), ['initiation', 'reference', 'token']);
			assert.equal(response.initiation.dynamicVariables.relish_terms_status, 'ACCEPTED');
			assert.equal(response.initiation.dynamicVariables.user_name, round === 1 ? 'Alex' : 'Lex');
			if (round === 1) {
				const token = response.initiation.dynamicVariables.relish_network_session;
				assert.equal((await saveName(conversationId, token, 'Lex', 'wrong-secret')).status, 401);
				assert.equal((await saveName(conversationId, '0'.repeat(64), 'Lex')).status, 403);
				assert.deepEqual(await (await saveName(conversationId, token, 'Lex')).json(),
					{ status: 'SAVED', preferredName: 'Lex' });
				assert.equal((await db.query('SELECT "displayName" FROM "Profile" WHERE id=$1',
					['startup-profile'])).rows[0].displayName, 'Alex Smith');
			}
			assert.equal(response.initiation.dynamicVariables.continuity_status, round === 1 ? 'FIRST_SAVED_CALL' : 'RETURNING');
			assert.equal(JSON.parse(response.initiation.dynamicVariables.living_understanding).length, round - 1);
			if (round === 2) {
				assert.match(response.initiation.dynamicVariables.last_call_summary, /Mornings are best for me/);
				assert.doesNotMatch(response.initiation.dynamicVariables.last_call_summary, /When do you like/);
			}
			const before = (await (await memory(conversationId)).json()).topics;
			assert.equal(before.length, round - 1);
			assert.equal((await memory(conversationId, 'wrong-secret')).status, 401);
			assert.deepEqual((await (await memory('conv_nonexistent')).json()).topics, []);
			await makeCallDue(conversationId);
			const quote = round === 1 ? 'Mornings are best for me.' : 'Only on weekends now.';
			assert.equal(await processDorianFoundationCall(async () => ({
				conversation_id: conversationId, agent_id: 'synthetic-agent', status: 'done',
				transcript: [{ role: 'agent', message: 'When do you like to catch up?' }, { role: 'user', message: quote }]
			})), true);
			const row = (await db.query('SELECT * FROM "DorianFoundationCall" WHERE "conversationId"=$1', [conversationId])).rows[0];
			assert.equal(row.state, 'READY');
			assert.deepEqual((await (await memory(conversationId)).json()).topics, before);
			const url = new URL('/operator/dorian-foundation/' + row.id + '?candidate=' + row.candidateId, origin);
			const input = { locals: owner, params: { id: row.id }, url, setHeaders() {} };
			await assert.rejects(operator.load({ ...input, locals: participant }), status(404));
			await assert.rejects(conversations.readPersonConversation(await grant('READ_CONVERSATION', 'stranger'),
				row.subjectId, row.sourceId), /unavailable/);
			const reviewed = await operator.load(input);
			assert.deepEqual(reviewed.candidate.groups.map(group => group.group), ['self']);
			assert.equal(reviewed.history[0]?.revision ?? 0, round - 1);
			const topic = reviewed.candidate.groups[0].topics[0];
			assert.equal(topic.meanings[0].evidence[0].quote, quote);
			if (round === 2) assert.ok(reviewed.candidate.stageReview.some(panel => panel.stage === 'audit' && panel.attempt === 2));
			await redirectTo(operator.actions.decide({ ...input, request: new Request(url, {
				method: 'POST', headers: { origin }, body: new URLSearchParams({ decision: 'APPROVE', selected: topic.key })
			}) }));
			const approved = await operator.load(input);
			assert.equal(approved.history[0].revision, round);
			assert.equal((await (await memory(conversationId)).json()).topics.length, 1);
			if (round === 2) {
				const current = approved.history[0].topics[0];
				url.searchParams.set('evidence', current.versionId);
				const result = await operator.load(input);
				assert.ok(result.history[0].topics[0].evidence.some(item => item.quote === 'Mornings are best for me.'));
				assert.ok(result.history[0].topics[0].evidence.some(item => item.quote === quote));
			}
		}
		process.env.RELISH_PILOT_TERMS_VERSION = 'fixture-v2';
		assert.equal((await termsState(participant)).accepted, false);
		assert.equal((await policyInstructionForCaller(participant.user.id)).accepted, false);
		assert.equal((await launch('changed-policy')).response.status, 400);
		process.env.RELISH_PILOT_TERMS_VERSION = 'fixture-v1';
		await assert.rejects(launch('cross-origin', participant, '', 'fixture-v1', 'https://example.com'), status(403));
		const separateCall = await launch(3, owner);
		assert.equal(separateCall.response.token, 'synthetic-call-token');
		assert.equal(separateCall.response.initiation.dynamicVariables.last_call_summary, '');
		assert.equal(separateCall.response.initiation.dynamicVariables.living_understanding, '[]');
		assert.deepEqual((await (await memory(separateCall.conversationId)).json()).topics, []);

		// Replay the two v6 audit findings after a repair and keep the approved revision live.
		phase = 'dorian-held';
		const heldCall = await launch(4);
		await makeCallDue(heldCall.conversationId);
		await processDorianFoundationCall(async () => ({
			conversation_id: heldCall.conversationId, agent_id: 'synthetic-agent', status: 'done',
			transcript: [{ role: 'agent', message: 'When should we catch up?' }, { role: 'user', message: 'Only on weekends now.' }]
		}));
		const heldRow = (await db.query('SELECT * FROM "DorianFoundationCall" WHERE "conversationId"=$1',
			[heldCall.conversationId])).rows[0];
		assert.equal(heldRow.state, 'HELD');
		assert.equal(heldRow.candidateId, null);
		const heldUrl = new URL('/operator/dorian-foundation/' + heldRow.id, origin);
		const heldReview = await operator.load({ locals: owner, params: { id: heldRow.id }, url: heldUrl, setHeaders() {} });
		assert.ok(heldReview.failedReview.stageReview.some(panel => panel.stage === 'audit' && panel.attempt === 2));
		assert.equal(heldReview.history[0].revision, 2);
		assert.deepEqual((await (await memory(heldCall.conversationId)).json()).topics,
			[{ title: 'Catch-up time', prose: 'Prefers morning catch-ups on weekends.' }]);

		assert.equal(heldReview.failedReview.structuralCheckpoint, undefined);
		const beforeRetry = calls.length;
		await redirectTo(operator.actions.retry({
			locals: owner, params: { id: heldRow.id }, url: heldUrl,
			request: new Request(heldUrl, { method: 'POST', headers: { origin } })
		}));
		phase = 'followup';
		assert.equal(await processDorianFoundationCall(async () => {
			assert.fail('A structural retry must use the stored transcript.');
		}), true);
		const retryRow = (await db.query('SELECT state, "candidateId" FROM "DorianFoundationCall" WHERE id=$1', [heldRow.id])).rows[0];
		assert.equal(retryRow.state, 'READY');
		assert.ok(retryRow.candidateId);
		const retryCalls = calls.slice(beforeRetry);
		assert.ok(retryCalls[0].data.draft);
		assert.ok(retryCalls.every(({ data }) => data.draft || data.auditRepair));
		const resumedReview = await operator.load({ locals: owner, params: { id: heldRow.id }, url: heldUrl, setHeaders() {} });
		assert.ok(resumedReview.candidate.stageReview.some((panel) =>
			panel.items.some((item) => item.title === 'Structural review resumed')));
		assert.equal(resumedReview.history[0].revision, 2);

		// A new audit finding is repaired in the same worker run. Only approval
		// can make the repaired topic available to the next Dorian call.
		phase = 'dorian-auto-follow-up';
		const automaticCall = await launch(5);
		await makeCallDue(automaticCall.conversationId);
		assert.equal(await processDorianFoundationCall(async () => ({
			conversation_id: automaticCall.conversationId, agent_id: 'synthetic-agent', status: 'done',
			transcript: [{ role: 'agent', message: 'When works now?' }, { role: 'user', message: 'Only on weekends now.' }]
		})), true);
		const automaticRow = (await db.query('SELECT id, state FROM "DorianFoundationCall" WHERE "conversationId"=$1',
			[automaticCall.conversationId])).rows[0];
		assert.equal(automaticRow.state, 'READY');
		const automaticUrl = new URL('/operator/dorian-foundation/' + automaticRow.id, origin);
		const automaticReview = await operator.load({
			locals: owner, params: { id: automaticRow.id }, url: automaticUrl, setHeaders() {}
		});
		assert.ok(automaticReview.candidate.stageReview.some(panel => panel.stage === 'audit' && panel.attempt === 3));
		assert.equal(automaticReview.candidate.groups[0].topics[0].prose, 'Now prefers morning catch-ups on weekends.');
		assert.equal(automaticReview.history[0].revision, 2);
		// Simulate source withdrawal in this disposable database. Startup must
		// not turn disabled evidence into a recap or a returning-call assertion.
		await db.query(`UPDATE "FoundationSource" SET state='DISABLED' WHERE id IN
			(SELECT "sourceId" FROM "DorianFoundationCall" WHERE "ownerUserId"=$1)`, [participant.user.id]);
		const withdrawn = await launch('withdrawn');
		assert.equal(withdrawn.response.initiation.dynamicVariables.last_call_summary, '');
		assert.equal(withdrawn.response.initiation.dynamicVariables.living_understanding, '[]');
		const { prepareDorianCall } = await load('server/foundation/dorianCalls');
		await db.query('UPDATE "DorianFoundationCall" SET "createdAt"=$1 WHERE "conversationId"=$2',
			[new Date(0), withdrawn.conversationId]);
		const expired = (await db.query('SELECT id FROM "DorianFoundationCall" WHERE "conversationId"=$1', [withdrawn.conversationId])).rows[0];
		await assert.rejects(prepareDorianCall(expired.id), /unavailable/);


		// Exercise a fresh direct caller through durable LU, provisional recall and
		// the real browser activation action. Stub provider transports only.
		const { startFoundationTelephoneCall, acceptFoundationTelephonePolicy } = await load('server/foundation/dorianTelephone');
		const { resolveDorianPolicySmsPhone } = await load('server/foundation/accountChannels');
		const { currentDorianTelephonePolicy, currentRelishPolicy } = await load('server/core/relishCallPolicy');
		const { enqueueCurrentPolicySms, drainQueuedPolicySms } = await load('server/core/relishPolicySms');
		const { encryptedUserEmailFields } = await load('server/userEmail');
		const accountByEmail = async (email) => (await db.query('SELECT id FROM "User" WHERE "email_Idx"=$1',
			[encryptedUserEmailFields(email).email_Idx])).rows[0]?.id ?? null;
		const sms = [];
		const modelFetch = globalThis.fetch;
		globalThis.fetch = async (url, init) => {
			if (String(url) !== 'https://api.telnyx.com/v2/messages') return modelFetch(url, init);
			sms.push(JSON.parse(init.body));
			return Response.json({});
		};
		process.env.RELISH_DORIAN_PHONE_FIRST = 'YES';
		process.env.RELISH_EXCHANGE_REALM = 'fixture-phone';
		process.env.RELISH_FOUNDATION_DORIAN_PHONE_AGENT_ID = 'synthetic-phone-agent';
		process.env.RELISH_EXCHANGE_BROWSER_ENABLED = 'YES';
		process.env.APP_ORIGIN_DEV = 'https://dev.relish.live';
		const database = new URL(process.env.DATABASE_URL);
		process.env.RELISH_DEV_FOUNDATION_PILOT_TARGET = database.host + database.pathname;
		process.env.LOGIN_THROTTLE_SECRET = 'synthetic-phone-signup-throttle-secret';
		process.env.SESSION_COOKIE_SECRET = 'synthetic-phone-session-cookie-secret';
		process.env.SESSION_DAYS = '7';
		// Exercise the real call paths against published snapshots. The provider
		// and analysis stubs also reject any unexpected remote console request.
		process.env.RELISH_CONTROL_PLANE_ENABLED = 'YES';
		process.env.RELISH_CONTROL_PLANE_ENV = 'dev';
		process.env.RELISH_FOUNDATION_DORIAN_CONSOLE = 'YES';
		const legacyFields = Object.fromEntries(['personaInstruction', 'openingNew', 'instructionNew',
			'openingReturningUnnamed', 'instructionReturningUnnamed', 'openingReturningNamed',
			'instructionReturningNamed', 'contextBusiness', 'contextGeneral', 'contextDating'].map(key => [key, 'Legacy copy']));
		for (const [agentId, foundationScenarios] of [
			['synthetic-agent', { first: { context: 'Shared first-call purpose.' },
				returning: { greeting: 'Welcome back from the console.' } }],
			['synthetic-phone-agent', { phoneConsent: { greeting: 'Hi {{user_name}}, this is Dorian. Let us review the terms.',
				instruction: 'Give the caller time.' }, phoneReturning: { instruction: 'Keep the return call relaxed.' } }]
		]) {
			const key = 'A' + createHash('sha256').update(agentId).digest('hex').slice(0, 22);
			await db.query('INSERT INTO "DorianAgentConfigSnapshot" (id, environment, "agentKey", revision, content) VALUES ($1,$2,$3,$4,$5)',
				[randomUUID(), 'dev', key, 3, JSON.stringify({ ...legacyFields, agentId, foundationScenarios })]);
		}
		const signup = await vite.ssrLoadModule('/src/routes/auth/register/phone/+page.server.ts');
		// Keep the existing participant's unfinished web call out of the queue fixture.
		await db.query(`UPDATE "DorianFoundationCall" SET state='INCOMPLETE' WHERE "conversationId"=$1`,
			[withdrawn.conversationId]);
		const mobile = '+61491579972';
		const startTelephone = (id, callerId = mobile) => startFoundationTelephoneCall({
			agentId: 'synthetic-phone-agent', callerId, conversationId: id, development: true
		});
		assert.equal((await startTelephone('conv_unknown_phone', '')).mode, 'UNRESOLVED');
		const firstPhone = await startTelephone('conv_phone_first_stage');
		assert.equal(firstPhone.mode, 'PARTICIPANT');
		const phoneVars = firstPhone.payload.dynamic_variables;
		assert.equal(phoneVars.terms_agreed, false);
		assert.equal(phoneVars.relish_terms_status, 'REQUIRED');
		assert.equal(phoneVars.relish_terms_sms_status, 'NOT_AVAILABLE');
		assert.equal(phoneVars.call_instruction, 'Give the caller time.');
		assert.equal(firstPhone.payload.conversation_config_override.agent.first_message, 'Hi there, this is Dorian. Let us review the terms.');
		assert.doesNotMatch(phoneVars.call_instruction, /Legacy copy/);
		assert.equal(phoneVars.living_understanding, undefined);
		const phoneRow = (await db.query('SELECT * FROM "DorianFoundationCall" WHERE "conversationId"=$1',
			[phoneVars.conversation_id])).rows[0];
		const phoneOwner = phoneRow.ownerUserId;
		assert.equal(phoneRow.state, 'AWAITING_TERMS');
		assert.equal((await db.query('SELECT "passwordHash" FROM "User" WHERE id=$1', [phoneOwner])).rows[0].passwordHash, null);
		assert.equal((await db.query('SELECT status FROM "FoundationAccountChannel" WHERE id=$1',
			[phoneRow.phoneChannelId])).rows[0].status, 'PENDING');
		assert.equal(await resolveDorianPolicySmsPhone(phoneOwner, phoneRow.phoneChannelId, phoneRow.phoneChannelGeneration), mobile);
		// Exercise the existing durable worker with both an old queued notice and the new one.
		process.env.TELEPHONY_DEFAULT_COUNTRY = 'AU';
		process.env.TELNYX_API_KEY = 'synthetic-telnyx-key';
		process.env.RELISH_DORIAN_SMS_NUMBER = '+61491570000';
		const smsInput = { userId: phoneOwner, phone: mobile, accepted: false, channel: {
			phoneChannelId: phoneRow.phoneChannelId, phoneChannelGeneration: phoneRow.phoneChannelGeneration
		} };
		assert.equal(await enqueueCurrentPolicySms({ ...smsInput, policy: currentRelishPolicy() }), 'PENDING');
		assert.equal(await enqueueCurrentPolicySms({ ...smsInput, policy: currentDorianTelephonePolicy() }), 'PENDING');
		assert.equal(await drainQueuedPolicySms(), 1);
		assert.equal(sms.length, 1);
		assert.equal(sms[0].to, mobile);
		assert.equal(sms[0].text, "Hi, it's Dorian Kreed. Just a quick note - you can view my current Terms & Conditions and Privacy Statement here: https://doriankreed.com/legal/ Reply STOP to opt out of texts.");
		sms.length = 0;
		assert.deepEqual(await (await saveName(phoneVars.conversation_id, phoneVars.relish_network_session, 'Charlie')).json(),
			{ status: 'POLICY_REQUIRED' });
		const acceptedPhone = await acceptFoundationTelephonePolicy({
			token: phoneVars.relish_network_session, conversationId: phoneVars.conversation_id, agreement: true
		});
		assert.equal(acceptedPhone.status, 'ACCEPTED');
		assert.equal(acceptedPhone.startup_context.call_context, 'Shared first-call purpose.');
		assert.deepEqual(await (await saveName(phoneVars.conversation_id, phoneVars.relish_network_session, 'Charlie')).json(),
			{ status: 'SAVED', preferredName: 'Charlie' });
		const { rows: phoneAcceptances } = await db.query(
			'SELECT "policyVersion", "termsUrl", "privacyUrl" FROM "RelishCallPolicyAcceptance" WHERE "userId"=$1', [phoneOwner]);
		assert.deepEqual(phoneAcceptances, [{
			policyVersion: 'dorian-kreed-2026-11-25-v1',
			termsUrl: 'https://doriankreed.com/legal/terms/',
			privacyUrl: 'https://doriankreed.com/legal/privacy/'
		}]);
		const pendingBusy = await startTelephone('conv_phone_first_busy');
		assert.equal(pendingBusy.mode, 'PROCESSING_ONLY');
		assert.equal(pendingBusy.payload.conversation_config_override.agent.first_message,
			'Hi there, I’m just processing our last conversation. Would you be able to call me back in a few minutes?');
		assert.equal((await (await finishCall(phoneVars.conversation_id, 'synthetic-phone-agent')).json()).status, 'foundation_call_recorded');
		process.env.RELISH_FOUNDATION_DORIAN_AUTO_LU = 'YES';
		process.env.RELISH_FOUNDATION_DORIAN_EVIDENCE_REVIEW = 'YES';
		phase = 'dorian-mixed';
		const collaboratorQuote = 'I am looking for a marketing collaborator.';
		brokerTopicTimeout = true;
		assert.equal(await processDorianFoundationCall(async () => ({
			conversation_id: phoneVars.conversation_id, agent_id: 'synthetic-phone-agent', status: 'done',
			metadata: { start_time_unix_secs: Date.parse('2026-11-20T03:00:00Z') / 1000 },
			transcript: [{ role: 'agent', message: 'What are you working on?' },
				{ role: 'user', message: collaboratorQuote }, { role: 'agent', message: 'Have you decided how to compensate them?' },
				{ role: 'user', message: 'I am still considering whether to offer equity.' }]
		})), true);
		const afterTimeout = (await db.query('SELECT state, failures, "analysisIssue" FROM "DorianFoundationCall" WHERE id=$1',
			[phoneRow.id])).rows[0];
		assert.deepEqual(afterTimeout, { state: 'QUEUED', failures: 1, analysisIssue: 'MODEL_TIMEOUT' });
		// A captured transcript remains a prerequisite for recall until its analysis is processed.
		assert.equal((await startTelephone('conv_phone_during_analysis_retry')).mode, 'PROCESSING_ONLY');
		const listReviews = await vite.ssrLoadModule('/src/routes/operator/dorian-foundation/+page.server.ts');
		const reviewListEvent = { locals: owner, url: new URL('/operator/dorian-foundation', origin), setHeaders() {} };
		const listedPhoneCall = (await listReviews.load(reviewListEvent)).calls.find(call => call.id === phoneRow.id);
		assert.equal(listedPhoneCall.analysisIssue, 'MODEL_TIMEOUT');
		assert.equal(listedPhoneCall.channel, 'Telephone');
		assert.equal(listedPhoneCall.ownerUserId, phoneOwner);
		assert.match(listedPhoneCall.at, /Z$/);
		assert.equal(brokerRequests.filter(line => line.startsWith('TARGET SPEAKER:')).length, 1);
		assert.equal(brokerRequests.filter(line => line.startsWith('SEMANTIC AREA:')).length, 2);
		brokerRequests.length = 0;
		brokerEvidenceTimeout = true;
		await makeCallDue(phoneVars.conversation_id);
		assert.equal(await processDorianFoundationCall(async () => assert.fail('The retry must reuse the saved transcript.')), true);
		assert.deepEqual(brokerRequests, [
			'SEMANTIC AREA: Financing / Equity decision', 'CURRENT TOPIC UNDERSTANDINGS:', 'Evidence review'
		]);
		const afterEvidenceTimeout = (await db.query('SELECT state, failures, "analysisIssue" FROM "DorianFoundationCall" WHERE id=$1',
			[phoneRow.id])).rows[0];
		assert.deepEqual(afterEvidenceTimeout, { state: 'QUEUED', failures: 2, analysisIssue: 'MODEL_TIMEOUT' });
		brokerRequests.length = 0;
		await makeCallDue(phoneVars.conversation_id);
		assert.equal(await processDorianFoundationCall(async () => assert.fail('The retry must reuse the saved transcript.')), true);
		assert.ok(brokerRequests.length && brokerRequests.every(request => request === 'Evidence review' ||
			request.startsWith('{"topics":')));
		const firstAnalysed = (await db.query('SELECT * FROM "DorianFoundationCall" WHERE id=$1', [phoneRow.id])).rows[0];
		assert.equal(firstAnalysed.state, 'REVIEWED');
		assert.equal(firstAnalysed.lease, null);
		const telephoneReview = {
			locals: owner, params: { id: phoneRow.id }, setHeaders() {},
			url: new URL('/operator/dorian-foundation/' + phoneRow.id + '?candidate=' + firstAnalysed.candidateId, origin)
		};
		const firstReview = await operator.load(telephoneReview);
		assert.equal(firstReview.candidate, null);
		assert.equal(firstReview.history[0].revision, 1);
		assert.ok(firstReview.appliedAnalysis.some(panel => panel.reason === 'PARTIAL_REVIEW'));
		assert.equal(firstReview.analysisIssue, 'PARTIAL_REVIEW');
		assert.equal((await listReviews.load(reviewListEvent)).calls.find(call => call.id === phoneRow.id).analysisIssue, 'PARTIAL_REVIEW');
		assert.ok(firstReview.appliedAnalysis.some(panel => panel.heading === 'Evidence response validation' &&
			panel.items.some(item => item.title === 'meanings.1.basis')));
		assert.deepEqual(firstReview.history[0].topics.map(topic => topic.title), ['Marketing collaborator']);
		telephoneReview.url.searchParams.set('evidence', firstReview.history[0].topics[0].versionId);
		const withEvidence = await operator.load(telephoneReview);
		assert.equal(withEvidence.history[0].topics[0].evidence[0].quote, collaboratorQuote);
		const returningPhone = await startTelephone('conv_phone_first_return');
		assert.equal(returningPhone.payload.dynamic_variables.terms_agreed, true);
		assert.equal(returningPhone.payload.dynamic_variables.user_name, 'Charlie');
		assert.equal(returningPhone.payload.conversation_config_override.agent.first_message, 'Welcome back from the console.');
		assert.match(returningPhone.payload.dynamic_variables.call_instruction, /^Keep the return call relaxed\./);
		assert.match(returningPhone.payload.dynamic_variables.living_understanding, /looking for a marketing collaborator/);
		assert.doesNotMatch(JSON.stringify(returningPhone.payload.dynamic_variables), /equity/i);
		assert.equal(returningPhone.payload.dynamic_variables.last_call_summary, '- The caller is looking for a marketing collaborator.');
		assert.equal(summaryRequests, 1);
		assert.ok(firstAnalysed.lastCallSummaryEnc);
		assert.doesNotMatch(firstAnalysed.lastCallSummaryEnc, /marketing collaborator/);

		process.env.RELISH_EXCHANGE_TEST_PHONES = mobile;
		const signupUrl = new URL('https://dev.relish.live/auth/register/phone');
		const cookieJar = new Map();
		const cookies = {
			get: (k) => cookieJar.get(k), set: (k, v) => cookieJar.set(k, v), delete: (k) => cookieJar.delete(k)
		};
		const signupAction = (name, fields, jar = cookies) => signup.actions[name]({
			locals: { env: 'dev', appOrigin: signupUrl.origin, sessionCookie: { name: 'fixture-session', options: { path: '/' } } }, url: signupUrl, cookies: jar, getClientAddress: () => '127.0.0.1',
			request: new Request(signupUrl, { method: 'POST', headers: { origin: signupUrl.origin }, body: new URLSearchParams(fields) })
		});
		assert.deepEqual(await signupAction('send', { mobile }), { codeRequested: true });
		assert.equal(sms.length, 1);
		assert.equal(sms[0].to, mobile);
		const code = sms[0].text.match(/code: (\d{6})/)[1];
		const credentials = { email: 'phone-first@example.invalid', password: 'synthetic-phone-password' };
		assert.equal((await signupAction('activate', { ...credentials, code }, { get: () => undefined })).status, 400);
		assert.equal((await signupAction('activate', { ...credentials, code: code === '000000' ? '000001' : '000000' })).status, 400);
		assert.equal(await accountByEmail(credentials.email), null);
		assert.equal((await redirectTo(signupAction('activate', { ...credentials, code }))).pathname, '/profiles');
		assert.equal(await accountByEmail(credentials.email), phoneOwner);
		assert.equal((await db.query('SELECT status FROM "FoundationAccountChannel" WHERE id=$1',
			[phoneRow.phoneChannelId])).rows[0].status, 'VERIFIED');
		assert.equal((await db.query('SELECT "userId" FROM "Session" WHERE "userId"=$1', [phoneOwner])).rows.length, 1);
		const verifiedBusy = await startTelephone('conv_phone_verified_busy');
		assert.equal(verifiedBusy.mode, 'PROCESSING_ONLY');
		assert.equal(verifiedBusy.payload.conversation_config_override.agent.first_message,
			'Hi Charlie, I’m just processing our last conversation. Would you be able to call me back in a few minutes?');
		assert.equal(verifiedBusy.payload.dynamic_variables.relish_network_session, 'PROCESSING_NO_SESSION');
		assert.equal(verifiedBusy.payload.dynamic_variables.living_understanding, undefined);

		assert.equal((await signupAction('activate', { ...credentials, code })).status, 400);
		await db.query(`UPDATE "DorianFoundationCall" SET state='INCOMPLETE' WHERE "conversationId"=$1`, ['conv_phone_first_return']);
		const activatedParticipant = { ...participant, sessionId: 'phone-owner-browser-session', user: { id: phoneOwner } };
		assert.equal((await termsState(activatedParticipant)).accepted, false);
		assert.equal((await launch('phone-policy-only', activatedParticipant)).response.status, 400);
		const appContinuation = await launch('phone-activated', activatedParticipant, '1');
		assert.equal(appContinuation.response.initiation.dynamicVariables.terms_agreed, true);
		assert.equal(appContinuation.response.initiation.dynamicVariables.user_name, 'Charlie');
		assert.match(appContinuation.response.initiation.dynamicVariables.living_understanding, /looking for a marketing collaborator/);
		assert.doesNotMatch(JSON.stringify(appContinuation.response.initiation.dynamicVariables), /equity/i);
		assert.equal(appContinuation.response.initiation.dynamicVariables.last_call_summary, '- The caller is looking for a marketing collaborator.');
		phase = 'dorian-correction';
		delete process.env.RELISH_FOUNDATION_DORIAN_EVIDENCE_REVIEW;
		// The provider event reaches the shared queue without a browser callback.
		const appId = appContinuation.conversationId;
		await db.query('UPDATE "DorianFoundationCall" SET "nextAttemptAt"=$1 WHERE "conversationId"=$2',
			[new Date(Date.now() + 600_000), appId]);
		assert.equal((await finishCall(appId, 'synthetic-agent', 'wrong-signing-key')).status, 401);
		assert.equal((await finishCall(appId, 'different-agent')).status, 200);
		assert.equal(await processDorianFoundationCall(async () => assert.fail('Unmatched event made call due.')), false);
		const appModelFetch = globalThis.fetch;
		let transcriptFetches = 0;
		const correctionQuote = 'I no longer need a marketing collaborator. I am looking for a documentary editor.';
		globalThis.fetch = async (url, options) => {
			if (!String(url).startsWith('https://api.elevenlabs.io/')) return appModelFetch(url, options);
			assert.equal(String(url), 'https://api.elevenlabs.io/v1/convai/conversations/' + appId + '?format=json');
			transcriptFetches++;
			return Response.json({
				conversation_id: appId, agent_id: 'synthetic-agent', status: 'done',
				metadata: { start_time_unix_secs: Date.parse('2026-11-21T03:00:00Z') / 1000 },
				transcript: [{ role: 'agent', message: 'When do you like to catch up?' },
					{ role: 'user', message: 'Mornings are best for me.' },
					{ role: 'user', message: correctionQuote }]
			});
		};
		process.env.RAILWAY_ENVIRONMENT_ID = 'fixture-production-environment';
		try {
			assert.equal((await (await finishCall(appId, 'synthetic-agent')).json()).status, 'foundation_call_recorded');
			assert.equal((await finishCall(appId, 'synthetic-agent')).status, 200);
			// The webhook must finish the queue job without a call to the poller.
			let appRow;
			const deadline = Date.now() + 8_000;
			do {
				await new Promise(resolve => setTimeout(resolve, 30));
				appRow = (await db.query('SELECT state, failures, "analysisIssue" FROM "DorianFoundationCall" WHERE "conversationId"=$1',
					[appId])).rows[0];
			} while (appRow.state === 'QUEUED' && !appRow.failures && Date.now() < deadline);
			assert.equal(appRow.state, 'REVIEWED', JSON.stringify(appRow));
			assert.equal(transcriptFetches, 1);
		} finally {
			delete process.env.RAILWAY_ENVIRONMENT_ID;
			globalThis.fetch = appModelFetch;
		}
		// The app also waits behind a captured job while it is queued for analysis.
		await db.query('UPDATE "DorianFoundationCall" SET state=$1 WHERE "conversationId"=$2', ['QUEUED', appId]);
		const busyApp = (await launch('automatic app must wait', activatedParticipant)).response;
		assert.equal(busyApp.status, 409);
		assert.equal(busyApp.data.error,
			'Hi Charlie, I’m just processing our last conversation. Would you be able to try again in a few minutes?');
		await db.query('UPDATE "DorianFoundationCall" SET state=$1 WHERE "conversationId"=$2', ['REVIEWED', appId]);
		// Verify the actual initiation responses from both channels after the correction.
		const correctedPhoneId = 'conv_phone_corrected_return';
		const correctedPhone = await startTelephone(correctedPhoneId);
		const phoneContext = correctedPhone.payload.dynamic_variables;
		await db.query('UPDATE "DorianFoundationCall" SET state=$1 WHERE "conversationId"=$2',
			['INCOMPLETE', correctedPhoneId]);
		const appRecall = await launch('automatic-app-recall', activatedParticipant);
		assert.ok(appRecall.response.initiation);
		const context = appRecall.response.initiation.dynamicVariables;
		const expectedMemory = [
			{ title: 'Marketing collaborator', prose: 'The caller is now looking for a documentary editor.' },
			{ title: 'Catch-up time', prose: 'Prefers mornings for regular catch-ups.' }
		];
		for (const launchContext of [phoneContext, context]) {
			assert.deepEqual(JSON.parse(launchContext.living_understanding), expectedMemory);
			assert.ok(!Object.hasOwn(launchContext, 'memory_and_identity_context'));
			assert.equal(launchContext.last_call_summary, '- The caller is now looking for a documentary editor.');
		}
		// Current recall has moved on, while v1 and its exact source evidence remain inspectable.
		telephoneReview.url.searchParams.set('revision', '1');
		const oldRevision = await operator.load(telephoneReview);
		assert.equal(oldRevision.history[0].revision, 1);
		assert.match(oldRevision.history[0].topics[0].prose, /looking for a marketing collaborator/);
		assert.equal(oldRevision.history[0].topics[0].evidence[0].quote, collaboratorQuote);
		const appRow = (await db.query('SELECT id FROM "DorianFoundationCall" WHERE "conversationId"=$1', [appId])).rows[0];
		const correctionReview = {
			locals: owner, params: { id: appRow.id }, setHeaders() {},
			url: new URL('/operator/dorian-foundation/' + appRow.id, origin)
		};
		const corrected = await operator.load(correctionReview);
		assert.equal(corrected.history[0].revision, 2);
		const correctedTopic = corrected.history[0].topics.find(topic => topic.title === 'Marketing collaborator');
		assert.equal(correctedTopic.previousTopicRevision, 1);
		correctionReview.url.searchParams.set('evidence', correctedTopic.versionId);
		const correctedWithEvidence = await operator.load(correctionReview);
		// The corrected paragraph is current, and the earlier source remains inspectable as provenance.
		assert.deepEqual(correctedWithEvidence.history[0].topics[0].evidence.map(item => item.quote),
			[collaboratorQuote, correctionQuote]);
		const revisionsBeforeQuiet = await count('FoundationLuRevision');
		phase = 'dorian-quiet';
		await makeCallDue(appRecall.conversationId);
		assert.equal(await processDorianFoundationCall(async () => ({
			conversation_id: appRecall.conversationId, agent_id: 'synthetic-agent', status: 'done',
			transcript: [{ role: 'agent', message: 'Hello.' }, { role: 'user', message: 'Hello.' }]
		})), true);
		const quietRow = (await db.query('SELECT id, state, "lastCallSummaryEnc" FROM "DorianFoundationCall" WHERE "conversationId"=$1',
			[appRecall.conversationId])).rows[0];
		assert.equal(quietRow.state, 'NO_CHANGE');
		assert.equal(quietRow.lastCallSummaryEnc, null);
		const afterSummaryTimeout = await startTelephone('conv_after_summary_timeout');
		assert.equal(afterSummaryTimeout.payload.dynamic_variables.last_call_summary, '');
		await db.query('UPDATE "DorianFoundationCall" SET state=$1 WHERE "conversationId"=$2',
			['INCOMPLETE', 'conv_after_summary_timeout']);
		const listedAppCall = (await listReviews.load(reviewListEvent)).calls.find(call => call.id === quietRow.id);
		assert.equal(listedAppCall.channel, 'In-app');
		assert.equal(listedAppCall.ownerUserId, phoneOwner);
		assert.equal(await count('FoundationLuRevision'), revisionsBeforeQuiet);

		// Dev outbound is an owner-only self-call, with the same recall and ingestion as inbound.
		process.env.ELEVENLABS_OUTBOUND_PHONE_NUMBER_ID = 'synthetic-outbound-number-id';
		const outboundUrl = new URL('/operator/dorian-foundation', process.env.APP_ORIGIN_DEV);
		const outboundLocals = { ...activatedParticipant, env: 'dev', user: { id: phoneOwner, role: 'owner' } };
		let dialRequests = 0;
		let requestBody;
		const outboundConversation = 'conv_dev_outbound_test';
		function outboundAction(locals = outboundLocals, fetcher = async (destination, init) => {
			dialRequests++;
			assert.equal(destination, 'https://api.elevenlabs.io/v1/convai/sip-trunk/outbound-call');
			requestBody = JSON.parse(init.body);
			return Response.json({ success: true, conversation_id: outboundConversation });
		}, requestOrigin = outboundUrl.origin) {
			return listReviews.actions.testOutbound({
				locals, url: outboundUrl, fetch: fetcher,
				request: new Request(outboundUrl, {
					method: 'POST', headers: { origin: requestOrigin },
					body: new URLSearchParams({ to_number: '+61491570000', ownerUserId: 'other' })
				})
			});
		}
		assert.equal((await outboundAction({ ...outboundLocals, env: 'prod' })).status, 404);
		assert.equal((await outboundAction({ ...outboundLocals, user: { id: phoneOwner, role: 'member' } })).status, 404);
		await assert.rejects(outboundAction(outboundLocals, undefined, 'https://wrong.example'), status(403));
		assert.equal(dialRequests, 0);
		assert.match((await outboundAction()).outboundMessage, /Call requested/);
		assert.equal(dialRequests, 1);
		assert.equal(requestBody.to_number, mobile);
		assert.equal(requestBody.agent_id, 'synthetic-phone-agent');
		assert.equal(requestBody.agent_phone_number_id, 'synthetic-outbound-number-id');
		assert.equal(requestBody.async, true);
		assert.deepEqual(JSON.parse(requestBody.conversation_initiation_client_data.dynamic_variables.living_understanding), expectedMemory);
		assert.doesNotMatch(requestBody.conversation_initiation_client_data.conversation_config_override.agent.first_message, /Charlie|documentary/);
		assert.equal((await outboundAction()).status, 409);
		assert.equal(dialRequests, 1);
		const outboundRow = (await db.query('SELECT * FROM "DorianFoundationCall" WHERE "conversationId"=$1', [outboundConversation])).rows[0];
		assert.equal(outboundRow.ownerUserId, phoneOwner);
		assert.equal(outboundRow.outboundReference, requestBody.conversation_initiation_client_data.dynamic_variables.conversation_id);
		assert.equal((await startTelephone(outboundConversation)).mode, 'UNRESOLVED');
		assert.equal((await (await finishCall(outboundConversation, 'synthetic-phone-agent')).json()).status, 'foundation_call_recorded');
		await makeCallDue(outboundConversation);
		assert.equal(await processDorianFoundationCall(async conversationId => {
			assert.equal(conversationId, outboundConversation);
			return {
				conversation_id: outboundConversation, agent_id: 'synthetic-phone-agent', status: 'done',
				transcript: [{ role: 'agent', message: 'Hello.' }, { role: 'user', message: 'Hello.' }]
			};
		}), true);
		const finishedOutbound = (await db.query('SELECT state, "sourceId" FROM "DorianFoundationCall" WHERE id=$1', [outboundRow.id])).rows[0];
		assert.equal(finishedOutbound.state, 'NO_CHANGE');
		assert.ok(finishedOutbound.sourceId);
		assert.equal((await listReviews.load(reviewListEvent)).calls.find(call => call.id === outboundRow.id).channel, 'Outbound telephone');

		// An ambiguous network result is never dialled again by the worker.
		const uncertain = await outboundAction(outboundLocals, async () => { throw new Error('Synthetic network timeout'); });
		assert.equal(uncertain.status, 502);
		assert.equal((await outboundAction()).status, 409);
		const pendingOutbound = (await db.query('SELECT "conversationId" FROM "DorianFoundationCall" WHERE "ownerUserId"=$1 AND state=$2 AND "outboundReference"="conversationId"', [phoneOwner, 'QUEUED'])).rows[0];
		await makeCallDue(pendingOutbound.conversationId);
		assert.equal(await processDorianFoundationCall(async () => assert.fail('A local outbound reference must never be fetched.')), true);
		assert.equal((await db.query('SELECT state FROM "DorianFoundationCall" WHERE "conversationId"=$1', [pendingOutbound.conversationId])).rows[0].state, 'INCOMPLETE');
		const missedId = 'conv_dev_outbound_no_answer';
		const missed = await outboundAction(outboundLocals, async () => Response.json({ success: true, conversation_id: missedId }));
		assert.match(missed.outboundMessage, /Call requested/);
		assert.equal((await (await finishCall(missedId, 'synthetic-phone-agent', undefined, 'call_initiation_failure')).json()).status,
			'foundation_call_incomplete');
		assert.deepEqual((await db.query('SELECT state, "sourceId" FROM "DorianFoundationCall" WHERE "conversationId"=$1', [missedId])).rows[0],
			{ state: 'INCOMPLETE', sourceId: null });

		phase = 'dorian-quiet';
		await checkDorianCallbacks({
			db, vite, startTelephone, finishCall, makeCallDue, processCall: processDorianFoundationCall, mobile, expectedMemory
		});

    // A pasted transcript uses the same worker and saves to the signed-in Dev owner's LU.
    process.env.RELISH_FOUNDATION_DORIAN_EVIDENCE_REVIEW = 'YES';
    phase = 'dorian-import';
    const importRoute = await vite.ssrLoadModule('/src/routes/operator/dorian-foundation/+page.server.ts');
    const importUrl = new URL('/operator/dorian-foundation', process.env.APP_ORIGIN_DEV);
    const devOwner = { ...owner, env:'dev' };
    const submitImport = (fields = {}) => ({
      locals:devOwner,url:importUrl,setHeaders() {},
      request:new Request(importUrl,{method:'POST',headers:{origin:importUrl.origin},body:new URLSearchParams({
        importId:'82145678-1234-4234-8234-123456789abc',summary:'Imported test conversation',
        utcTime:'2026-11-10T03:00',transcript:'User: What are you working on?\nAlex: I am looking for a marketing collaborator.',
        ...fields
      })})
    });
    await assert.rejects(importRoute.actions.importTranscript({...submitImport(),locals:owner}),status(404));
    await assert.rejects(importRoute.actions.importTranscript({...submitImport(),locals:{...participant,env:'dev'}}),status(404));
    // The preview suggests the familiar label and leaves the custom label for the operator.
    // Native form posts share one setHeaders function between the action and the page load.
    const responseHeaders = new Headers();
    const requestEvent = {
      ...submitImport(),
      setHeaders(headers) {
        for (const [name, value] of Object.entries(headers)) {
          assert.equal(responseHeaders.has(name), false, 'Response header already set: ' + name);
          responseHeaders.set(name, value);
        }
      }
    };
    const preview = await importRoute.actions.preview(requestEvent);
    await importRoute.load(requestEvent);
    assert.equal(responseHeaders.get('cache-control'), 'private, no-store');
    assert.deepEqual(preview.speakers.map(({ label, role, count }) => [label, role, count]),
      [['User','OWNER',1],['Alex','',1]]);
    const mapping = { speakerPreview:'yes', speaker_0:'AGENT', speaker_1:'OWNER' };
    assert.equal((await importRoute.actions.importTranscript(submitImport({ ...mapping, speaker_1:'' }))).status,400);
    const imported = await redirectTo(importRoute.actions.importTranscript(submitImport(mapping)));
    assert.equal((await redirectTo(importRoute.actions.importTranscript(submitImport(mapping)))).pathname,imported.pathname);
    const importJobId = imported.pathname.split('/').at(-1);
    const importJob = (await db.query('SELECT * FROM "DorianFoundationCall" WHERE id=$1',[importJobId])).rows[0];
    assert.equal(importJob.ownerUserId,owner.user.id);
    assert.ok(importJob.sourceId);
    await makeCallDue(importJob.conversationId);
    // Expire only the optional recheck. The real worker must still save the audited original.
    phase = 'dorian-import-optional-timeout';
    brokerRepairDeadline = new AbortController();
    try {
      AbortSignal.timeout = (ms) => ms === 210_000 ? brokerRepairDeadline.signal : nativeTimeout(ms);
      assert.equal(await processDorianFoundationCall(async()=>assert.fail('An import must not fetch a provider transcript.')),true);
    } finally {
      AbortSignal.timeout = nativeTimeout;
      brokerRepairDeadline = undefined;
      phase = 'dorian-import';
    }
    assert.equal(brokerRepairTimedOut, true);
    assert.deepEqual((await db.query('SELECT state, failures FROM "DorianFoundationCall" WHERE id=$1', [importJobId])).rows[0],
      { state: 'REVIEWED', failures: 0 });
    const importedReview = await operator.load({locals:devOwner,url:new URL(imported.pathname,importUrl),params:{id:importJobId},setHeaders() {}});
    assert.deepEqual(importedReview.conversation.turns.map(turn => turn.role), ['AGENT','OWNER']);
    // Reopen the encrypted report through the operator route after automatic save.
    const structure = importedReview.appliedAnalysis.find(panel => panel.heading === 'Structural contamination audit');
    assert.ok(structure.items.some(item => item.text.includes('Flags: NONE')));
    assert.ok(importedReview.appliedAnalysis.some(panel => panel.heading === 'Final proposed Living Understanding v1'));
    assert.equal(importedReview.history[0].topics[0].title,'Marketing collaborator');
    assert.equal(importedReview.history[0].topics[0].prose, 'The caller is looking for a marketing collaborator.');
    assert.ok(importedReview.appliedAnalysis.some(panel => panel.heading === 'Evidence classification repaired' &&
      panel.items.some(item => item.title === 'meanings.0.kind')));
    assert.ok(importedReview.appliedAnalysis.some(panel => panel.heading === 'Evidence repair unavailable' &&
      panel.items.some(item => item.text === 'MODEL_TIMEOUT')));

    // Reset the signed-in owner's Dorian LU, then create a fresh v1 from a new import.
    const resetRoute = await vite.ssrLoadModule('/src/routes/operator/living-understanding/+page.server.ts');
    const resetUrl = new URL('/operator/living-understanding', importUrl);
    const resetPage = { locals: devOwner, url: resetUrl, setHeaders() {} };
    const beforeReset = await resetRoute.load(resetPage);
    assert.equal(beforeReset.current.revision, 1);
    const resetEvent = (fields, locals = devOwner) => ({
      ...resetPage, locals,
      request: new Request(resetUrl, { method: 'POST', headers: { origin: resetUrl.origin },
        body: new URLSearchParams(fields) })
    });
    const confirmation = { confirm: 'yes', revision: beforeReset.current.revisionId };
    assert.equal((await resetRoute.actions.reset(resetEvent({ ...confirmation, confirm: '' }))).status, 400);
    assert.equal((await resetRoute.actions.reset(resetEvent({ ...confirmation, revision: randomUUID() }))).status, 409);
    await assert.rejects(resetRoute.actions.reset(resetEvent(confirmation, { ...participant, env: 'dev' })), status(404));
    await assert.rejects(resetRoute.actions.reset(resetEvent(confirmation, owner)), status(404));
    const otherRevisions = await count('FoundationLuRevision');
    // Earlier cases intentionally leave some call sessions unfinished.
    await db.query('UPDATE "DorianFoundationCall" SET state = $1 WHERE "ownerUserId" = $2 AND state IN ($3, $4)',
      ['INCOMPLETE', devOwner.user.id, 'QUEUED', 'AWAITING_TERMS']);
    const queuedReplay = await redirectTo(importRoute.actions.importTranscript(submitImport({ ...mapping, importId: randomUUID() })));
    assert.equal((await resetRoute.actions.reset(resetEvent(confirmation))).status, 409);
    // Make this fixture's deliberately blocked replay a terminal job before testing reset.
    await db.query('UPDATE "DorianFoundationCall" SET state = $1 WHERE id = $2',
      ['FAILED', queuedReplay.pathname.split('/').at(-1)]);
    await redirectTo(resetRoute.actions.reset(resetEvent(confirmation)));
    assert.equal((await resetRoute.load(resetPage)).current, null);
    assert.equal(await count('FoundationLuRevision'), otherRevisions - 1);
    const oldReview = await operator.load({locals:devOwner,url:new URL(imported.pathname,importUrl),params:{id:importJobId},setHeaders() {}});
    assert.deepEqual(oldReview.conversation.turns, importedReview.conversation.turns);
    assert.deepEqual(oldReview.history, []);
    assert.equal(oldReview.canReplay, true);
    const rerunUrl = new URL(imported.pathname, importUrl);
    const rerun = () => operator.actions.retry({
      locals: devOwner, url: rerunUrl, params: { id: importJobId },
      request: new Request(rerunUrl, { method: 'POST', headers: { origin: rerunUrl.origin } })
    });
    const sourceCount = await count('FoundationSource');
    await redirectTo(rerun());
    assert.equal((await rerun()).status, 409);
    await makeCallDue(importJob.conversationId);
    // The default pilot path saves supported material without an independent model review.
    delete process.env.RELISH_FOUNDATION_DORIAN_EVIDENCE_REVIEW;
    phase = 'dorian-import-linked';
    await processDorianFoundationCall(async()=>assert.fail('A replay must reuse the stored transcript.'));
    assert.equal(await count('FoundationSource'), sourceCount);
    const afterReplay = await resetRoute.load(resetPage);
    assert.equal(afterReplay.current.revision, 1);
    assert.notEqual(afterReplay.current.revisionId, beforeReset.current.revisionId);
    const partial = await operator.load({locals:devOwner,url:rerunUrl,params:{id:importJobId},setHeaders() {}});
    assert.equal(partial.analysisIssue, 'PARTIAL_REVIEW');
    assert.deepEqual(partial.history[0].topics.map(topic => topic.title), ['Marketing collaborator']);
    assert.ok(partial.appliedAnalysis.some(panel => panel.heading === 'Topic placement warnings' &&
      panel.items.some(item => item.text.includes('Primary-home purpose backstop'))));
    assert.ok(partial.appliedAnalysis.some(panel => panel.heading === 'Topics held for structural review' &&
      panel.items.some(item => item.title === 'Hobbies / Clock restoration')));
    assert.ok(partial.appliedAnalysis.some(panel => panel.items.some(item =>
      item.text === 'Validated Broker paragraphs and their topic-level transcript references.')));
    rerunUrl.searchParams.set('evidence', partial.history[0].topics[0].versionId);
    const linked = await operator.load({locals:devOwner,url:rerunUrl,params:{id:importJobId},setHeaders() {}});
    assert.deepEqual(linked.history[0].topics[0].evidence.map(item => item.quote), [collaboratorQuote]);


	} finally {
		await browser?.close();
		globalThis.fetch = previousFetch;
		for (const key of env) {
			if (previousEnv[key] === undefined) delete process.env[key];
			else process.env[key] = previousEnv[key];
		}
	}
}
