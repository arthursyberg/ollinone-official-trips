<!-- Asks whether someone means it, and deletes a Booking. -->
<script lang="ts">
  import Confirm from "../../parts/Confirm.svelte";
  import type { Booking, OpenTrip } from "../../trip.svelte.ts";

  interface Props {
    open: OpenTrip;
    booking: Booking;
    onclose: () => void;
    ondeleted: () => void;
  }
  let { open, booking, onclose, ondeleted }: Props = $props();

  async function remove() {
    await open.change("DELETE", `/bookings/${booking.id}`);
    onclose();
    ondeleted();
  }
</script>

<Confirm
  title="Delete {booking.name}?"
  verb="Delete"
  failure="{booking.name} wasn’t deleted."
  onconfirm={remove}
  {onclose}
>
  <p>
    It goes from every day for everyone who sees this trip{booking.private?.files.length ? ", with its files" : ""}, and
    you can’t bring it back. This doesn’t cancel anything you booked.
  </p>
</Confirm>
