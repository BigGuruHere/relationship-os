// Signed provider requests and database-backed booking replay, with neither provider contacted.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mock } from 'node:test';
import { SignJWT } from 'jose';

export async function checkDorianCallbacks({ db, vite, startTelephone, finishCall, makeCallDue, processCall, mobile, expectedMemory }) {
	const origin = process.env.APP_ORIGIN_DEV;
	const tool = await vite.ssrLoadModule('/src/routes/api/webhooks/elevenlabs/tools/schedule-dorian-callback/+server.ts');
	const delivery = await vite.ssrLoadModule('/src/routes/api/webhooks/qstash/dorian-callback/+server.ts');
	const toolUrl = new URL('/api/webhooks/elevenlabs/tools/schedule-dorian-callback', origin);
	const deliveryUrl = new URL('/api/webhooks/qstash/dorian-callback', origin);
	const currentKey = process.env.QSTASH_CURRENT_SIGNING_KEY = 'synthetic-current-signing-key';
	const nextKey = process.env.QSTASH_NEXT_SIGNING_KEY = 'synthetic-next-signing-key';
	process.env.QSTASH_TOKEN = 'synthetic-qstash-token';
	const { callbackRequest, callbackTime } = await vite.ssrLoadModule('/src/lib/server/foundation/dorianCallbackTime.ts');
	const valid = { conversation_id: 'conv_clock_fixture', relish_network_session: '0'.repeat(64), confirmed: true };
	const now = Date.parse('2026-12-11T00:00:00Z');
	const melbourne = (scheduled_at) => callbackRequest.parse({ ...valid, scheduled_at, time_zone: 'Australia/Melbourne' });
	assert.equal(callbackTime(melbourne('2026-12-12T15:10:00+11:00'), now).scheduledAt.toISOString(), '2026-12-12T04:10:00.000Z');
	assert.equal(callbackTime(melbourne('2026-12-12T15:10:00+10:00'), now), null);
	assert.equal(callbackTime(melbourne('2027-10-03T02:30:00+10:00'), now), null);
	const calls = [];
	const publications = [];
	const providerConversationId = 'conv_scheduled_callback_fixture';
	const fakePublish = async (url, init) => {
		assert.equal(url, 'https://qstash.upstash.io/v2/publish/' + deliveryUrl.href);
		assert.equal(init.headers.Authorization, 'Bearer synthetic-qstash-token');
		const payload = JSON.parse(init.body);
		assert.deepEqual(Object.keys(payload).sort(), ['action', 'id']);
		assert.equal(init.headers['Upstash-Deduplication-Id'], payload.id + '-' + payload.action);
		publications.push({ payload, notBefore: Number(init.headers['Upstash-Not-Before']) });
		return Response.json({ messageId: 'fixture-' + payload.action });
	};
	const fakeDial = async (url, init) => {
		assert.equal(url, 'https://api.elevenlabs.io/v1/convai/sip-trunk/outbound-call');
		calls.push(JSON.parse(init.body));
		return Response.json({ success: true, conversation_id: providerConversationId });
	};
	const toolRequest = (variables, overrides = {}, fetcher = fakePublish, env = 'dev', authorization = 'Bearer ' + process.env.ELEVENLABS_TOOL_SECRET) =>
		tool.POST({ locals: { env }, url: toolUrl, fetch: fetcher, request: new Request(toolUrl, {
			method: 'POST',
			headers: { 'content-type': 'application/json', ...(authorization === null ? {} : { authorization }) },
			body: JSON.stringify({
				conversation_id: variables.conversation_id, relish_network_session: variables.relish_network_session,
				confirmed: true, delay_seconds: 300, ...overrides
			})
		}) });
	async function signed(deliveryBody, key = currentKey, subject = deliveryUrl.href) {
		const body = JSON.stringify(deliveryBody);
		return new SignJWT({ body: createHash('sha256').update(body).digest('base64url') })
			.setProtectedHeader({ alg: 'HS256' }).setIssuer('Upstash').setSubject(subject)
			.setNotBefore('0s').setExpirationTime('5m').sign(new TextEncoder().encode(key));
	}
	async function deliver(body, signature, fetcher = fakeDial) {
		return delivery.POST({ locals: { env: 'dev' }, url: deliveryUrl, fetch: fetcher,
			request: new Request(deliveryUrl, {
				method: 'POST', headers: { 'Upstash-Signature': signature ?? await signed(body) }, body: JSON.stringify(body)
			}) });
	}
	const bookingSource = 'conv_schedule_request_fixture';
	const source = (await startTelephone(bookingSource)).payload.dynamic_variables;
	assert.equal(source.relish_terms_status, 'ACCEPTED');
	assert.equal((await toolRequest(source, {}, fakePublish, 'prod')).status, 404);
	const warn = mock.method(console, 'warn', () => {});
	const toolSecret = process.env.ELEVENLABS_TOOL_SECRET;
	try {
		for (const [authorization, reason] of [
			[null, 'AUTH_HEADER_MISSING'],
			['invalid-secret', 'BAD_BEARER_FORMAT'],
			['Bearer invalid-secret', 'TOOL_SECRET_MISMATCH']
		]) {
			const response = await toolRequest(source, {}, fakePublish, 'dev', authorization);
			assert.equal(response.status, 401);
			assert.deepEqual(await response.json(), { status: 'UNAUTHORISED' });
			assert.deepEqual(warn.mock.calls.at(-1).arguments, ['[Dorian callback] Tool authorization rejected', { reason }]);
		}
		delete process.env.ELEVENLABS_TOOL_SECRET;
		assert.equal((await toolRequest(source)).status, 401);
		assert.deepEqual(warn.mock.calls.at(-1).arguments, [
			'[Dorian callback] Tool authorization rejected', { reason: 'TOOL_SECRET_MISSING' }
		]);
	} finally {
		process.env.ELEVENLABS_TOOL_SECRET = toolSecret;
		warn.mock.restore();
	}
	assert.equal((await toolRequest(source, { relish_network_session: '0'.repeat(64) })).status, 403);
	assert.equal((await toolRequest(source, { agent_id: 'synthetic-other-agent' })).status, 403);
	const bodyWarn = mock.method(console, 'warn', () => {});
	try {
		for (const [overrides, issues] of [
			[{ confirmed: 'true' }, [{ field: 'confirmed', code: 'invalid_value' }]],
			[{ agent_id: 42 }, [{ field: 'agent_id', code: 'invalid_type' }]],
			[{ delay_seconds: '300' }, [{ field: 'delay_seconds', code: 'invalid_type' }]],
			[{ delay_seconds: undefined, scheduled_at: '2026-12-12T15:10:00+11:00' }, [{ field: 'time_zone', code: 'invalid_type' }]],
			[{ unknown_private_key: 'synthetic-private-value' }, [{ field: 'body', code: 'unrecognized_keys' }]]
		]) {
			const response = await toolRequest(source, overrides);
			assert.equal(response.status, 400);
			assert.deepEqual(await response.json(), { status: 'INVALID_REQUEST' });
			assert.deepEqual(bodyWarn.mock.calls.at(-1).arguments, ['[Dorian callback] Tool body rejected', { issues }]);
		}
	} finally {
		bodyWarn.mock.restore();
	}
	assert.equal(publications.length, 0);

	const publishWarn = mock.method(console, 'warn', () => {});
	try {
		const response = await toolRequest(source, { agent_id: 'synthetic-phone-agent' }, async (_url, init) =>
			JSON.parse(init.body).action === 'dial'
				? Response.json({ error: 'synthetic-private-provider-error' }, { status: 401 })
				: Response.json({ messageId: 'fixture-warm' })
		);
		assert.deepEqual(await response.json(), { status: 'BOOKING_UNCONFIRMED' });
		assert.deepEqual(publishWarn.mock.calls.map(call => call.arguments), [
			['[Dorian callback] QStash publish failed', { action: 'dial', reason: 'PUBLISH_HTTP_ERROR', httpStatus: 401 }]
		]);
	} finally {
		publishWarn.mock.restore();
	}

	// Forwarded tool payloads include the starting agent ID alongside the call credentials.
	const result = await (await toolRequest(source, { agent_id: 'synthetic-phone-agent' })).json();
	assert.equal(result.status, 'BOOKED');
	assert.deepEqual(await (await toolRequest(source)).json(), result);
	assert.equal((await (await toolRequest(source, { delay_seconds: 600 })).json()).status, 'ALREADY_BOOKED');
	assert.equal(publications.length, 2);
	const dial = publications.find(x => x.payload.action === 'dial');
	const warm = publications.find(x => x.payload.action === 'warm');
	assert.equal(dial.notBefore, Math.ceil(Date.parse(result.scheduled_at) / 1000));
	assert.equal(dial.notBefore - warm.notBefore, 30);

	assert.equal((await deliver(dial.payload, await signed(dial.payload, 'invalid-key'))).status, 401);
	assert.equal((await deliver(dial.payload, await signed(dial.payload, currentKey, toolUrl.href))).status, 401);
	assert.equal((await deliver(dial.payload, await signed(warm.payload))).status, 401);
	assert.equal((await deliver(warm.payload, await signed(warm.payload, nextKey))).status, 200);
	assert.equal((await deliver(dial.payload)).status, 503);
	assert.equal(calls.length, 0);

	// Move the booking to its due time using the disposable database clock fixture.
	await db.query('UPDATE "DorianScheduledCallback" SET "scheduledAt"=$1 WHERE id=$2', [new Date(Date.now() - 250), dial.payload.id]);
	assert.equal((await deliver(dial.payload)).status, 503);
	assert.equal(calls.length, 0);
	assert.equal((await (await finishCall(bookingSource, 'synthetic-phone-agent')).json()).status, 'foundation_call_recorded');
	await makeCallDue(bookingSource);
	assert.equal(await processCall(async () => ({
		conversation_id: bookingSource, agent_id: 'synthetic-phone-agent', status: 'done',
		transcript: [{ role: 'agent', message: 'Hello.' }, { role: 'user', message: 'Hello.' }]
	})), true);
	const results = await Promise.all([deliver(dial.payload), deliver(dial.payload)]);
	assert.ok(results.every(res => res.status === 200));
	assert.equal(calls.length, 1);
	assert.equal(calls[0].to_number, mobile);
	assert.deepEqual(JSON.parse(calls[0].conversation_initiation_client_data.dynamic_variables.living_understanding), expectedMemory);
	const state = async id => (await db.query('SELECT state FROM "DorianScheduledCallback" WHERE id=$1', [id])).rows[0].state;
	assert.equal(await state(dial.payload.id), 'DISPATCHED');
	assert.equal((await (await finishCall(providerConversationId, 'synthetic-phone-agent', undefined, 'call_initiation_failure')).json()).status,
		'foundation_call_incomplete');

	const lateSource = (await startTelephone('conv_second_schedule_fixture')).payload.dynamic_variables;
	assert.equal((await (await toolRequest(lateSource)).json()).status, 'BOOKED');
	const late = publications.filter(x => x.payload.action === 'dial').at(-1).payload;
	await db.query('UPDATE "DorianScheduledCallback" SET "scheduledAt"=$1 WHERE id=$2', [new Date(Date.now() - 61_000), late.id]);
	assert.equal((await deliver(late)).status, 200);
	assert.equal(await state(late.id), 'MISSED');
	assert.equal(calls.length, 1);
}
