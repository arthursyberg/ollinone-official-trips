<!-- Asks whether someone means it, and removes a Postcard. -->
<script lang="ts">
  import { Attempt } from "../../attempt.svelte.ts";
  import Dialog from "../../parts/Dialog.svelte";
  import Problem from "../../parts/Problem.svelte";
  import { fromWhom, type Postcard } from "../../postcards.ts";
  import type { OpenTrip } from "../../trip.svelte.ts";

  let { open, card, onclose }: { open: OpenTrip; card: Postcard; onclose: () => void } = $props();

  const removing = new Attempt();
  const remove = () =>
    removing.make(async () => {
      await open.change("DELETE", `/postcards/${card.id}`);
      onclose();
    });
</script>

<Dialog title="Remove this postcard?" bind:open={() => true, onclose} onsubmit={remove} busy={removing.busy}>
  {#if removing.failed}<Problem retry={removing.again}>The postcard wasn’t removed.</Problem>{/if}
  <p>
    {#if !card.mine}It is {fromWhom(card)}.{/if}
    What is written on it goes for everyone who sees this trip, and nobody can bring it back. Its photos stay in the journal.
  </p>
  {#snippet actions()}
    <button type="button" class="soft" onclick={onclose}>Keep it</button>
    <button type="submit" class="accent">Remove it</button>
  {/snippet}
</Dialog>
