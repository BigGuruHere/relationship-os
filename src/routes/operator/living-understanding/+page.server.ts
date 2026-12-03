import { error, fail, redirect } from '@sveltejs/kit';
import { z } from 'zod';
import { foundationDorianAvailable } from '$lib/server/foundation/dorianCallConfig';
import { FoundationConflict } from '$lib/server/foundation/evidenceRecords';
import { FoundationDenied } from '$lib/server/foundation/internal';
import { readOwnDorianUnderstanding, resetOwnDorianUnderstanding } from '$lib/server/foundation/livingUnderstanding';
import { resolveDevDorianReset, resolveFoundationAccess } from '$lib/server/foundation/policy';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url, setHeaders }) => {
	if (locals.user?.role !== 'owner' || !foundationDorianAvailable(locals, url))
		throw error(404, 'Living Understanding unavailable.');
	setHeaders({ 'cache-control': 'private, no-store' });
	try {
		const access = await resolveFoundationAccess(locals, 'READ_LU');
		return {
			current: await readOwnDorianUnderstanding(access),
			canReset: locals.env === 'dev',
			reset: url.searchParams.get('reset') === '1'
		};
	} catch (cause) {
		if (cause instanceof FoundationDenied) throw error(404, 'Living Understanding unavailable.');
		throw cause;
	}
};

export const actions: Actions = {
	reset: async ({ locals, url, request }) => {
		if (request.headers.get('origin') !== url.origin) throw error(403, 'Submit from the reset page.');
		try {
			const access = await resolveDevDorianReset(locals, url);
			const fields = await request.formData();
			const revision = z.uuid().safeParse(fields.get('revision'));
			if (fields.get('confirm') !== 'yes' || !revision.success)
				return fail(400, { message: 'Confirm that you want to reset this account’s Living Understanding.' });
			await resetOwnDorianUnderstanding(access, revision.data);
		} catch (cause) {
			if (cause instanceof FoundationDenied) throw error(404, 'Reset unavailable.');
			if (cause instanceof FoundationConflict)
				return fail(409, { message: 'The revision changed or a call is still processing. Check the current revision and try again when processing has finished.' });
			throw cause;
		}
		throw redirect(303, '/operator/living-understanding?reset=1');
	}
};
