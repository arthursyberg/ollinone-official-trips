<!-- Asks whether someone means it, and deletes a Stop or an Idea. -->
<script lang="ts">
  import { Attempt } from "../../attempt.svelte.ts";
  import Dialog from "../../parts/Dialog.svelte";
  import Problem from "../../parts/Problem.svelte";
  import type { Stop } from "../../trip.svelte.ts";
  import type { Planner } from "./planner.svelte.ts";

  let { planner, stop }: { planner: Planner; stop: Stop } = $props();

  const deleting = new Attempt();
</script>

<Dialog
  title="Delete {stop.name}?"
  bind:open={() => true, () => (planner.deleting = undefined)}
  onsubmit={() => planner.remove(stop, deleting)}
  busy={deleting.busy}
>
  {#if deleting.failed}<Problem retry={deleting.again}>{stop.name} wasn’t deleted.</Problem>{/if}
  <p>It goes for everyone who sees this trip, and you can’t bring it back.</p>
  {#if planner.dayOf(stop)}<p>Notes and photos about it stay in the Journal, on the same day.</p>{/if}
  {#snippet actions()}
    <button type="button" class="soft" onclick={() => (planner.deleting = undefined)}>Keep it</button>
    <button type="submit" class="accent">Delete it</button>
  {/snippet}
</Dialog>
