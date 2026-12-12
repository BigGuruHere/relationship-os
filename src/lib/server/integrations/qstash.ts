import { createHash, timingSafeEqual } from 'node:crypto';
import { jwtVerify } from 'jose';
import { resolveOrigin } from '$lib/env';

export const dorianCallbackPath = '/api/webhooks/qstash/dorian-callback';
export type CallbackDelivery = { id: string; action: 'dial' | 'warm' };

export function callbackSchedulerConfig() {
	const token = process.env.QSTASH_TOKEN?.trim();
	const currentKey = process.env.QSTASH_CURRENT_SIGNING_KEY?.trim();
	const nextKey = process.env.QSTASH_NEXT_SIGNING_KEY?.trim();
	const destination = new URL(dorianCallbackPath, resolveOrigin('dev'));
	if (!token || !currentKey || !nextKey || destination.protocol !== 'https:') return null;
	return { token, currentKey, nextKey, destination: destination.href };
}

type SchedulerConfig = NonNullable<ReturnType<typeof callbackSchedulerConfig>>;

export async function publishCallback(
	config: SchedulerConfig, delivery: CallbackDelivery, sendAt: Date, fetcher: typeof fetch
) {
	// Log only fixed reason codes and HTTP status. The request and provider
	// response body can contain credentials or private operational data.
	const timeout = AbortSignal.timeout(5000);
	const response = await fetcher('https://qstash.upstash.io/v2/publish/' + config.destination, {
		method: 'POST',
		headers: {
			Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json',
			'Upstash-Not-Before': String(Math.ceil(sendAt.getTime() / 1000)),
			'Upstash-Deduplication-Id': delivery.id + '-' + delivery.action,
			// 0, 20, 40, 60 seconds gives an in-flight call time to finish,
			// without continuing to retry well past the booked time.
			'Upstash-Retries': delivery.action === 'dial' ? '3' : '0',
			'Upstash-Retry-Delay': '20000'
		},
		body: JSON.stringify(delivery),
		signal: timeout
	}).catch(() => null);
	if (!response) {
		console.warn('[Dorian callback] QStash publish failed', {
			action: delivery.action, reason: timeout.aborted ? 'PUBLISH_TIMEOUT' : 'PUBLISH_NETWORK_ERROR'
		});
		return false;
	}
	if (!response.ok) {
		console.warn('[Dorian callback] QStash publish failed', {
			action: delivery.action, reason: 'PUBLISH_HTTP_ERROR', httpStatus: response.status
		});
		return false;
	}
	const result = await response.json().catch(() => null);
	if (typeof result?.messageId === 'string' && result.messageId.length > 0) return true;
	console.warn('[Dorian callback] QStash publish failed', {
		action: delivery.action, reason: 'PUBLISH_ACK_MISSING', httpStatus: response.status
	});
	return false;
}

export async function verifyCallbackDelivery(config: SchedulerConfig, signature: string, body: string) {
	for (const key of [config.currentKey, config.nextKey]) {
		try {
			const { payload } = await jwtVerify(signature, new TextEncoder().encode(key), {
				algorithms: ['HS256'], issuer: 'Upstash', subject: config.destination, requiredClaims: ['exp', 'nbf', 'body']
			});
			if (typeof payload.body !== 'string' || !/^[A-Za-z0-9_-]{43}=?$/.test(payload.body)) return false;
			const actual = createHash('sha256').update(body).digest();
			return timingSafeEqual(actual, Buffer.from(payload.body, 'base64url'));
		} catch { /* A message in flight can be signed with either key during rotation. */ }
	}
	return false;
}
