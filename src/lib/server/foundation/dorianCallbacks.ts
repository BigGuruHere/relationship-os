import { prisma } from '$lib/db';
import type { DorianScheduledCallback } from '@prisma/client';
import { callbackSchedulerConfig, publishCallback, type CallbackDelivery } from '$lib/server/integrations/qstash';
import { callbackLateWindowMs, callbackTime, type callbackRequest } from './dorianCallbackTime';
import { dialFoundationOutbound, dorianOutboundProviderConfig } from './dorianOutbound';
import { DorianOutboundError, reserveDorianCallback } from './dorianTelephone';
import type { z } from 'zod';

export function dorianCallbacksAvailable() {
	return Boolean(callbackSchedulerConfig() && dorianOutboundProviderConfig());
}

const confirmation = (booking: DorianScheduledCallback) => ({
	scheduled_at: booking.scheduledAt.toISOString(),
	time_zone: booking.timeZone
});

export async function bookDorianCallback(input: z.infer<typeof callbackRequest>, fetcher = fetch) {
	const scheduler = callbackSchedulerConfig();
	if (!scheduler || !dorianOutboundProviderConfig()) return { status: 'UNAVAILABLE' };
	const time = callbackTime(input);
	if (!time) return { status: 'INVALID_TIME' };
	const request = await reserveDorianCallback({
		conversationId: input.conversation_id, agentId: input.agent_id,
		sessionToken: input.relish_network_session, time
	});
	if (!request.booking) return { status: request.status };
	const { booking } = request;
	if (request.status === 'ALREADY_BOOKED') {
		return booking.state === 'SCHEDULED'
			? { status: 'ALREADY_BOOKED', ...confirmation(booking) }
			: { status: 'BOOKING_UNCONFIRMED' };
	}
	if (booking.state === 'SCHEDULED') return { status: 'BOOKED', ...confirmation(booking) };
	if (booking.state !== 'PENDING' || booking.scheduledAt.getTime() <= Date.now())
		return { status: 'BOOKING_UNCONFIRMED' };

	try {
		// The primary trigger is independent of the optional earlier wake-up.
		// Both messages contain only a booking ID and are deduplicated by QStash.
		const warmAt = new Date(booking.scheduledAt.getTime() - 30_000);
		const [published] = await Promise.all([
			publishCallback(scheduler, { id: booking.id, action: 'dial' }, booking.scheduledAt, fetcher),
			warmAt.getTime() > Date.now()
				? publishCallback(scheduler, { id: booking.id, action: 'warm' }, warmAt, fetcher).catch(() => false)
				: false
		]);
		if (!published) return { status: 'BOOKING_UNCONFIRMED' };
		await prisma.dorianScheduledCallback.updateMany({
			where: { id: booking.id, state: 'PENDING' }, data: { state: 'SCHEDULED' }
		});
		return { status: 'BOOKED', ...confirmation(booking) };
	} catch {
		// If acknowledgement was lost, the same booking ID can be published again.
		// A signed delivery still honours the caller's explicit request.
		console.warn('[Dorian callback] Booking acknowledgement could not be saved');
		return { status: 'BOOKING_UNCONFIRMED' };
	}
}

const pending = ['PENDING', 'SCHEDULED'] as const;
export async function deliverDorianCallback(delivery: CallbackDelivery, fetcher = fetch) {
	const booking = await prisma.dorianScheduledCallback.findUnique({ where: { id: delivery.id } });
	// The warm request opens the database connection before the due request.
	if (!booking || delivery.action === 'warm') return 'IGNORED';
	const now = Date.now();
	const scheduled = booking.scheduledAt.getTime();
	const deadline = scheduled + callbackLateWindowMs;
	if (now < scheduled) return 'RETRY';
	const unclaimed = { id: booking.id, state: { in: [...pending] } };
	if (now >= deadline) {
		await prisma.dorianScheduledCallback.updateMany({ where: unclaimed, data: { state: 'MISSED' } });
		return 'DONE';
	}
	const provider = dorianOutboundProviderConfig();
	if (!provider) return 'RETRY';
	const source = await prisma.dorianFoundationCall.findUnique({
		where: { id: booking.sourceCallId }, select: { ownerUserId: true, vaultId: true, epoch: true }
	});
	if (!source) return 'IGNORED';

	// Claim before dialling. If the provider accepted a call and the response
	// was lost, another delivery must never submit a second dial request.
	const claim = await prisma.dorianScheduledCallback.updateMany({
		where: unclaimed, data: { state: 'DIALLING', dispatchStartedAt: new Date(now) }
	});
	if (!claim.count) return 'DONE';
	const claimed = { id: booking.id, state: 'DIALLING' as const };
	try {
		await dialFoundationOutbound(provider, source.ownerUserId, fetcher, {
			deadline,
			destination: {
				...source, phoneChannelId: booking.phoneChannelId,
				phoneChannelGeneration: booking.phoneChannelGeneration
			}
		});
		await prisma.dorianScheduledCallback.updateMany({ where: claimed, data: { state: 'DISPATCHED' } });
	} catch (cause) {
		const reason = cause instanceof DorianOutboundError ? cause.reason : undefined;
		// Only BUSY is known to happen before a dial attempt and is retryable.
		if (reason === 'BUSY' && Date.now() < deadline) {
			await prisma.dorianScheduledCallback.updateMany({
				where: claimed, data: { state: 'SCHEDULED', dispatchStartedAt: null }
			});
			return 'RETRY';
		}
		const state = reason === 'BUSY' || reason === 'EXPIRED' ? 'MISSED' :
			reason === 'UNCONFIRMED' ? 'UNCONFIRMED' : 'FAILED';
		await prisma.dorianScheduledCallback.updateMany({ where: claimed, data: { state } });
	}
	return 'DONE';
}
