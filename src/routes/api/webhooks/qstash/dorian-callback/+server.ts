import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { deliverDorianCallback } from '$lib/server/foundation/dorianCallbacks';
import { callbackSchedulerConfig, verifyCallbackDelivery } from '$lib/server/integrations/qstash';
import type { RequestHandler } from './$types';

const payload = z.strictObject({ id: z.uuid(), action: z.enum(['dial', 'warm']) });

export const POST: RequestHandler = async ({ locals, url, request, fetch }) => {
	const config = callbackSchedulerConfig();
	if (locals.env !== 'dev' || !config || url.href !== config.destination)
		return json({ status: 'UNAVAILABLE' }, { status: 404 });
	const body = await request.text();
	const signature = request.headers.get('upstash-signature');
	if (body.length > 256 || !signature || !await verifyCallbackDelivery(config, signature, body))
		return json({ status: 'UNAUTHORISED' }, { status: 401 });
	let parsed: unknown;
	try { parsed = JSON.parse(body); } catch { return json({ status: 'INVALID_REQUEST' }, { status: 400 }); }
	const input = payload.safeParse(parsed);
	if (!input.success) return json({ status: 'INVALID_REQUEST' }, { status: 400 });
	try {
		const status = await deliverDorianCallback(input.data, fetch);
		return json({ status }, { status: status === 'RETRY' ? 503 : 200 });
	} catch {
		console.warn('[Dorian callback] Scheduled delivery failed.');
		return json({ status: 'RETRY' }, { status: 503 });
	}
};
