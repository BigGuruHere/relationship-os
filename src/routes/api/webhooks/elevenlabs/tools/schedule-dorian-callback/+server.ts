import { json } from '@sveltejs/kit';
import { foundationDorianOriginAllowed } from '$lib/server/foundation/dorianCallConfig';
import { callbackRequest, callbackRequestDiagnostics } from '$lib/server/foundation/dorianCallbackTime';
import { bookDorianCallback, dorianCallbacksAvailable } from '$lib/server/foundation/dorianCallbacks';
import { FoundationDenied } from '$lib/server/foundation/internal';
import { verifyInitiationAuthorization } from '$lib/server/integrations/elevenlabs/initiation';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ locals, url, request, fetch }) => {
	if (locals.env !== 'dev' || !foundationDorianOriginAllowed(locals.env, url) || !dorianCallbacksAvailable())
		return json({ status: 'UNAVAILABLE' }, { status: 404 });
	const secret = process.env.ELEVENLABS_TOOL_SECRET?.trim();
	const authorization = request.headers.get('authorization')?.trim() ?? '';
	if (!secret || !verifyInitiationAuthorization(authorization, secret)) {
		// Keep diagnostics in Dev logs. Never include header values, credentials or call data.
		const reason = !secret ? 'TOOL_SECRET_MISSING'
			: !authorization ? 'AUTH_HEADER_MISSING'
			: !/^Bearer [^\s,]+$/.test(authorization) ? 'BAD_BEARER_FORMAT'
			: 'TOOL_SECRET_MISMATCH';
		console.warn('[Dorian callback] Tool authorization rejected', { reason });
		return json({ status: 'UNAUTHORISED' }, { status: 401 });
	}
	const body: unknown = await request.json().catch(() => null);
	const parsed = callbackRequest.safeParse(body);
	if (!parsed.success) {
		console.warn('[Dorian callback] Tool body rejected', { issues: callbackRequestDiagnostics(body) });
		return json({ status: 'INVALID_REQUEST' }, { status: 400 });
	}
	try {
		return json(await bookDorianCallback(parsed.data, fetch));
	} catch (cause) {
		if (cause instanceof FoundationDenied) return json({ status: 'UNAUTHORISED' }, { status: 403 });
		console.warn('[Dorian callback] Booking failed.');
		return json({ status: 'UNAVAILABLE' }, { status: 503 });
	}
};
