<!-- What is on a Day, or the Ideas, in order, with a line where a dragged Stop would go. -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import type { Stop } from "../../trip.svelte.ts";
  import type { Planner } from "./planner.svelte.ts";

  interface Props {
    items: Stop[];
    /** The Day's id, or `null` for the Ideas. */
    day: string | null;
    planner: Planner;
    row: Snippet<[Stop]>;
    /** Said while there is nothing. */
    empty: string;
  }
  let { items, day, planner, row, empty }: Props = $props();

  const landing = $derived(planner.landing(day));
</script>

<div class={{ end: landing === "end" }}>
  {#if items.length}
    <ol class="rows">
      {#each items as item (item.id)}
        <li data-stop={item.id} class={{ before: landing === item.id, held: planner.held?.stop.id === item.id }}>
          {@render row(item)}
        </li>
      {/each}
    </ol>
  {:else}
    <p class="quiet">{empty}</p>
  {/if}
</div>

<style>
  div {
    position: relative;
    margin-bottom: 1rem;
  }

  p {
    margin: 0;
    padding: 0.75rem 0;
  }

  li {
    position: relative;
  }

  .held {
    opacity: 0.45;
  }

  .before::before,
  .end::after {
    content: "";
    position: absolute;
    right: 0;
    left: 0;
    height: 0.3rem;
    border-radius: 1rem;
    background: var(--accent);
  }

  .before::before {
    top: -0.2rem;
  }

  .end::after {
    bottom: -0.1rem;
  }
</style>
