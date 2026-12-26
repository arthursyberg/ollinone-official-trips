<!-- A page with one message, for someone who isn't inside Trips. -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { outsideTrips } from "../look.ts";
  import Background from "./Background.svelte";

  let { title, children }: { title: string; children: Snippet } = $props();
</script>

<svelte:head><title>{title}</title></svelte:head>

<main>
  <Background background={outsideTrips.background} />
  <div>
    <h1>{title}</h1>
    {@render children()}
  </div>
</main>

<style>
  main {
    position: relative;
    display: grid;
    align-items: center;
    min-height: 100dvh;
    padding: 2rem var(--edge);
  }

  div {
    position: relative;
    max-width: 34rem;
    padding: clamp(1.25rem, 5vw, 2.5rem);
    background: var(--light);
    box-shadow: var(--shadow);
  }

  div > :global(:last-child) {
    margin-bottom: 0;
  }
</style>
