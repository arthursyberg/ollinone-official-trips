<!-- Writes a new Stop or Idea, or changes one. -->
<script lang="ts">
  import { Attempt } from "../../attempt.svelte.ts";
  import AddressAndTown from "../../parts/AddressAndTown.svelte";
  import Dialog from "../../parts/Dialog.svelte";
  import Field from "../../parts/Field.svelte";
  import Problem from "../../parts/Problem.svelte";
  import { MOST_STOPS, type Stop } from "../../trip.svelte.ts";
  import type { Town } from "../../town.ts";
  import type { Planner } from "./planner.svelte.ts";

  interface Props {
    planner: Planner;
    /** None to write a new one. */
    stop?: Stop;
    /** The id of the Day it is on or goes on, or `null` for the Ideas. */
    day: string | null;
  }
  let { planner, stop, day }: Props = $props();

  // svelte-ignore state_referenced_locally (someone else's change leaves alone what is typed here)
  const before = {
    name: stop?.name ?? "",
    time: stop?.time ?? "",
    note: stop?.note ?? "",
    address: stop?.address ?? "",
    town: stop?.town ?? null,
  };
  let name = $state(before.name);
  let time = $state(before.time);
  let note = $state(before.note);
  let address = $state(before.address);
  let town = $state<Town | null | undefined>(before.town);

  const title = $derived.by(() => {
    if (stop) return day ? "Edit this stop" : "Edit this idea";
    const number = planner.open.trip!.days.find(({ id }) => id === day)?.number;
    return number ? `Add a stop to Day ${number}` : "Add an idea";
  });

  /** Left out while the Town in the address isn't known yet, so that the server works it out. */
  const place = () => (town === undefined ? undefined : (town?.id ?? null));

  const saving = new Attempt();
  const save = () =>
    saving.make(async () => {
      if (stop) {
        // Only what was changed here, so that someone else's change to the rest stays.
        const changed = {
          name: name === before.name ? undefined : name,
          time: time === before.time ? undefined : time || null,
          note: note === before.note ? undefined : note,
          address: address === before.address ? undefined : address,
          town: town?.id === before.town?.id && address === before.address ? undefined : place(),
        };
        if (Object.values(changed).some((value) => value !== undefined))
          await planner.open.change("PATCH", `/stops/${stop.id}`, changed);
      } else {
        await planner.open.change("POST", "/stops", { day, name, time: time || null, note, address, town: place() });
      }
      planner.writing = undefined;
    });
</script>

<Dialog {title} bind:open={() => true, () => (planner.writing = undefined)} onsubmit={save}>
  {#if saving.failed === "invalid"}
    <Problem>It needs a name, on one line.</Problem>
  {:else if saving.failed === "too_many_stops"}
    <Problem>A trip can have {MOST_STOPS.toLocaleString("en-US")} stops and ideas at most.</Problem>
  {:else if saving.failed}
    <Problem retry={saving.again}>This wasn’t saved. What you typed is still here.</Problem>
  {/if}
  <Field label="Name" bind:value={name} required maxlength={120} autocomplete="off" />
  <Field label="Time" type="time" bind:value={time} hint="Leave it empty if any time will do." />
  <AddressAndTown trip={planner.open.trip!.id} bind:address bind:town />
  <Field label="Note" rows={3} maxlength={5000} bind:value={note} />
  {#snippet actions()}
    <button type="submit" class="accent">{stop ? "Save" : "Add it"}</button>
  {/snippet}
</Dialog>
