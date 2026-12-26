<!-- Asks the Owner whether they mean it, and deletes the Trip. -->
<script lang="ts">
  import { api, Refused } from "../../api.ts";
  import { Attempt } from "../../attempt.svelte.ts";
  import Dialog from "../../parts/Dialog.svelte";
  import Problem from "../../parts/Problem.svelte";
  import { go } from "../../router.svelte.ts";
  import type { Trip } from "../../trip.svelte.ts";

  let { trip, shown = $bindable() }: { trip: Trip; shown: boolean } = $props();

  const deleting = new Attempt();
  const remove = () =>
    deleting.make(async () => {
      try {
        await api("DELETE", `/api/trips/${trip.id}`);
      } catch (error) {
        // It is deleted already, if only the answer to the last try got lost.
        if (!(error instanceof Refused && error.code === "not_found")) throw error;
      }
      go("/");
    });
</script>

<Dialog title="Delete {trip.name}?" bind:open={shown} onsubmit={remove} busy={deleting.busy}>
  {#if deleting.failed}<Problem retry={deleting.again}>The trip wasn’t deleted.</Problem>{/if}
  <p>
    Nobody will see this trip any more. You can bring it back for 30 days from “Recently deleted”, below your trips.
  </p>
  {#snippet actions()}
    <button type="button" class="soft" onclick={() => (shown = false)}>Keep it</button>
    <button type="submit" class="accent">Delete it</button>
  {/snippet}
</Dialog>
