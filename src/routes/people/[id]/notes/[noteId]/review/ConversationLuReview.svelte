<script lang="ts">
  import { enhance } from '$app/forms';
  import { invalidateAll } from '$app/navigation';
  import type { SubmitFunction } from '@sveltejs/kit';
  import type { AssessmentReviewFinding, AssessmentStagePanel, WritingComparison } from '$lib/server/livingUnderstanding/semanticAssessment';
  import type { loadConversationLuReview } from '$lib/server/foundation/luReview';

  export let data: Awaited<ReturnType<typeof loadConversationLuReview>>;
  export let operator = false;
  export let appliedAnalysis: AssessmentStagePanel[] | undefined = undefined;
  export let form: {
    message?: string;
    draft?: { topic: string; prose: string };
    checked?: string[];
    retryKey?: string;
    reviewFindings?: AssessmentReviewFinding[];
    stageReview?: AssessmentStagePanel[];
    comparison?: WritingComparison;
    comparisonSourceVersion?: number;
    comparisonMessage?: string;
    comparisonReason?: string;
  } | null | undefined;
  // The full turn is already part of the private review. Use it only when
  // it matches the exact transcript version that supplied the draft citation.
  $: candidateTurns = data.candidate?.sourceVersion === data.conversation.sourceVersion
    ? new Map(data.conversation.turns.map(turn => [turn.id, turn.text]))
    : new Map<string, string>();
  const expandedQuoteLimit = 360;
  let busy = false;
  let copyStatus = '';
  const stageLabels = { decompose: 'Extraction', compose: 'Composition', audit: 'Audit' };
  $: stageReview = form?.stageReview ?? data.candidate?.stageReview ?? data.failedReview?.stageReview ?? appliedAnalysis ?? [];
  // Put the validated Broker report before the individual model previews.
  $: brokerSections = operator ? stageReview.filter(panel => panel.heading) : [];
  $: previews = operator ? stageReview.filter(panel => !panel.heading) : stageReview;
  $: reviewFindings = form?.reviewFindings ?? data.failedReview?.reviewFindings ?? [];
  $: reviewMessage = form?.message ?? data.failedReview?.message;

  async function copyItem(attempt: number, stage: AssessmentStagePanel['stage'], title: string, text: string) {
    try {
      await navigator.clipboard.writeText(stageLabels[stage] + ' · Attempt ' + attempt + '\n' + title + '\n' + text);
      copyStatus = 'Item copied.';
    } catch {
      copyStatus = 'Clipboard unavailable. Select and copy the item text.';
    }
  }
  $: labels = { self: 'Me', person: 'My view of ' + data.person.name, relationship: 'My view of our relationship' };
  $: base = '?conversation=1' + (data.candidate ? '&candidate=' + data.candidate.id : '');
  $: back = operator ? '/operator/dorian-foundation' : '/people/' + data.person.id + '?conversation=' + data.conversation.id;
  $: draft = form?.draft;
  $: checked = form?.checked ?? [];
  $: reviewAction = '?/decide&' + base.slice(1);

  const submit: SubmitFunction = ({ cancel, action }) => {
    if (busy) {
      cancel();
      return;
    }
    busy = true;
    return async ({ update, result }) => {
      // Refresh the source version after explicit admission, even when the preview returns a failure.
      try {
        await update({ reset: false });
        if (action.searchParams.has('/compareWriting') && result.type === 'failure') await invalidateAll();
      }
      finally { busy = false; }
    };
  };

  function historyLink(group: string, revision?: number, topic?: string, evidence?: string) {
    const query = new URLSearchParams(base.slice(1));
    query.set('group', group);
    if (revision) query.set('revision', String(revision));
    if (topic) query.set('topic', topic);
    if (evidence) query.set('evidence', evidence);
    return '?' + query + '#history';
  }

  function label(value: string) {
    return value.toLowerCase().replaceAll('_', ' ');
  }

  function speaker(value?: string) {
    return value === 'OWNER' ? (operator ? 'Participant' : 'You') : value === 'AGENT' ? 'Dorian' : data.conversation.imported ? 'Context' : 'Unknown speaker';
  }
</script>

