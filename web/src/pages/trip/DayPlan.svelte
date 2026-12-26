<!-- One Day of the plan. -->
<script lang="ts">
  import { long } from "../../dates.svelte.ts";
  import Menu from "../../parts/Menu.svelte";
  import type { Day } from "../../trip.svelte.ts";

  interface Props {
    day: Day;
    /** Whether the User may change the plan. */
    changing: boolean;
    onaddbefore: () => void;
    onaddafter: () => void;
    /** None for the only Day of a Trip, which stays. */
    onremove?: () => void;
  }
  let { day, changing, onaddbefore, onaddafter, onremove }: Props = $props();
</script>

<section aria-labelledby="day-{day.id}">
  <header>
    <!-- The keyboard gets here from the list of Days, and after a Day is removed. -->
    <h2 id="day-{day.id}" tabindex="-1">Day {day.number}</h2>
    {#if day.date}<p>{long(day.date)}</p>{/if}
    {#if changing}
      <span class="more">
        <Menu label="More for Day {day.number}">
          <button onclick={onaddbefore}>Add a day before</button>
          <button onclick={onaddafter}>Add a day after</button>
          {#if onremove}<button onclick={onremove}>Remove Day {day.number}</button>{/if}
        </Menu>
      </span>
    {/if}
  </header>
</section>

<style>
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 1rem;
  }

  h2,
  p {
    margin: 0;
  }

  h2 {
    scroll-margin-top: 1rem;
  }

  .more {
    margin-left: auto;
  }
</style>
