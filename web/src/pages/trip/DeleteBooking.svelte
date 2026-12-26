<!-- Asks whether someone means it, and deletes a Booking. -->
<script lang="ts">
  import { Attempt } from "../../attempt.svelte.ts";
  import Dialog from "../../parts/Dialog.svelte";
  import Problem from "../../parts/Problem.svelte";
  import type { Booking, OpenTrip } from "../../trip.svelte.ts";

  interface Props {
    open: OpenTrip;
    booking: Booking;
    onclose: () => void;
    ondeleted: () => void;
  }
  let { open, booking, onclose, ondeleted }: Props = $props();

  const deleting = new Attempt();
  const remove = () =>
    deleting.make(async () => {
      await open.change("DELETE", `/bookings/${booking.id}`);
      onclose();
      ondeleted();
    });
</script>

<Dialog title="Delete {booking.name}?" bind:open={() => true, onclose} onsubmit={remove} busy={deleting.busy}>
  {#if deleting.failed}<Problem retry={deleting.again}>{booking.name} wasn’t deleted.</Problem>{/if}
  <p>
    It goes from every day for everyone who sees this trip{booking.private?.files.length ? ", with its files" : ""}, and
    you can’t bring it back. This doesn’t cancel anything you booked.
  </p>
  {#snippet actions()}
    <button type="button" class="soft" onclick={onclose}>Keep it</button>
    <button type="submit" class="accent">Delete it</button>
  {/snippet}
</Dialog>
