<!-- The part of a form that asks which Day a Journal entry is on, and which Stop it is about. -->
<script lang="ts">
  import { short } from "../../dates.svelte.ts";
  import Field from "../../parts/Field.svelte";
  import Problem from "../../parts/Problem.svelte";
  import { stopsOn, type Trip } from "../../trip.svelte.ts";

  interface Props {
    trip: Trip;
    /** The id of a Day. */
    day: string;
    /** The id of a Stop on it, or empty. */
    stop: string;
  }
  let { trip, day = $bindable(), stop = $bindable() }: Props = $props();

  const chosen = $derived(trip.days.find(({ id }) => id === day));
  const stops = $derived(chosen ? stopsOn(chosen) : []);
</script>

{#if !chosen}<Problem>Someone removed that day. Choose another one.</Problem>{/if}
<Field label="Day" bind:value={day} required onchange={() => (stop = "")}>
  {#each trip.days as { id, number, date } (id)}
    <option value={id}>Day {number}{date ? `, ${short(date)}` : ""}</option>
  {/each}
</Field>
{#if stops.length}
  <Field label="Stop" bind:value={stop}>
    <option value="">The whole day</option>
    {#each stops as { id, name } (id)}<option value={id}>{name}</option>{/each}
  </Field>
{/if}
