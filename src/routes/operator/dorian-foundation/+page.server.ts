import { canTestDorianOutbound, DorianOutboundError, startDorianOutbound } from '$lib/server/foundation/dorianOutbound';
import { wakeDorianDispatch } from '$lib/server/foundation/dorianCalls';
import { randomUUID } from 'node:crypto';
import { error, fail, redirect } from '@sveltejs/kit';
import { prisma } from '$lib/db';
import {
	dorianAnalysisIssueForReview, dorianAutomaticLuEnabled,
	dorianImportPrefix,
	foundationDorianAvailable
} from '$lib/server/foundation/dorianCallConfig';
import {
	InvalidConversationImport,
	queueDorianTranscriptImport
} from '$lib/server/foundation/conversations';
import { FoundationDenied } from '$lib/server/foundation/internal';
import { FoundationConflict } from '$lib/server/foundation/evidenceRecords';
import {
	parseDatingTranscript,
	transcriptTurnBody
} from '$lib/server/datingTranscriptImportPolicy';
import type { Actions, PageServerLoad } from './$types';

function requireImport(locals: App.Locals, url: URL, request: Request) {
	if (
		locals.env !== 'dev' ||
		locals.user?.role !== 'owner' ||
		!foundationDorianAvailable(locals, url) ||
		!dorianAutomaticLuEnabled()
	)
		throw error(404, 'Import unavailable.');
	if (request.headers.get('origin') !== url.origin)
		throw error(403, 'Submit from Dorian conversation reviews.');
}

function readDraft(fields: FormData) {
	return {
		importId: String(fields.get('importId') ?? ''),
		summary: String(fields.get('summary') ?? ''),
		utcTime: String(fields.get('utcTime') ?? ''),
		transcript: String(fields.get('transcript') ?? '')
	};
}

function readSpeakers(transcript: string, fields?: FormData) {
	const { speakers, turns } = parseDatingTranscript(transcript);
	return speakers.map((label, index) => {
		const matching = turns.filter((t) => t.speaker === label);
		const normalized = label.toLowerCase();
		const role = fields
			? String(fields.get('speaker_' + index) ?? '')
			: /^(you|user|participant|caller)$/.test(normalized)
				? 'OWNER'
				: /^(dorian|agent|assistant|context)$/.test(normalized)
					? 'AGENT'
					: '';
		return {
			label,
			role,
			count: matching.length,
			sample: transcriptTurnBody(matching[0]).slice(0, 240)
		};
	});
}

// Native form posts render this page again. Set the private response header here once.
export const load: PageServerLoad = async ({ locals, url, setHeaders }) => {
	if (!foundationDorianAvailable(locals, url) || locals.user?.role !== 'owner')
		throw error(404, 'Review unavailable.');
	setHeaders({ 'cache-control': 'private, no-store' });
	const calls = await prisma.dorianFoundationCall.findMany({
		orderBy: { createdAt: 'desc' },
		take: 50,
		select: {
			id: true,
			ownerUserId: true,
			conversationId: true,
			createdAt: true,
			state: true,
			analysisIssue: true,
			sourceId: true,
			phoneChannelId: true,
			outboundReference: true
		}
	});
	return {
		canTestOutbound: canTestDorianOutbound(locals, url),
		importId: locals.env === 'dev' && dorianAutomaticLuEnabled() ? randomUUID() : null,
		defaultUtcTime: new Date().toISOString().slice(0, 16),
		calls: calls.map(({ id, ownerUserId, conversationId, createdAt, state, analysisIssue, sourceId, phoneChannelId, outboundReference }) => ({
			id,
			ownerUserId,
			at: createdAt.toISOString(),
			state,
			analysisIssue: dorianAnalysisIssueForReview(state, analysisIssue),
			canReview: Boolean(sourceId),
			channel: outboundReference ? 'Outbound telephone' : conversationId.startsWith(dorianImportPrefix)
				? 'Transcript import'
				: phoneChannelId
					? 'Telephone'
					: 'In-app'
		}))
	};
};

export const actions: Actions = {
	testOutbound: async ({ locals, url, request, fetch }) => {
		if (request.headers.get('origin') !== url.origin) throw error(403, 'Submit from Dorian conversation reviews.');
		try {
			await startDorianOutbound(locals, url, fetch);
			return { outboundMessage: 'Call requested. Check your mobile.' };
		} catch (cause) {
			if (cause instanceof DorianOutboundError) return fail(cause.status, { outboundMessage: cause.message });
			if (cause instanceof FoundationDenied) return fail(409, { outboundMessage: 'Your Dev account is unavailable for this call.' });
			throw cause;
		}
	},
	preview: async ({ locals, url, request }) => {
		requireImport(locals, url, request);
		const draft = readDraft(await request.formData());
		try {
			return { draft, speakers: readSpeakers(draft.transcript), importError: null };
		} catch (cause) {
			return fail(400, { draft, speakers: null, importError: (cause as Error).message });
		}
	},
	importTranscript: async ({ locals, url, request }) => {
		requireImport(locals, url, request);
		const fields = await request.formData();
		const draft = readDraft(fields);
		let speakers: ReturnType<typeof readSpeakers> | null = null;
		if (fields.get('speakerPreview') === 'yes') {
			try {
				// Derive labels and their order from the submitted transcript again on the server.
				speakers = readSpeakers(draft.transcript, fields);
			} catch (cause) {
				return fail(400, { draft, speakers, importError: (cause as Error).message });
			}
		}
		let id;
		try {
			id = await queueDorianTranscriptImport(
				locals,
				url,
				{
					importId: draft.importId,
					summary: draft.summary,
					occurredAt: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(draft.utcTime)
						? draft.utcTime + ':00.000Z'
						: '',
					transcript: draft.transcript
				},
				speakers ? new Map(speakers.map((s) => [s.label, s.role])) : undefined
			);
			wakeDorianDispatch();
		} catch (cause) {
			if (cause instanceof InvalidConversationImport)
				return fail(400, { importError: cause.message, draft, speakers });
			if (cause instanceof FoundationConflict)
				return fail(409, {
					importError:
						'This form already queued a different transcript. Reload to start another import.',
					draft,
					speakers
				});
			if (cause instanceof FoundationDenied)
				throw error(404, 'Import unavailable for this account.');
			throw cause;
		}
		redirect(303, '/operator/dorian-foundation/' + id);
	}
};
