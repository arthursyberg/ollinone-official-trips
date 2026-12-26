<!-- Says that something didn't work, next to where it was tried, and offers to try again. -->
<script lang="ts">
  import type { Snippet } from "svelte";

  let { children, retry }: { children: Snippet; retry?: () => void } = $props();
</script>

<div role="alert" class="warning">
  <span>{@render children()}</span>
  {#if retry}<button type="button" onclick={retry}>Try again</button>{/if}
</div>

<style>
  /* A long name in it breaks. */
  span {
    min-width: 0;
  }

  div {
    min-height: 3.75rem;
    margin-bottom: 1rem;
    border-radius: var(--round);
  }
</style>
