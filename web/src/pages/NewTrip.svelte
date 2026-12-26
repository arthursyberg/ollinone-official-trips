<!-- Makes a Trip, and opens it. -->
<script lang="ts">
  import { api } from "../api.ts";
  import { Attempt } from "../attempt.svelte.ts";
  import { reach } from "../dates.svelte.ts";
  import Dialog from "../parts/Dialog.svelte";
  import Field from "../parts/Field.svelte";
  import Problem from "../parts/Problem.svelte";
  import { go } from "../router.svelte.ts";
  import { MOST_DAYS } from "../trip.svelte.ts";

  let { open = $bindable() }: { open: boolean } = $props();

  let name = $state("");
  let days = $state("1");
  let startsOn = $state("");

  const making = new Attempt();
  const make = () =>
    making.make(async () => {
      const trip = { name, days: Number(days), startsOn: startsOn || null };
      const { id } = await api<{ id: string }>("POST", "/api/trips", trip);
      go(`/trips/${id}`);
    });
</script>

<Dialog title="Plan a trip" bind:open onsubmit={make} typed={!!name}>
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
