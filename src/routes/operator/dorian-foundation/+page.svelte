<script lang="ts">
	import type { ActionData, PageData } from './$types';
	export let data: PageData;
	export let form: ActionData;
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
	{#if data.importId}
		<details open={Boolean(form?.importError)}>
			<summary>Import transcript for Living Understanding</summary>
			<p>
				Eligible updates will be saved to the private Living Understanding of the Dev account you’re
				signed in to.
			</p>
			<p>
				Start each turn with <strong>You:</strong> for your words or <strong>Dorian:</strong> or
				<strong>Context:</strong> for Dorian’s words.
			</p>
			<form method="POST" action="?/importTranscript">
				<input type="hidden" name="importId" value={form?.draft.importId ?? data.importId} />
				<label
					>Title <input
						name="summary"
						required
						maxlength="20000"
						value={form?.draft.summary ?? ''}
					/></label
				>
				<label
					>Conversation date and time (UTC)
					<input type="datetime-local" name="utcTime" required value={form?.draft.utcTime ?? ''} />
				</label>
				<label
					>Transcript <textarea
						name="transcript"
						required
						minlength="10"
						maxlength="60000"
						rows="10"
						value={form?.draft.transcript ?? ''}
					></textarea></label
				>
				{#if form?.importError}<p role="alert">{form.importError}</p>{/if}
				<button class="btn" type="submit">Queue transcript analysis</button>
			</form>
		</details>
	{/if}
	<ul>
		{#each data.calls as call (call.id)}
			<li>
				{#if call.canReview}<a href={'/operator/dorian-foundation/' + call.id}>Open conversation</a
					>{/if}
				<time datetime={call.at}>{call.at.slice(0, 16).replace('T', ' ')} UTC</time>
				· {call.channel} · {labels[call.state]}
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
</style>
