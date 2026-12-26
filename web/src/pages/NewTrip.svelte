<!-- Makes a Trip, and opens it. -->
<script lang="ts">
  import { api } from "../api.ts";
  import { Attempt } from "../attempt.svelte.ts";
  import { reach } from "../dates.svelte.ts";
  import { Once, type Added } from "../once.svelte.ts";
  import Dialog from "../parts/Dialog.svelte";
  import Field from "../parts/Field.svelte";
  import Problem from "../parts/Problem.svelte";
  import { go } from "../router.svelte.ts";
  import { MOST_DAYS, type Trip } from "../trip.svelte.ts";

  let { open = $bindable() }: { open: boolean } = $props();

  let name = $state("");
  let days = $state("1");
  let startsOn = $state("");

  interface NewTrip {
    name: string;
    days: number;
    startsOn: string | null;
  }

  const once = new Once<NewTrip>();
  /** The id of the Trip, if it was there since an earlier try but as something else was typed. */
  let made = "";

  const making = new Attempt();
  const make = () =>
    making.make(async () => {
      const trip: NewTrip = { name, days: Number(days), startsOn: startsOn || null };
      if (!made) {
        const { id, as } = await once.add(trip, (trip, key) => api<Added>("POST", "/api/trips", trip, { key }));
        if (!as) return go(`/trips/${id}`);
        made = id;
      }
      await change(made, trip);
      go(`/trips/${made}`);
    });

  /** Makes a Trip what was typed by now, whatever of that an earlier try has done. */
  async function change(id: string, { name, days, startsOn }: NewTrip) {
    const path = `/api/trips/${id}`;
    const is = await api<Trip>("GET", path);
    if (is.name !== name.trim()) await api("PATCH", path, { name: { was: is.name, now: name } });
    if (is.startsOn !== startsOn) await api("PUT", `${path}/start`, { startsOn });
    for (let more = is.days.length; more < days; more++) await api("POST", `${path}/days`, { before: null });
    for (const { id } of is.days.slice(days).reverse()) await api("DELETE", `${path}/days/${id}`);
  }
</script>

<Dialog title="Plan a trip" bind:open onsubmit={make} typed={!!name} busy={making.busy}>
  {#if making.failed === "invalid"}
    <Problem>A trip needs a name, on one line.</Problem>
  {:else if making.failed && making.failed !== "signed_out"}
    <Problem retry={making.again}>Your trip wasn’t saved. What you typed is still here.</Problem>
  {/if}
  <Field
    label="Name"
    bind:value={name}
    required
    maxlength={80}
    autocomplete="off"
    hint="Such as “Maine” or “Japan, some day”"
  />
  <Field label="How many days" type="number" min={1} max={MOST_DAYS} required bind:value={days} />
  <Field label="Starts on" type="date" {...reach} bind:value={startsOn} hint="Leave it empty if you don’t know yet." />
  {#snippet actions()}<button type="submit" class="accent">Make this trip</button>{/snippet}
</Dialog>