<section class="container" style="max-width: 48rem">
  <a href={back}>← Back to {operator ? 'Dorian reviews' : data.person.name}</a>
  <h1>Review for Living Understanding</h1>
  <p>{operator ? "Private participant conversation. Inspect the analysis, saved understanding and source evidence." : "Your understanding reflects your perspective and stays private to you."}</p>
  <details open={operator}>
    <summary>{data.conversation.imported ? 'Imported transcript title' : 'Conversation summary'}</summary>
    <p class="text">{data.conversation.summary}</p>
  </details>
  <details open={operator}>
    <summary>Full transcript</summary>
    {#each data.conversation.turns as turn (turn.id)}
      <p class="text" id={operator ? "turn-" + turn.id : undefined}><strong>{speaker(turn.role)} · {turn.id}</strong> {turn.text}</p>
    {/each}
  </details>
  {#if reviewMessage}<p role="alert">{reviewMessage}</p>{/if}
  {#if reviewFindings.length}
    <details open={operator}>
      <summary>Why these suggestions were held</summary>
      <p>The audit flagged these draft claims. They were held before review and approval.</p>
      {#each reviewFindings as finding}
        <article>
          <h3>{label(finding.issue)}</h3>
          <p class="text">{finding.claim}</p>
          {#each finding.evidence as item}
            <blockquote>
              <strong>{speaker(item.speaker)} · {label(item.role)} · Turn {item.turnId}</strong>
              <p class="text">{item.quote}{item.shortened ? '…' : ''}</p>
            </blockquote>
          {/each}
        </article>
      {/each}
    </details>
  {/if}
  {#if data.enabled && brokerSections.length}
    <section aria-label="Broker review">
      <h2>Living Understanding review</h2>
      {#each brokerSections as section}
        <details open>
          <summary>{section.heading}{section.attempt > 1 ? ' · Attempt ' + section.attempt : ''}</summary>
          {#each section.items as item}
            <article><h3>{item.title}</h3><p class="text">{item.text}</p></article>
          {:else}
            <p>{section.heading === 'Semantic overlap validation' ? 'No cross-topic overlap groups were identified.' : section.heading === 'New topics' ? 'No new topics were proposed.' : 'No items in this section.'}</p>
          {/each}
        </details>
      {/each}
    </section>
  {/if}
  {#if data.enabled && previews.length}
    <details open={operator}>
      <summary>Analysis steps</summary>
      <p>Private previews from this run. Earlier attempts may contain rejected wording or citations.</p>
      {#each previews as panel}
        <details open={operator}>
          <summary>{stageLabels[panel.stage]} · Attempt {panel.attempt}{panel.reason ? ' · ' + label(panel.reason) : ''}</summary>
          {#each panel.items as item}
            <article>
              <h3>{item.title}</h3>
              <p class="text">{item.text}</p>
              <button type="button" class="btn" on:click={() => copyItem(panel.attempt, panel.stage, item.title, item.text)}>Copy item</button>
            </article>
          {/each}
          {#if panel.omitted}<p>{panel.omitted} more items omitted from this preview.</p>{/if}
          {#if panel.reason}<p>This step reported {label(panel.reason)}.</p>{/if}
          {#if !panel.items.length && !panel.reason}<p>No items in this step.</p>{/if}
        </details>
      {/each}
      <p role="status">{copyStatus}</p>
    </details>
  {/if}
  {#if data.stale}
    <p>These suggestions are no longer available. You can analyse the current conversation again.</p>
    {#if draft}<label>Your wording <textarea readonly value={draft.prose}></textarea></label>{/if}
  {/if}
  {#if data.status === 'APPROVE'}<p role="status">Selected updates saved.</p>
  {:else if data.status === 'DEFER'}<p role="status">Review deferred. The conversation is still saved.</p>
  {:else if data.status === 'REJECT'}<p role="status">Suggestions rejected. The conversation is still saved.</p>{/if}

  {#if data.candidate?.noChange}
    <p role="status">This conversation yielded no new updates to Living Understanding.</p>
  {:else if data.candidate}
    <h2>Suggested updates</h2>
    {#if data.candidate.selfTopics}<p>{operator ? 'Understanding about this participant' : 'Topic-first understanding about me'}</p>{/if}
    {#if data.enabled}
      <p>Select the updates to save.{operator ? '' : ' Use Edit wording to validate an edit before selecting it.'}</p>
      <!-- Separate form owners keep every action usable without JavaScript or nested forms. -->
      <form id="lu-decision" method="POST" action={reviewAction} use:enhance={submit}></form>
    {/if}
    {#each data.candidate.groups as group (group.group)}
      <fieldset>
        <legend>{labels[group.group]}</legend>
        {#each group.topics as topic (topic.key)}
          <article>
            <h3>{topic.title}</h3>
            <p class="muted">{topic.area} · {label(topic.timeScope)} · {label(topic.effect)}{topic.ownerEdited ? ' · Your wording' : ''}</p>
            {#if topic.before}
              <details open={operator}><summary>Previously saved</summary><p class="text">{topic.before}</p></details>
            {/if}
            <p class="text">{topic.prose}</p>
            <details open={operator}>
              <summary>Supporting evidence</summary>
              {#each topic.meanings as meaning}
                <p>{meaning.text}</p>
                <p class="muted">{label(meaning.kind)} · {label(meaning.basis)} · {label(meaning.asserter)}</p>
                {#if meaning.uncertainty}<p>{meaning.uncertainty}</p>{/if}
                {#each meaning.evidence as evidence}
                  {@const fullTurn = candidateTurns.get(evidence.turnId)}
                  <blockquote>
                    <strong>{speaker(evidence.speaker)} · {label(evidence.role)}</strong>
                    {#if evidence.quote.length > expandedQuoteLimit}
                      <details open={operator}>
                        <summary>{fullTurn === evidence.quote ? 'Full turn used as evidence' : 'Read evidence excerpt'}</summary>
                        <p class="text">{evidence.quote}</p>
                      </details>
                    {:else}
                      <p class="text">{evidence.quote}</p>
                    {/if}
                    {#if fullTurn && fullTurn !== evidence.quote}
                      <details open={operator}><summary>Read full source turn</summary><p class="text">{fullTurn}</p></details>
                    {/if}
                  </blockquote>
                {/each}
              {/each}
            </details>
            {#if data.enabled}
              <label class="selection">
                <input form="lu-decision" type="checkbox" name="selected" value={topic.key} checked={checked.includes(topic.key)} />
                Approve {topic.title}
              </label>
              {#if !operator}<details open={draft?.topic === topic.key}>
                <summary>Edit wording</summary>
                <form method="POST" action={'?/editProposal&' + base.slice(1)} use:enhance={submit}>
                  <input type="hidden" name="topic" value={topic.key} />
                  <label>Paragraph <textarea name="prose" required maxlength="6500" rows="5" value={draft?.topic === topic.key ? draft.prose : topic.prose}></textarea></label>
                  <button type="submit" class="btn" disabled={busy}>Validate edit</button>
                </form>
              </details>{/if}
            {/if}
          </article>
        {/each}
      </fieldset>
    {/each}
    {#if data.enabled}
      <div class="buttons">
        <button form="lu-decision" type="submit" class="btn primary" name="decision" value="APPROVE" disabled={busy}>Approve selected</button>
        <button form="lu-decision" type="submit" class="btn" name="decision" value="DEFER" disabled={busy}>Defer review</button>
        <button form="lu-decision" type="submit" class="btn" name="decision" value="REJECT" disabled={busy}>Reject suggestions</button>
      </div>
    {/if}
  {:else if !operator && data.enabled && data.conversation.completeness === 'COMPLETE'}
    <p>This analysis develops your own Living Understanding using topic discovery, focused topic writing and structural review. You can inspect each stage before approving updates.</p>
    <p>Analysing sends the full transcript and relevant private Living Understanding to OpenAI. You choose what to save.</p>
    <form method="POST" action="?/assessConversation&conversation=1" use:enhance={submit}>
      <input type="hidden" name="method" value="SELF_TOPICS" />
      <input type="hidden" name="requestKey" value={form?.retryKey ?? data.requestKey} />
      <input type="hidden" name="sourceVersion" value={data.conversation.sourceVersion} />
      <button type="submit" class="btn primary" disabled={busy}>{busy ? 'Analysing…' : 'Analyse conversation'}</button>
    </form>
  {:else if !operator && data.enabled}
    <p>A complete transcript is required to suggest updates.</p>
  {/if}
  {#if !data.enabled}<p>Conversation review is read-only.</p>{/if}

  {#if !operator && data.enabled && data.conversation.completeness === 'COMPLETE'}
    <details open={Boolean(form?.comparison || form?.comparisonMessage)}>
      <summary>Compare writing approaches</summary>
      <p>This DEV preview sends the transcript and relevant private Living Understanding to OpenAI.
        It compares two drafts from the same claims and topics. Drafts are available on this page until you leave or reload.</p>
      <form method="POST" action={'?/compareWriting&' + base.slice(1)} use:enhance={submit}>
        <input type="hidden" name="sourceVersion" value={data.conversation.sourceVersion} />
        <button type="submit" class="btn" disabled={busy}>{busy ? 'Processing…' : 'Compare writing approaches'}</button>
      </form>
      {#if form?.comparisonMessage}
        <p role="alert">{form.comparisonMessage} {form.comparisonReason ? '(' + label(form.comparisonReason) + ')' : ''}</p>
      {/if}
      {#if form?.comparison && form.comparisonSourceVersion === data.conversation.sourceVersion}
        <p>Model {form.comparison.model} · Transcript version {form.comparisonSourceVersion}</p>
        <div class="comparison">
          {#each [{ title: 'All topics together', audit: form.comparison.together },
            { title: 'One topic at a time', audit: form.comparison.focused }] as column}
            <section>
              <h3>{column.title}</h3>
              {#if column.audit.error}<p>Audit unavailable ({label(column.audit.error)}).</p>
              {:else if column.audit.issues.length}<p>Audit held this draft. {column.audit.issues.map(label).join(', ')}.</p>
              {:else}<p>Audit passed.</p>{/if}
              {#each column.audit.findings as finding}
                <details>
                  <summary>{label(finding.issue)}</summary>
                  <p class="text">{finding.claim}</p>
                  {#each finding.evidence as item}
                    <blockquote>
                      <strong>{speaker(item.speaker)} · {label(item.role)} · Turn {item.turnId}</strong>
                      <p class="text">{item.quote}{item.shortened ? '…' : ''}</p>
                    </blockquote>
                  {/each}
                </details>
              {/each}
            </section>
          {/each}
        </div>
        {#each form.comparison.topics as topic}
          <article>
            <h3>{topic.title}</h3>
            <p>{topic.group} · {label(topic.effect)}</p>
            <details>
              <summary>Shared claims and source turns</summary>
              <ul>
                {#each topic.claims as claim}
                  <li class="text">{claim.text} · {claim.turnIds.join(', ')}</li>
                {/each}
              </ul>
            </details>
            <div class="comparison">
              <section>
                <h4>All topics together</h4>
                <p class="text">{topic.together}</p>
              </section>
              <section>
                <h4>One topic at a time</h4>
                <p class="text">{topic.focused ?? (topic.error ? 'Writing failed (' + label(topic.error) + ').' : 'Paragraph unavailable.')}</p>
              </section>
            </div>
          </article>
        {:else}<p>The shared outline proposed no topic updates.</p>{/each}
      {/if}
    </details>
  {/if}

  <h2 id="history">Saved Living Understanding</h2>
  {#if data.historySelection.revision || data.historySelection.topic}
    <p><a href={base + '#history'}>Back to current understanding</a></p>
  {/if}
  {#each data.history as group (group.group)}
    <section class="history">
      <h3>{labels[group.group]}</h3>
      <p>Revision {group.revision}{#if group.savedAt} · <time datetime={group.savedAt}>{group.savedAt.slice(0, 10)}</time>{/if}
        {#if group.revision > 1}
          · <a href={historyLink(group.group, group.revision - 1, data.historySelection.group === group.group ? data.historySelection.topic : undefined)}>Previous revision</a>
        {/if}
      </p>
      {#each group.topics as topic (topic.versionId)}
        <article>
          <h4>{topic.title}</h4>
          <p class="muted">{topic.area} · {label(topic.timeScope)} · {label(topic.effect)} · Topic version {topic.version}{topic.ownerEdited ? ' · Your wording' : ''}</p>
          <p class="text">{topic.prose}</p>
          <p>
            <a href={historyLink(group.group, group.revision, data.historySelection.group === group.group ? data.historySelection.topic : undefined, topic.versionId)}>View evidence</a>
            {#if topic.previousTopicRevision}
              · <a href={historyLink(group.group, topic.previousTopicRevision, topic.topicId)}>Earlier wording</a>
            {/if}
          </p>
          {#if topic.evidence}
            {#each topic.evidence as item}
              <blockquote>
                <strong>{speaker(item.speaker)} · {label(item.role)}</strong>
                {#if item.quote.length > expandedQuoteLimit}
                  <details open={operator}><summary>Read saved evidence</summary><p class="text">{item.quote}</p></details>
                {:else}
                  <p class="text">{item.quote}</p>
                {/if}
                {#if item.origin}
                  <p class="muted">{label(item.origin.contentKind)} · {label(item.origin.epistemicBasis)} · {label(item.origin.asserterKind)} · {label(item.origin.generatorKind)}</p>
                {/if}
                {#if item.link}<a href={item.link} data-sveltekit-preload-data="off">Open source transcript</a>{/if}
              </blockquote>
            {/each}
          {/if}
        </article>
      {:else}<p>This topic is unavailable in revision {group.revision}.</p>{/each}
    </section>
  {:else}<p>No eligible updates saved yet.</p>{/each}
</section>

<style>
  article, details, fieldset, form, .buttons { margin: .75rem 0; }
  article, fieldset { border: 1px solid var(--border); padding: .8rem; min-inline-size: 0; }
  summary { cursor: pointer; }
  textarea { display: block; width: 100%; }
  .text { white-space: pre-wrap; overflow-wrap: anywhere; }
  .selection { display: flex; align-items: baseline; gap: .5rem; }
  .selection input { width: auto; }
  .buttons { display: flex; flex-wrap: wrap; gap: .5rem; }
  .history { margin-block: 1.25rem; }
  .comparison { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1rem; }
  @media (max-width: 38rem) { .comparison { grid-template-columns: 1fr; } }
  blockquote { margin: .65rem 0; padding-inline-start: .75rem; border-inline-start: 2px solid var(--border); }
</style>
