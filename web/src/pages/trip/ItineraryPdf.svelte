<!-- Saves the plan as a PDF, for the whole Trip or some of its Days. Viewers may too. -->
<script lang="ts">
  import { api } from "../../api.ts";
  import { Attempt } from "../../attempt.svelte.ts";
  import { short } from "../../dates.svelte.ts";
  import Choices from "../../parts/Choices.svelte";
  import Dialog from "../../parts/Dialog.svelte";
  import Problem from "../../parts/Problem.svelte";
  import type { TabProps } from "./tabs.ts";

  let { trip, shown = $bindable() }: Pick<TabProps, "trip"> & { shown: boolean } = $props();

  let which = $state<"all" | "some">("all");
  let picked = $state<string[]>([]);
  /** Those that nobody removed meanwhile. */
  const days = $derived(trip.days.filter(({ id }) => picked.includes(id)).map(({ id }) => id));
  /** The server leaves them out of the Trip for whoever may not see them, and out of the PDF. */
  const confirmations = $derived(trip.bookings.some((booking) => booking.private?.confirmation));
  let withConfirmations = $state(true);

  /** In milliseconds. Others may be waiting for a PDF too. */
  const PATIENCE = 120_000;
  const making = new Attempt();
  const save = () =>
    making.make(async () => {
      const options = new URLSearchParams({ confirmations: `${confirmations && withConfirmations}` });
      if (which === "some") options.set("days", days.join());
      const pdf = await api<Blob>("GET", `/api/trips/${trip.id}/itinerary.pdf?${options}`, undefined, {
        patience: PATIENCE,
      });
      const address = URL.createObjectURL(pdf);
      Object.assign(document.createElement("a"), { href: address, download: `${trip.name}.pdf` }).click();
      // The browser may only just have begun to save it.
      setTimeout(() => URL.revokeObjectURL(address), 60_000);
      shown = false;
    });
</script>

<Dialog title="Itinerary PDF" bind:open={shown} onsubmit={save} busy={making.busy}>
  {#if making.failed === "itinerary_too_long"}
    <Problem>That’s too much for one PDF. Pick fewer days, and save the others in another one.</Problem>
  {:else if making.failed}
    <Problem retry={making.again}>The PDF couldn’t be made.</Problem>
  {/if}
  <p>Everything planned with times, addresses and notes, to carry where there’s no signal.</p>
  {#if trip.days.length > 1}
    <Choices label="Days" options={{ all: "The whole trip", some: "Some days" }} bind:value={which} />
    {#if which === "some"}
      <ul>
        {#each trip.days as day (day.id)}
          <li>
            <label class="check">
              <input type="checkbox" value={day.id} bind:group={picked} />
              <span>Day {day.number}{day.date ? `, ${short(day.date)}` : ""}</span>
            </label>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
  {#if confirmations}
    <label class="check">
      <input type="checkbox" bind:checked={withConfirmations} />
      <span>Include confirmation numbers</span>
    </label>
  {/if}
  {#snippet actions()}
    <button type="submit" class="accent" disabled={making.busy || (which === "some" && !days.length)}>
      {making.busy ? "Making the PDF…" : "Save the PDF"}
    </button>
  {/snippet}
</Dialog>

<style>
  ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 13rem), 1fr));
    margin: 0 0 1.1rem;
    padding: 0;
    list-style: none;
  }
</style>
