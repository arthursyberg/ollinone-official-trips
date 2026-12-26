<!-- Asks the Owner whether they mean it, and deletes the Trip. -->
<script lang="ts">
  import { api, Refused } from "../../api.ts";
  import Confirm from "../../parts/Confirm.svelte";
  import { go } from "../../router.svelte.ts";
  import type { Trip } from "../../trip.svelte.ts";

  let { trip, onclose }: { trip: Trip; onclose: () => void } = $props();

  async function remove() {
    try {
      await api("DELETE", `/api/trips/${trip.id}`);
    } catch (error) {
      // It is deleted already, if only the answer to the last try got lost.
      if (!(error instanceof Refused && error.code === "not_found")) throw error;
    }
    go("/");
  }
</script>

<Confirm title="Delete {trip.name}?" verb="Delete" failure="The trip wasn’t deleted." onconfirm={remove} {onclose}>
  <p>
    Nobody will see this trip any more. You can bring it back for 30 days from “Recently deleted”, below your trips.
  </p>
</Confirm>
