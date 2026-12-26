<!-- Asks whether someone means it, and removes an entry from the Journal. -->
<script lang="ts">
  import { Attempt } from "../../attempt.svelte.ts";
  import { creditOf, type Entry } from "../../journal.ts";
  import Dialog from "../../parts/Dialog.svelte";
  import Problem from "../../parts/Problem.svelte";
  import type { OpenTrip } from "../../trip.svelte.ts";

  let { open, entry, onclose }: { open: OpenTrip; entry: Entry; onclose: (removed: boolean) => void } = $props();

  const what = $derived(entry.photo ? "photo" : "note");
  const removing = new Attempt();
  const remove = () =>
    removing.make(async () => {
      await open.change("DELETE", `/journal/${entry.id}`);
      onclose(true);
    });
</script>

<Dialog title="Remove this {what}?" bind:open={() => true, () => onclose(false)} onsubmit={remove} busy={removing.busy}>
  {#if removing.failed}<Problem retry={removing.again}>The {what} wasn’t removed.</Problem>{/if}
  <p>
    {#if !entry.mine}{creditOf(entry)} added it.{/if}
    It goes for everyone who sees this trip, and nobody can bring it back.
  </p>
  {#snippet actions()}
    <button type="button" class="soft" onclick={() => onclose(false)}>Keep it</button>
    <button type="submit" class="accent">Remove it</button>
  {/snippet}
</Dialog>
