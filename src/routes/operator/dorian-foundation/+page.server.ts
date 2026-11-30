import { randomUUID } from 'node:crypto';
import { error, fail, redirect } from '@sveltejs/kit';
import { prisma } from '$lib/db';
import {
	dorianAutomaticLuEnabled,
	dorianImportPrefix,
	foundationDorianAvailable
} from '$lib/server/foundation/dorianCallConfig';
import {
	InvalidConversationImport,
	queueDorianTranscriptImport
} from '$lib/server/foundation/conversations';
import { FoundationDenied } from '$lib/server/foundation/internal';
import { FoundationConflict } from '$lib/server/foundation/evidenceRecords';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url, setHeaders }) => {
	if (!foundationDorianAvailable(locals, url) || locals.user?.role !== 'owner')
		throw error(404, 'Review unavailable.');
	setHeaders({ 'cache-control': 'private, no-store' });
	const calls = await prisma.dorianFoundationCall.findMany({
		orderBy: { createdAt: 'desc' },
		take: 50,
		select: {
			id: true,
			conversationId: true,
			createdAt: true,
			state: true,
			sourceId: true,
			phoneChannelId: true
		}
	});
	return {
		importId: locals.env === 'dev' && dorianAutomaticLuEnabled() ? randomUUID() : null,
		calls: calls.map(({ id, conversationId, createdAt, state, sourceId, phoneChannelId }) => ({
			id,
			at: createdAt.toISOString(),
			state,
			canReview: Boolean(sourceId),
			channel: conversationId.startsWith(dorianImportPrefix)
				? 'Transcript import'
				: phoneChannelId
					? 'Telephone'
					: 'App'
		}))
	};
};

export const actions: Actions = {
	importTranscript: async ({ locals, url, request, setHeaders }) => {
		if (
			locals.env !== 'dev' ||
			locals.user?.role !== 'owner' ||
			!foundationDorianAvailable(locals, url) ||
			!dorianAutomaticLuEnabled()
		)
			throw error(404, 'Import unavailable.');
		if (request.headers.get('origin') !== url.origin)
			throw error(403, 'Submit from Dorian conversation reviews.');
		setHeaders({ 'cache-control': 'private, no-store' });
		const fields = await request.formData();
		const draft = {
			importId: String(fields.get('importId') ?? ''),
			summary: String(fields.get('summary') ?? ''),
			utcTime: String(fields.get('utcTime') ?? ''),
			transcript: String(fields.get('transcript') ?? '')
		};
		let id;
		try {
			id = await queueDorianTranscriptImport(locals, url, {
				importId: draft.importId,
				summary: draft.summary,
				occurredAt: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(draft.utcTime)
					? draft.utcTime + ':00.000Z'
					: '',
				transcript: draft.transcript
			});
		} catch (cause) {
			if (cause instanceof InvalidConversationImport)
				return fail(400, { importError: cause.message, draft });
			if (cause instanceof FoundationConflict)
				return fail(409, {
					importError:
						'This form already queued a different transcript. Reload to start another import.',
					draft
				});
			if (cause instanceof FoundationDenied)
				throw error(404, 'Import unavailable for this account.');
			throw cause;
		}
		redirect(303, '/operator/dorian-foundation/' + id);
	}
};
