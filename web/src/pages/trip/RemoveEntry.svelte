<!-- Asks whether someone means it, and removes an entry from the Journal. -->
<script lang="ts">
  import { creditOf, type Entry } from "../../journal.ts";
  import Confirm from "../../parts/Confirm.svelte";
  import type { OpenTrip } from "../../trip.svelte.ts";

  let { open, entry, onclose }: { open: OpenTrip; entry: Entry; onclose: (removed: boolean) => void } = $props();

  const what = $derived(entry.photo ? "photo" : "note");
  async function remove() {
    await open.change("DELETE", `/journal/${entry.id}`);
    onclose(true);
  }
</script>

<Confirm
  title="Remove this {what}?"
  verb="Remove"
  failure="The {what} wasn’t removed."
  onconfirm={remove}
  onclose={() => onclose(false)}
>
  <p>
    {#if !entry.mine}{creditOf(entry)} added it.{/if}
    It goes for everyone who sees this trip, and nobody can bring it back.
  </p>
</Confirm>
