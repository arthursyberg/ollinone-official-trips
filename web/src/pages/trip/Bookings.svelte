<!-- Everything booked for a Trip, whether or not the Trip has a Day for it. -->
<script lang="ts">
  import { tick } from "svelte";
  import { short } from "../../dates.svelte.ts";
  import Empty from "../../parts/Empty.svelte";
  import { mayChange, type Booking } from "../../trip.svelte.ts";
  import { typed } from "../../typed.svelte.ts";
  import BookingCard from "./BookingCard.svelte";
  import BookingForm from "./BookingForm.svelte";
  import DeleteBooking from "./DeleteBooking.svelte";
  import StartDate from "./StartDate.svelte";
  import type { TabProps } from "./tabs.ts";

  let { trip, open }: TabProps = $props();

  let writing = $state<{ booking?: Booking }>();
  let deleting = $state<Booking>();
  let starting = $state(false);
  let title: HTMLElement;

  // The plan links to one Booking here.
  $effect(() => {
    const linked = location.hash.startsWith("#booking-") && document.getElementById(location.hash.slice(1));
    if (!linked) return;
    linked.scrollIntoView({ block: "center" });
    linked.focus({ preventScroll: true });
  });

  /** The card that had the focus is gone, so the keyboard goes on from the top. */
  async function deleted() {
    await tick();
    title.focus();
  }
</script>

<div class="page">
  <header>
    <h2 tabindex="-1" bind:this={title}>Bookings</h2>
    {#if mayChange(trip) && trip.bookings.length}
      <button class="accent" onclick={() => (writing = {})}>Add a booking</button>
    {/if}
  </header>

  {#if trip.bookings.length}
    {#if !trip.startsOn}
      <div class="warning waiting">
        <span>
          Bookings wait here until the trip has dates.
          {#if mayChange(trip)}The first one is on {short(trip.bookings[0]!.startsOn)}.{/if}
        </span>
        {#if mayChange(trip)}<button onclick={() => (starting = true)}>Set the start date</button>{/if}
      </div>
    {/if}
    <ul>
      {#each trip.bookings as booking (booking.id)}
        <li>
          <BookingCard
            {trip}
            {open}
            {booking}
            onedit={() => (writing = { booking })}
            ondelete={() => (deleting = booking)}
          />
        </li>
      {/each}
    </ul>
  {:else}
    <Empty title="Nothing booked yet">
      <p>Flights, trains, stays, cars, restaurants and tickets go here, and show on every day they touch.</p>
      {#if mayChange(trip)}<button class="accent" onclick={() => (writing = {})}>Add a booking</button>{/if}
    </Empty>
  {/if}
</div>

{#if writing && (mayChange(trip) || typed.any)}
  <BookingForm {open} booking={writing.booking} onclose={() => (writing = undefined)} />
{/if}
{#if mayChange(trip)}
  {#if deleting}
    <DeleteBooking {open} booking={deleting} onclose={() => (deleting = undefined)} ondeleted={deleted} />
  {/if}
{/if}
{#if starting && (mayChange(trip) || typed.any)}
  <StartDate {trip} {open} bind:shown={starting} suggested={trip.bookings[0]?.startsOn} />
{/if}

<style>
  .page {
    max-width: 64rem;
  }

  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
    margin-bottom: 1rem;
  }

  h2 {
    margin: 0;
  }

  .waiting {
    margin-bottom: 1.25rem;
    border-radius: var(--round);
  }

  ul {
    display: grid;
    gap: 1.25rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    min-width: 0;
  }
</style>
