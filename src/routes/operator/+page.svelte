<script lang="ts">
  import type { PageData } from "./$types";
  export let data: PageData;
</script>
<svelte:head><title>Operator tools - Relish</title></svelte:head>
<div class="workspace-page"><p class="workspace-kicker">OWNER / OPERATOR</p><h1>Operator tools</h1>
  <p class="workspace-intro">Review private understanding and measure the pilot. These screens are not part of the participant navigation.</p>
  <div class="workspace-tiles">
    {#if data.dorianReview}
      <a class="workspace-panel workspace-tile" href="/operator/living-understanding"><h2>My Living Understanding</h2><p>See what Dorian currently remembers about this account.</p></a>
      <a class="workspace-panel workspace-tile" href="/operator/dorian-foundation"><h2>Dorian conversation reviews</h2><p>Review suggested updates for future calls</p></a>
    {/if}
    <a class="workspace-panel workspace-tile" href="/general/admin/product-intelligence"><h2>Product intelligence</h2><p>Pilot journeys, conversion and return visits</p><span class="workspace-tile-action">Open →</span></a>
  </div>
</div>
