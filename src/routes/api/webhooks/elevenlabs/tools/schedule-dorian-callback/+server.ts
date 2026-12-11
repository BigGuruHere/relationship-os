import { json } from '@sveltejs/kit';
import { foundationDorianOriginAllowed } from '$lib/server/foundation/dorianCallConfig';
import { callbackRequest } from '$lib/server/foundation/dorianCallbackTime';
import { bookDorianCallback, dorianCallbacksAvailable } from '$lib/server/foundation/dorianCallbacks';
import { FoundationDenied } from '$lib/server/foundation/internal';
import { verifyInitiationAuthorization } from '$lib/server/integrations/elevenlabs/initiation';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ locals, url, request, fetch }) => {
	if (locals.env !== 'dev' || !foundationDorianOriginAllowed(locals.env, url) || !dorianCallbacksAvailable())
		return json({ status: 'UNAVAILABLE' }, { status: 404 });
	const secret = process.env.ELEVENLABS_TOOL_SECRET?.trim();
	if (!secret || !verifyInitiationAuthorization(request.headers.get('authorization'), secret))
		return json({ status: 'UNAUTHORISED' }, { status: 401 });
	const parsed = callbackRequest.safeParse(await request.json().catch(() => null));
	if (!parsed.success) return json({ status: 'INVALID_REQUEST' }, { status: 400 });
	try {
		return json(await bookDorianCallback(parsed.data, fetch));
	} catch (cause) {
		if (cause instanceof FoundationDenied) return json({ status: 'UNAUTHORISED' }, { status: 403 });
		console.warn('[Dorian callback] Booking failed.');
		return json({ status: 'UNAVAILABLE' }, { status: 503 });
	}
};
