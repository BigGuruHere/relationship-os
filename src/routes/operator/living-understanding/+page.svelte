<script lang="ts">
	import type { ActionData, PageData } from './$types';
	export let data: PageData;
	export let form: ActionData;
</script>

<svelte:head><title>My Living Understanding - Relish</title></svelte:head>
<section class="container" style="max-width: 48rem">
	<a href="/operator">← Operator tools</a>
	<h1>My Living Understanding</h1>
	{#if data.reset && !data.current}<p role="status">Living Understanding reset.</p>{/if}
	{#if form?.message}<p role="alert">{form.message}</p>{/if}
	{#if data.current}
		<p>Revision {data.current.revision} · {data.current.topics.length} saved topics</p>
		{#each data.current.topics as topic (topic.versionId)}
			<article>
				<h2>{topic.title}</h2>
				<p>{topic.area}</p>
				<p>{topic.prose}</p>
			</article>
		{:else}
			<p>There is a saved revision, but none of its topics are currently available.</p>
		{/each}
		{#if data.canReset}
			<details open={Boolean(form?.message)}>
				<summary>Reset Living Understanding</summary>
				<p>This permanently deletes the Dorian Living Understanding and its revision history for this Dev account. Your account and conversation transcripts stay available. The next analysed conversation starts a fresh Living Understanding.</p>
				<form method="POST" action="?/reset">
					<input type="hidden" name="revision" value={data.current.revisionId} />
					<label><input type="checkbox" name="confirm" value="yes" required /> Delete my saved Dorian understanding and revision history.</label>
					<button class="btn" type="submit">Delete and reset</button>
				</form>
			</details>
		{/if}
	{:else}
		<p>No Living Understanding saved for this account yet.</p>
	{/if}
</section>
