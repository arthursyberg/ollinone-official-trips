<!-- Something on a Day, for whoever is on the way: only what it is, when and where, with nothing to change it. -->
<script lang="ts">
  import { describe } from "../../booking.ts";
  import AddressLink from "../../parts/AddressLink.svelte";
  import CopyNumber from "../../parts/CopyNumber.svelte";
  import { isMoment, type Day, type Item, type Trip } from "../../trip.svelte.ts";

  let { trip, day, item }: { trip: Trip; day: Day; item: Item } = $props();

  const about = $derived(isMoment(item) ? describe(trip, item, day.date) : undefined);
  const night = $derived(isMoment(item) && item.moment === "night");
  const skipped = $derived(!isMoment(item) && item.skipped);
  /** Once a Day for each Booking, with whatever of it comes first. */
  const number = $derived(
    isMoment(item) && day.items.find((other) => isMoment(other) && other.booking === item.booking)?.id === item.id
      ? about!.booking.private?.confirmation
      : undefined,
  );
</script>

<div class={["row", { skipped }]}>
  <p class="time">
    {#if item.time}<time datetime={item.time}>{item.time}</time>{:else}{night ? "Night" : "Any time"}{/if}
  </p>
  <div class="what">
    {#if about}
      <h3><a href="/trips/{trip.id}/bookings#booking-{about.booking.id}">{about.title}</a></h3>
      {#if about.details}<p class="quiet">{about.details}</p>{/if}
    {:else if !isMoment(item)}
      <h3>{item.name}</h3>
      {#if skipped}<p class="mark">Skipped</p>{/if}
    {/if}
    {#if item.address}
      <AddressLink address={item.address} wide />
    {:else if item.town && !about?.zone}
      <p class="quiet">{item.town.name}</p>
    {/if}
    {#if number}<CopyNumber {number} dark />{/if}
    {#if !isMoment(item) && item.note}<p class="quiet note">{item.note}</p>{/if}
  </div>
</div>

<style>
  .row {
    display: flex;
    gap: 0.5rem 1rem;
  }

  p,
  h3 {
    margin: 0;
  }

  .time {
    flex: 0 0 4rem;
    color: var(--accent);
    font-size: 1.1rem;
    font-weight: 700;
    line-height: 1.45;
  }

  .what {
    flex: 1;
    min-width: 0;
  }

  .what > :global(.number) {
    margin-top: 0.4rem;
  }

  h3 a {
    text-decoration: none;
  }

  h3 a:hover {
    text-decoration: underline;
  }

  .note {
    white-space: pre-line;
  }

  .skipped h3 {
    text-decoration: line-through;
  }

  .mark {
    font-size: 0.95em;
    font-weight: 600;
  }
</style>
