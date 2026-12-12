import { z } from 'zod';

const base = {
	// The proxy needs this field. Direct Dev clients may still omit it.
	agent_id: z.string().trim().min(1).max(255).optional(),
	conversation_id: z.string().regex(/^conv_[a-z0-9_-]{1,235}$/i),
	relish_network_session: z.string().regex(/^[a-f0-9]{64}$/),
	confirmed: z.literal(true)
};
const relativeRequest = z.strictObject({ ...base, delay_seconds: z.number().int().positive() });
const absoluteRequest = z.strictObject({
	...base, scheduled_at: z.iso.datetime({ offset: true }), time_zone: z.string().trim().min(1).max(100)
});
export const callbackRequest = z.union([relativeRequest, absoluteRequest]);

export function callbackRequestDiagnostics(input: unknown) {
	if (typeof input !== 'object' || input === null || Array.isArray(input))
		return [{ field: 'body', code: 'invalid_type' }];

	// Inspect the intended time format so the unused format's required fields don't
	// appear in the log. Zod messages and arbitrary client keys can contain raw data.
	const absolute = !('delay_seconds' in input) && ('scheduled_at' in input || 'time_zone' in input);
	const schema = absolute ? absoluteRequest : relativeRequest;
	const checked = schema.safeParse(input);
	return (checked.error?.issues ?? []).map(issue => {
		const field = issue.path[0];
		return {
			field: typeof field === 'string' && Object.hasOwn(schema.shape, field) ? field : 'body',
			code: issue.code
		};
	});
}

export function callbackTime(input: z.infer<typeof callbackRequest>, now = Date.now()) {
	if ('delay_seconds' in input) {
		const due = new Date(now + input.delay_seconds * 1000);
		if (!Number.isFinite(due.getTime())) return null;
		return { scheduledAt: due, timeZone: 'UTC', requestKey: 'delay:' + input.delay_seconds };
	}
	const due = new Date(input.scheduled_at);
	if (!Number.isFinite(due.getTime()) || due.getTime() <= now) return null;
	try {
		const formatter = new Intl.DateTimeFormat('sv-SE', {
			timeZone: input.time_zone, year: 'numeric', month: '2-digit', day: '2-digit',
			hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
		});
		const expectedWallTime = input.scheduled_at.slice(0, 16);
		const formatted = formatter.format(due).replace(' ', 'T');
		// An explicit offset disambiguates repeated DST times. A nonexistent local
		// time or an offset that does not match the named zone is rejected.
		if (formatted.slice(0, 16) !== expectedWallTime) return null;
		const timeZone = formatter.resolvedOptions().timeZone;
		return { scheduledAt: due, timeZone, requestKey: due.toISOString() + '/' + timeZone };
	} catch {
		return null;
	}
}

export type CallbackTime = NonNullable<ReturnType<typeof callbackTime>>;
export const callbackLateWindowMs = 60_000;
