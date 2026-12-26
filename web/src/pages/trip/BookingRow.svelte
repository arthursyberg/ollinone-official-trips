<!-- What of a Booking happens on a Day: its start, its end or a night of it. -->
<script lang="ts">
  import { clock, ends, kinds, nights, whoFor } from "../../booking.ts";
  import { daysBetween } from "../../dates.svelte.ts";
  import CopyNumber from "../../parts/CopyNumber.svelte";
  import type { Moment } from "../../trip.svelte.ts";
  import type { Planner } from "./planner.svelte.ts";
  import Where from "./Where.svelte";

  let { moment, date, planner }: { moment: Moment; date: string | null; planner: Planner } = $props();

  const trip = $derived(planner.open.trip!);
  const booking = $derived(trip.bookings.find(({ id }) => id === moment.booking)!);
  const night = $derived(moment.moment === "night");
  const starts = $derived(moment.moment === "start");
  /** Such as `, check in`. */
  const what = $derived(moment.moment === "night" ? undefined : ends[booking.kind]?.[moment.moment].toLowerCase());
  const zone = $derived(clock(booking, moment.town));
  const details = $derived.by(() => {
    if (night) return `Night ${daysBetween(booking.startsOn, date!) + 1} of ${nights(booking).split(" ")[0]}`;
    const about = booking.kind === "stay" ? (starts ? nights(booking) : undefined) : kinds[booking.kind];
    const all = [about, zone, starts ? whoFor(trip, booking) : undefined].filter(Boolean).join(", ");
    return all && all[0]!.toUpperCase() + all.slice(1);
  });
</script>

<div class="booking deep">
  <p class="time">
    {#if moment.time}<time datetime={moment.time}>{moment.time}</time>{:else}{night ? "Night" : "Any time"}{/if}
  </p>
  <div class="what">
    <h3>
      <a href="/trips/{trip.id}/bookings#booking-{booking.id}">{booking.name}{what ? `, ${what}` : ""}</a>
    </h3>
    {#if details}<p class="quiet">{details}</p>{/if}
    {#if !night}<Where stop={{ address: moment.address, town: zone ? null : moment.town }} />{/if}
    {#if booking.check && planner.allowed && !night}<p class="flag">Is this booking still right?</p>{/if}
  </div>
  {#if starts && booking.private?.confirmation}<CopyNumber number={booking.private.confirmation} />{/if}
</div>

<style>
  .booking {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 1rem;
    padding: 0.75rem 1rem;
    border-radius: var(--round);
  }

  p,
  h3 {
    margin: 0;
  }

  .time {
    flex: 0 0 4.25rem;
    color: var(--soft);
    font-size: 1.1rem;
    font-weight: 700;
    line-height: 1.4;
  }

  .what {
    flex: 1 1 8rem;
    min-width: 0;
  }

  .booking > :global(.number) {
    margin-left: auto;
  }

  h3 a {
    display: inline-block;
    max-width: 100%;
    text-decoration: none;
  }

  h3 a:hover {
    text-decoration: underline;
  }

  a:focus-visible {
    outline-color: var(--light);
    box-shadow: 0 0 0 2px var(--deep);
  }

  .flag {
    display: inline-block;
    margin-top: 0.25rem;
    padding: 0.1rem 0.6rem;
    border-radius: 0.3rem;
    background: #ffd98f;
    color: #3b2501;
    font-size: 0.95em;
    font-weight: 600;
  }
</style>
