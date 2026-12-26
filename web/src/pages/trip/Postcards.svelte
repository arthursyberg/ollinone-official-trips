<!-- The Postcards of a Trip, on a tab of their own. -->
<script lang="ts">
  import Empty from "../../parts/Empty.svelte";
  import type { TabProps } from "./tabs.ts";
  import TripPostcards from "./TripPostcards.svelte";

  let { trip, open }: TabProps = $props();
</script>

{#if trip.postcards.length}
  <h2 class="spoken">Postcards</h2>
{:else}
  <Empty title="No postcards yet">
    <p>
      {trip.startsOn
        ? "Each town on this trip gets one by itself, from the first day there."
        : "Once this trip has dates, each of its towns gets one by itself, from the first day there."}
    </p>
  </Empty>
{/if}
<!-- Also without any, as someone may be writing on the last one when it goes. -->
<TripPostcards {trip} {open} />
