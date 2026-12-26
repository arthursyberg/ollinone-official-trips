<!-- One Day of the plan. -->
<script lang="ts">
  import { long } from "../../dates.svelte.ts";
  import Menu from "../../parts/Menu.svelte";
  import { isMoment, type Day } from "../../trip.svelte.ts";
  import BookingRow from "./BookingRow.svelte";
  import type { Planner } from "./planner.svelte.ts";
  import Rows from "./Rows.svelte";
  import StopRow from "./StopRow.svelte";

  interface Props {
    day: Day;
    planner: Planner;
    onaddbefore: () => void;
    onaddafter: () => void;
    /** None for the only Day of a Trip, which stays. */
    onremove?: () => void;
  }
  let { day, planner, onaddbefore, onaddafter, onremove }: Props = $props();
</script>

<section aria-labelledby="day-{day.id}" data-day={day.id}>
  <header>
    <div>
      <!-- The keyboard gets here from the list of Days, and after a Day or a Stop goes. -->
      <h2 id="day-{day.id}" tabindex="-1">Day {day.number}</h2>
      {#if day.date}<p>{long(day.date)}</p>{/if}
    </div>
    {#if planner.allowed}<span>
        <Menu label="More for Day {day.number}">
          <button onclick={onaddbefore}>Add a day before</button>
          <button onclick={onaddafter}>Add a day after</button>
          {#if onremove}
            <button onclick={onremove}>
              <span>
                Remove Day {day.number}
                {#if !day.items.every(isMoment)}<span class="quiet stays">Its stops go to Ideas</span>{/if}
              </span>
            </button>
          {/if}
        </Menu>
      </span>{/if}
  </header>
  <Rows items={day.items} day={day.id} {planner} empty="Nothing planned yet">
    {#snippet row(item)}
      {#if isMoment(item)}
        <BookingRow moment={item} date={day.date} {planner} />
      {:else}
        <StopRow stop={item} {planner} />
      {/if}
    {/snippet}
  </Rows>
  {#if planner.allowed}
    <button class="soft" onclick={() => (planner.writing = { day: day.id })}>Add a stop</button>
  {/if}
</section>

<style>
  /* The space under a Day is still that Day, for a Stop that is dragged there. */
  section {
    padding-bottom: 3rem;
  }

  header,
  div {
    display: flex;
    align-items: center;
    gap: 0 1rem;
  }

  div {
    flex: 1;
    flex-wrap: wrap;
    min-width: 0;
  }

  h2,
  p {
    margin: 0;
  }

  h2 {
    scroll-margin-top: 1rem;
  }

  .stays {
    display: block;
    font-weight: 400;
  }
</style>
