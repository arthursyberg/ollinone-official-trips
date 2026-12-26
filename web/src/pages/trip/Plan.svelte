<!-- What happens on each Day of a Trip, with a list of its Days beside it. -->
<script lang="ts">
  import { tick } from "svelte";
  import { Attempt } from "../../attempt.svelte.ts";
  import Problem from "../../parts/Problem.svelte";
  import { mayChange, MOST_DAYS } from "../../trip.svelte.ts";
  import DayList from "./DayList.svelte";
  import DayPlan from "./DayPlan.svelte";
  import type { TabProps } from "./tabs.ts";

  let { trip, open }: TabProps = $props();

  const changing = new Attempt();

  /** Puts a new Day in front of the one at `index`, or at the end. */
  function addDay(index: number) {
    const before = trip.days[index]?.id ?? null;
    void changing.make(() => open.change("POST", "/days", { before }));
  }

  function removeDay(index: number) {
    const day = trip.days[index]!;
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
        changing={mayChange(trip)}
        onaddbefore={() => addDay(i)}
        onaddafter={() => addDay(i + 1)}
        onremove={trip.days.length > 1 ? () => removeDay(i) : undefined}
      />
    {/each}
  </div>
</div>

<style>
  /* In sight wherever the page is scrolled to. */
  .problem {
    position: sticky;
    z-index: 1;
    top: 1rem;
  }

  .plan {
    display: grid;
    grid-template-columns: 14rem minmax(0, 1fr);
    gap: 2rem 3rem;
    align-items: start;
  }

  .days {
    display: grid;
    gap: 3rem;
  }

  @media (max-width: 52rem) {
    .plan {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
