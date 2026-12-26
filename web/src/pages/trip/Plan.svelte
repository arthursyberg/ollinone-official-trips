<!-- What happens on each Day of a Trip, between a list of its Days and the Ideas. -->
<script lang="ts">
  import { tick } from "svelte";
  import { Attempt } from "../../attempt.svelte.ts";
  import Problem from "../../parts/Problem.svelte";
  import { isMoment, MOST_DAYS } from "../../trip.svelte.ts";
  import { typed } from "../../typed.svelte.ts";
  import DayList from "./DayList.svelte";
  import ChooseDay from "./ChooseDay.svelte";
  import DayPlan from "./DayPlan.svelte";
  import DeleteStop from "./DeleteStop.svelte";
  import Ideas from "./Ideas.svelte";
  import { Planner } from "./planner.svelte.ts";
  import StopForm from "./StopForm.svelte";
  import type { TabProps } from "./tabs.ts";

  let { trip, open }: TabProps = $props();

  const changing = new Attempt();
  // svelte-ignore state_referenced_locally (it stays the same for as long as the page is open)
  const planner = new Planner(open, changing);
  const writing = $derived(planner.writing);

  /** Puts a new Day in front of the one at `index`, or at the end. */
  function addDay(index: number) {
    const before = trip.days[index]?.id ?? null;
    void changing.make(() => open.change("POST", "/days", { before }));
  }

  /** The Day that someone last tried to remove. */
  let removing = $state("");
  const kept = $derived(trip.days.find(({ id }) => id === removing));
  /** What is in the way of that. */
  const booked = $derived(
    trip.bookings
      .filter(({ id }) => kept?.items.some((item) => isMoment(item) && item.booking === id))
      .map(({ name }) => name),
  );

  function removeDay(index: number) {
    const day = trip.days[index]!;
    removing = day.id;
    void changing.make(async () => {
      await open.change("DELETE", `/days/${day.id}`);
      // The button that did it is gone, so the keyboard goes on from the nearest Day.
      await tick();
      const nearest = trip.days[Math.min(index, trip.days.length - 1)]!;
      document.getElementById(`day-${nearest.id}`)?.focus();
    });
  }
</script>

{#if changing.failed}
  <div class="problem">
    {#if changing.failed === "too_many_days"}
      <Problem>A trip can have {MOST_DAYS} days at most.</Problem>
    {:else if changing.failed === "has_bookings" && kept && booked.length}
      <Problem>
        Day {kept.number} can’t be removed while {new Intl.ListFormat("en-GB").format(booked)}
        {booked.length === 1 ? "is" : "are"} on it. Give {booked.length === 1 ? "that booking" : "those bookings"} other dates,
        or delete {booked.length === 1 ? "it" : "them"}, in <a href="/trips/{trip.id}/bookings">Bookings</a>.
      </Problem>
    {:else}
      <Problem retry={changing.again}>That change wasn’t saved.</Problem>
    {/if}
  </div>
{/if}

<div class="plan">
  <DayList {trip} {open} onadd={() => addDay(trip.days.length)} />
  <div class="days">
    {#each trip.days as day, i (day.id)}
      <DayPlan
        {day}
        {planner}
        onaddbefore={() => addDay(i)}
        onaddafter={() => addDay(i + 1)}
        onremove={trip.days.length > 1 ? () => removeDay(i) : undefined}
      />
    {/each}
  </div>
  <div class="ideas"><Ideas ideas={trip.ideas} {planner} /></div>
</div>

<p class="spoken" role="status">{planner.said}</p>
{#if planner.held}
  <p class="held" style:left="{planner.held.x}px" style:top="{planner.held.y}px">{planner.held.stop.name}</p>
{/if}

{#if writing && (planner.allowed || typed.any)}
  {#if "stop" in writing}
    <StopForm {planner} stop={writing.stop} day={planner.dayOf(writing.stop)} />
  {:else}
    <StopForm {planner} day={writing.day} />
  {/if}
{/if}
{#if planner.choosing && planner.allowed}<ChooseDay {planner} stop={planner.choosing} />{/if}
{#if planner.deleting && planner.allowed}<DeleteStop {planner} stop={planner.deleting} />{/if}

<style>
  /* In sight wherever the page is scrolled to. */
  .problem {
    position: sticky;
    z-index: 1;
    top: 1rem;
  }

  .plan {
    display: grid;
    grid-template-columns: 14rem minmax(0, 1fr) 22rem;
    gap: 2rem 3rem;
    align-items: start;
  }

  /* Beside the plan however far down that goes. */
  .ideas {
    position: sticky;
    top: 1rem;
    overflow-y: auto;
    max-height: calc(100dvh - 2rem);
    border-radius: 0.6rem;
  }

  /* What is being dragged, beside the finger that would hide it. */
  .held {
    position: fixed;
    z-index: 2;
    max-width: 16rem;
    padding: 0.6rem 1rem;
    border-radius: var(--round);
    background: var(--deep);
    color: var(--light);
    box-shadow: var(--shadow);
    font-weight: 700;
    pointer-events: none;
    transform: translate(calc(-100% - 1.5rem), -50%);
  }

  @media (max-width: 76rem) {
    .plan {
      grid-template-columns: 14rem minmax(0, 1fr);
    }

    .ideas {
      position: static;
      grid-column: 2;
      max-height: none;
    }
  }

  @media (max-width: 52rem) {
    .plan {
      grid-template-columns: minmax(0, 1fr);
    }

    .ideas {
      grid-column: 1;
    }
  }
</style>
