<!-- Asks whether someone means it, and deletes a Stop or an Idea. -->
<script lang="ts">
  import Confirm from "../../parts/Confirm.svelte";
  import type { Stop } from "../../trip.svelte.ts";
  import type { Planner } from "./planner.svelte.ts";

  let { planner, stop }: { planner: Planner; stop: Stop } = $props();
</script>

<Confirm
  title="Delete {stop.name}?"
  verb="Delete"
  failure="{stop.name} wasn’t deleted."
  onconfirm={() => planner.remove(stop)}
  onclose={() => (planner.deleting = undefined)}
>
  <p>It goes for everyone who sees this trip, and you can’t bring it back.</p>
  {#if planner.dayOf(stop)}<p>Notes and photos about it stay in the Journal, on the same day.</p>{/if}
</Confirm>
