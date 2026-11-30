<script lang="ts">
	import ConversationLuReview from '../../../people/[id]/notes/[noteId]/review/ConversationLuReview.svelte';
	import type { PageData, ActionData } from './$types';
	export let data: PageData;
	export let form: ActionData;
</script>

<svelte:head><title>Dorian conversation review - Relish</title></svelte:head>
<section class="container" style="max-width: 48rem">
  <a href="/operator/dorian-foundation">← Dorian conversation reviews</a>
  {#if data.importState === 'QUEUED'}
    <p role="status">Transcript queued for analysis. Refresh this page to see the result.</p>
  {:else if data.importState === 'NO_CHANGE'}
    <p role="status">Analysis completed. This transcript produced no changes to Living Understanding.</p>
  {:else if data.importState === 'REVIEWED'}
    <p role="status">Analysis completed and eligible updates were saved.</p>
  {:else if data.importState === 'FAILED'}
    <p role="status">Transcript analysis failed.</p>
  {/if}
</section>
<ConversationLuReview {data} {form} appliedAnalysis={data.appliedAnalysis} operator />
{#if data.canRetry}
	<form class="container" style="max-width: 48rem" method="POST" action="?/retry">
		<button class="btn" type="submit">Queue analysis again</button>
	</form>
{/if}
