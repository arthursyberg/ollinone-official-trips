<!-- Asks whether someone means it, and removes a Postcard. -->
<script lang="ts">
  import Confirm from "../../parts/Confirm.svelte";
  import { fromWhom, type Postcard } from "../../postcards.ts";
  import type { OpenTrip } from "../../trip.svelte.ts";

  let { open, card, onclose }: { open: OpenTrip; card: Postcard; onclose: () => void } = $props();

  async function remove() {
    await open.change("DELETE", `/postcards/${card.id}`);
    onclose();
  }
</script>

<Confirm
  title="Remove this postcard?"
  verb="Remove"
  failure="The postcard wasn’t removed."
  onconfirm={remove}
  {onclose}
>
  <p>
    {#if !card.mine}It is {fromWhom(card)}.{/if}
    What is written on it goes for everyone who sees this trip, and nobody can bring it back. Its photos stay in the journal.
  </p>
</Confirm>
