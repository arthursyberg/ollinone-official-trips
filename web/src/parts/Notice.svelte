<!-- A page with one message, for someone who isn't inside Trips. -->
<script lang="ts">
  import type { Snippet } from "svelte";

  let { title, children }: { title: string; children: Snippet } = $props();
</script>

<svelte:head><title>{title}</title></svelte:head>

<main>
  <h1>{title}</h1>
  {@render children()}
</main>

<style>
  main {
    display: grid;
    align-content: center;
    justify-items: start;
    min-height: 100dvh;
    max-width: 36rem;
  }
</style>
