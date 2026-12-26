<!-- Sets, moves or drops the date a Trip starts on. -->
<script lang="ts">
  import { Attempt } from "../../attempt.svelte.ts";
  import { reach } from "../../dates.svelte.ts";
  import Dialog from "../../parts/Dialog.svelte";
  import Field from "../../parts/Field.svelte";
  import Problem from "../../parts/Problem.svelte";
  import type { TabProps } from "./tabs.ts";

  interface Props extends TabProps {
    shown: boolean;
    /** The date to start with, for a Trip that has none. */
    suggested?: string;
  }
  let { trip, open, shown = $bindable(), suggested = "" }: Props = $props();

  // svelte-ignore state_referenced_locally (someone else's change leaves alone what is typed here)
  const before = trip.startsOn;
  // svelte-ignore state_referenced_locally
  let startsOn = $state(before ?? suggested);

  const saving = new Attempt();
  const save = (startsOn: string | null) =>
    saving.make(async () => {
      await open.change("PUT", "/start", { startsOn });
      shown = false;
    });
</script>

<Dialog
  title={before ? "Move the trip" : "Set the start date"}
  bind:open={shown}
  onsubmit={() => save(startsOn)}
  busy={saving.busy}
>
  {#if saving.failed}<Problem retry={saving.again}>The date wasn’t saved.</Problem>{/if}
  <Field
    label="Starts on"
    type="date"
    required
    {...reach}
    bind:value={startsOn}
    hint="Every day moves with it.{trip.bookings.length ? ' Bookings stay on their own dates.' : ''}"
  />
  {#snippet actions()}
    {#if before}<button type="button" class="soft" onclick={() => save(null)}>No dates</button>{/if}
    <button type="submit" class="accent">Save</button>
  {/snippet}
</Dialog>
