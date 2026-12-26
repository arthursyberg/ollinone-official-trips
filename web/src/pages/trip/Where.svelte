<!-- Where something on a Day is: its address, which opens in a map, and its Town. -->
<script lang="ts">
  import AddressLink from "../../parts/AddressLink.svelte";
  import type { Stop } from "../../trip.svelte.ts";

  let { stop }: { stop: Pick<Stop, "address" | "town"> } = $props();
</script>

{#if stop.town}<p class="quiet">{stop.town.name}</p>{/if}
{#if stop.address}<AddressLink address={stop.address} />{/if}

<style>
  p {
    margin: 0;
  }
</style>
