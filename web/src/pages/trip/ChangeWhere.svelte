<!-- Sends photos somewhere else than Trips suggests, before they are added. -->
<script lang="ts">
  import type { AddingPhotos, Group } from "../../adding.svelte.ts";
  import AddressAndTown from "../../parts/AddressAndTown.svelte";
  import Dialog from "../../parts/Dialog.svelte";
  import type { Town } from "../../town.ts";
  import type { Trip } from "../../trip.svelte.ts";
  import WhereItGoes from "./WhereItGoes.svelte";

  let { trip, adding, group, onclose }: { trip: Trip; adding: AddingPhotos; group: Group; onclose: () => void } =
    $props();

  // svelte-ignore state_referenced_locally (only how it was when this opened counts)
  const { where, photos } = group;
  let day = $state(where.day);
  let stop = $state(where.stop ?? "");
  let town = $state.raw<Town | null | undefined>(where.town);
</script>

<Dialog
  title="Where {photos.length === 1 ? 'does this photo' : `do these ${photos.length} photos`} go?"
  bind:open={() => true, onclose}
  onsubmit={() => {
    adding.choose(photos, { day, stop: stop || null, town: town ?? null });
    onclose();
  }}
>
  <WhereItGoes {trip} bind:day bind:stop />
  <AddressAndTown trip={trip.id} bind:town />
  {#snippet actions()}<button type="submit" class="accent">Use this</button>{/snippet}
</Dialog>
