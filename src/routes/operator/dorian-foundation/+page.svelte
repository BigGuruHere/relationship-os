<script lang="ts">
	import { onMount } from 'svelte';
	import type { ActionData, PageData } from './$types';
	export let data: PageData;
	export let form: ActionData;
	let draftEdited = false;
	$: if (form) draftEdited = false;
	let timeZone = 'Australia/Melbourne';
	// Render consistently on the server, then use the operator's browser timezone.
	onMount(() => {
		timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || timeZone;
	});
	$: callTime = new Intl.DateTimeFormat('en-AU', {
		timeZone,
		day: 'numeric',
		month: 'short',
		year: 'numeric',
		hour: '2-digit',
		minute: '2-digit',
		hourCycle: 'h23',
		timeZoneName: 'short'
	});
	const labels = {
		AWAITING_TERMS: 'Awaiting consent',
		QUEUED: 'Processing',
		READY: 'Ready for review',
		NO_CHANGE: 'No changes',
		HELD: 'Held by analysis',
		FAILED: 'Processing failed',
		INCOMPLETE: 'Incomplete',
		REVIEWED: 'Reviewed'
	};
</script>

<svelte:head><title>Dorian reviews - Relish</title></svelte:head>
<section class="container">
	<a href="/operator">← Operator tools</a>
	<h1>Dorian conversation reviews</h1>
	{#if data.canTestOutbound}
		<form method="POST" action="?/testOutbound">
			<button class="btn" type="submit">Call my verified mobile</button>
		</form>
		{#if form?.outboundMessage}<p role="status">{form.outboundMessage}</p>{/if}
	{/if}
	{#if data.importId}
		<details open={Boolean(form?.draft)}>
			<summary>Import transcript for Living Understanding</summary>
			<p>
				Eligible updates will be saved to the private Living Understanding of the Dev account you’re
				signed in to.
			</p>
			<p>
				Start each turn with a speaker label, such as <strong>User:</strong> or
				<strong>Agent:</strong>.
			</p>
			<form method="POST" action="?/preview" on:input={() => (draftEdited = true)}>
				<input type="hidden" name="importId" value={form?.draft?.importId ?? data.importId} />
				<label
					>Title <input
						name="summary"
						required
						maxlength="20000"
						value={form?.draft?.summary ?? ''}
					/></label
				>
				<label
					>Conversation date and time (UTC)
					<input
						type="datetime-local"
						name="utcTime"
						required
						value={form?.draft?.utcTime ?? data.defaultUtcTime}
					/>
				</label>
				<label
					>Transcript <textarea
						name="transcript"
						required
						minlength="10"
						maxlength="60000"
						rows="10"
						value={form?.draft?.transcript ?? ''}
					></textarea></label
				>
				{#if form?.importError}<p role="alert">{form.importError}</p>{/if}
				<button class="btn" type="submit">Preview speaker labels</button>
			</form>
			{#if form?.speakers && form.draft && !draftEdited}
				<form method="POST" action="?/importTranscript">
					<h2>Assign speakers</h2>
					<p>Confirm which labels are yours. Only User turns can support updates about you.</p>
					<input type="hidden" name="importId" value={form.draft.importId} />
					<input type="hidden" name="summary" value={form.draft.summary} />
					<input type="hidden" name="utcTime" value={form.draft.utcTime} />
					<input type="hidden" name="transcript" value={form.draft.transcript} />
					<input type="hidden" name="speakerPreview" value="yes" />
					{#each form.speakers as speaker, index (speaker.label)}
						<label>
							<strong
								>{speaker.label} · {speaker.count} {speaker.count === 1 ? 'turn' : 'turns'}</strong
							>
							<span>{speaker.sample}</span>
							<select name={'speaker_' + index} value={speaker.role} required>
								<option value="">Choose a role</option>
								<option value="OWNER">User (me)</option>
								<option value="AGENT">Agent (Dorian)</option>
							</select>
						</label>
					{/each}
					<button class="btn" type="submit">Queue transcript analysis</button>
				</form>
			{/if}
		</details>
	{/if}
	<ul>
		{#each data.calls as call (call.id)}
			<li>
				{#if call.canReview}<a href={'/operator/dorian-foundation/' + call.id}>Open conversation</a
					>{/if}
				<time datetime={call.at}>{callTime.format(new Date(call.at))}</time>
				· {call.channel} · {labels[call.state]}
				{#if call.analysisIssue} · <strong>Analysis needs attention</strong> <code>{call.analysisIssue}</code>{/if}
				<div>Relish user ID <code class="user-id">{call.ownerUserId}</code></div>
			</li>
		{:else}<li>No conversations yet.</li>{/each}
	</ul>
</section>

<style>
	form {
		display: grid;
		gap: 0.75rem;
		margin-bottom: 1rem;
	}
	label {
		display: grid;
		gap: 0.25rem;
	}
	button {
		justify-self: start;
	}
	.user-id {
		overflow-wrap: anywhere;
	}
</style>
