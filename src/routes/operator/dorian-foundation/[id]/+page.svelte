<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import ConversationLuReview from '../../../people/[id]/notes/[noteId]/review/ConversationLuReview.svelte';
	import type { PageData, ActionData } from './$types';
	export let data: PageData;
	export let form: ActionData;
	// Refresh the existing authenticated review load while processing is active.
	function pollProgress(_node: HTMLElement) {
		let pending = false;
		const timer = setInterval(async () => {
			if (pending) return;
			pending = true;
			try { await invalidateAll(); } catch { /* Retry on the next poll. */ }
			finally { pending = false; }
		}, 5000);
		return { destroy: () => clearInterval(timer) };
	}
	const issueMessages: Record<string, string> = {
		PARTIAL_REVIEW: 'Supported updates were saved. Some material is held for review.',
		REPAIR_INCOMPLETE: 'The checked understanding was saved. A wording repair could not be completed.',
		MODEL_TIMEOUT: 'The model took too long to respond.',
		BROKER_INVALID_EVIDENCE_RESPONSE: 'The evidence review returned an invalid response. Open Evidence response validation for the field details.',
		BROKER_INVALID_EVIDENCE_PACKET: 'The evidence review returned findings that could not be assembled for saving. Open Evidence packet validation for the field details.',
		MODEL_UNAVAILABLE: 'The analysis model is unavailable.',
		MODEL_FAILURE: 'The analysis model request failed.',
		BASELINE_CHANGED: 'The saved understanding changed during analysis.',
		ACCESS_UNAVAILABLE: 'Analysis could not access the private conversation.'
	};
</script>

<svelte:head><title>Dorian conversation review - Relish</title></svelte:head>
<section class="container" style="max-width: 48rem">
  <a href="/operator/dorian-foundation">← Dorian conversation reviews</a>
  {#if data.processing}
    <p role="status" use:pollProgress>{data.analysisStage}. This page updates automatically.</p>
  {:else if data.importState === 'NO_CHANGE'}
    <p role="status">Analysis completed. This transcript produced no changes to Living Understanding.</p>
  {:else if data.importState === 'REVIEWED'}
    <p role="status">Analysis completed and eligible updates were saved.</p>
  {:else if data.importState === 'FAILED'}
    <p role="status">Transcript analysis failed.</p>
  {/if}
  {#if data.analysisIssue}
    <p role="alert">{issueMessages[data.analysisIssue] ?? 'Analysis reported an issue.'}
      <code>{data.analysisIssue}</code>
    </p>
  {/if}
  {#if data.liveFindings?.length && data.processing}
    <p>Draft findings appear below as each step finishes. After a timeout, the latest findings stay visible until the next attempt produces new ones.</p>
  {/if}
</section>
<ConversationLuReview {data} {form} appliedAnalysis={data.appliedAnalysis ?? data.liveFindings} operator />
{#if data.canRetry || data.canReplay}
	<form class="container" style="max-width: 48rem" method="POST" action="?/retry">
		{#if data.canReplay}
			<p>This runs the saved transcript against your current Living Understanding. After a reset, it can create revision 1.</p>
		{/if}
		<button class="btn" type="submit">{data.canReplay ? 'Run analysis again' : 'Queue analysis again'}</button>
	</form>
{/if}
