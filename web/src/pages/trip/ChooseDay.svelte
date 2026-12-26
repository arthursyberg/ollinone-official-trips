<!-- Asks which Day a Stop or an Idea goes to. -->
<script lang="ts">
  import { Attempt } from "../../attempt.svelte.ts";
  import { short, today } from "../../dates.svelte.ts";
  import Dialog from "../../parts/Dialog.svelte";
  import Field from "../../parts/Field.svelte";
  import Problem from "../../parts/Problem.svelte";
  import type { Stop } from "../../trip.svelte.ts";
  import type { Planner } from "./planner.svelte.ts";

  let { planner, stop }: { planner: Planner; stop: Stop } = $props();

  const from = $derived(planner.dayOf(stop));
  const days = $derived(planner.open.trip!.days.filter(({ id }) => id !== from));

  /** For a Stop the Day after its own, and for an Idea today, as far as there are such Days. */
  function likely(): string {
    const all = planner.open.trip!.days;
    const next = from ? all[all.findIndex(({ id }) => id === from) + 1] : all.find(({ date }) => date === today.date);
    return (next ?? days[0])?.id ?? "";
  }
  let day = $state(likely());

  const saving = new Attempt();
</script>

<Dialog
  title={from ? "Move to another day" : "Add to a day"}
  bind:open={() => true, () => (planner.choosing = undefined)}
  onsubmit={() => planner.send(stop, day, saving)}
>
  {#if saving.failed}<Problem retry={saving.again}>It didn’t move, because that wasn’t saved.</Problem>{/if}
  <p>{stop.name}</p>
  <Field label="Day" bind:value={day} required>
    {#each days as { id, number, date } (id)}
      <option value={id}>Day {number}{date ? `, ${short(date)}` : ""}</option>
    {/each}
  </Field>
  {#snippet actions()}
    <button type="submit" class="accent">{from ? "Move it" : "Add it"}</button>
  {/snippet}
</Dialog>

<style>
  p {
    font-weight: 700;
  }
</style>
