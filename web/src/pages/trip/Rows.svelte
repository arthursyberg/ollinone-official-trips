<!-- What is on a Day, or the Ideas, in order, with a line where a dragged Stop would go. -->
<script lang="ts" generics="Shown extends Item">
  import type { Snippet } from "svelte";
  import { isMoment, type Item } from "../../trip.svelte.ts";
  import type { Planner } from "./planner.svelte.ts";

  interface Props {
    items: Shown[];
    /** The Day's id, or `null` for the Ideas. */
    day: string | null;
    planner: Planner;
    row: Snippet<[Shown]>;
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
        <li
          data-stop={isMoment(item) && item.moment === "night" ? undefined : item.id}
          class={{
            before: landing === item.id,
            held: planner.held?.stop.id === item.id,
            booked: isMoment(item),
          }}
        >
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

  /* It has a box of its own, so it needs no line. */
  .booked {
    padding-block: 0.4rem;
    border-bottom: 0;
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
