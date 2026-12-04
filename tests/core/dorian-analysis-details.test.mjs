// Render the shared review for both entry points and inspect native disclosure defaults.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { compile } from 'svelte/compiler';
import { render } from 'svelte/server';

test('Dorian analysis opens all rendered details while personal review starts collapsed', async () => {
	const filename = 'src/routes/people/[id]/notes/[noteId]/review/ConversationLuReview.svelte';
	const source = (await readFile(filename, 'utf8'))
		.replace("import { enhance } from '$app/forms';", 'const enhance = () => {};')
		.replace("import { invalidateAll } from '$app/navigation';", 'const invalidateAll = async () => {};');
	const directory = await mkdtemp(new URL('../../.dorian-review-test-', import.meta.url));
	try {
		const modulePath = pathToFileURL(join(directory, 'review.mjs'));
		await writeFile(modulePath, compile(source, { filename, generate: 'server' }).js.code);
		const { default: Review } = await import(modulePath.href);
		const evidence = { quote: 'An excerpt. '.repeat(40), turnId: 'T1', role: 'SUPPORTS' };
		const topic = {
			title: 'A topic', area: 'Work', timeScope: 'CURRENT', effect: 'EXPANDED',
			before: 'Earlier wording.', prose: 'Current wording.', versionId: 'v1', version: 1
		};
		const data = {
			enabled: true, person: { id: 'person', name: 'Participant' }, historySelection: {},
			conversation: { sourceVersion: 1, turns: [{ id: 'T1', role: 'OWNER', text: evidence.quote + ' More.' }] },
			failedReview: { reviewFindings: [{ issue: 'OMISSION', claim: 'A finding.', evidence: [] }] },
			candidate: {
				sourceVersion: 1, groups: [{ group: 'self', topics: [{ ...topic, key: 't1', meanings: [{
					text: 'A meaning.', kind: 'FACT', basis: 'DIRECT_ACCOUNT', asserter: 'OWNER', evidence: [evidence]
				}] }] }]
			},
			history: [{ group: 'self', revision: 1, topics: [{ ...topic, evidence: [evidence] }] }]
		};
		const appliedAnalysis = [{ heading: 'Discovered areas', stage: 'decompose', attempt: 1, items: [] },
			{ stage: 'audit', attempt: 1, items: [] }];
		const details = (operator) => render(Review, { props: { data, operator, appliedAnalysis } })
			.body.match(/<details\b[^>]*>/g);
		assert.equal(details(true).length, 11);
		const isOpen = (tag) => /\sopen(?:[\s=>])/.test(tag);
		assert.ok(details(true).every(isOpen));
		assert.ok(details(false).every((tag) => !isOpen(tag)));
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
