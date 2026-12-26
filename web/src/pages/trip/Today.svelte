<!-- The Day that is today, for whoever is on the way, with a glimpse of tomorrow. -->
<script lang="ts">
  import { long } from "../../dates.svelte.ts";
  import Empty from "../../parts/Empty.svelte";
  import Icon from "../../parts/Icon.svelte";
  import { go } from "../../router.svelte.ts";
  import { at } from "../../today.ts";
  import { isMoment, mayChange, stopsOn, type Day } from "../../trip.svelte.ts";
  import { typed } from "../../typed.svelte.ts";
  import AddPhotos from "./AddPhotos.svelte";
  import EntryForm from "./EntryForm.svelte";
  import type { TabProps } from "./tabs.ts";
  import TodayRow from "./TodayRow.svelte";

  let { trip, open }: TabProps = $props();

  const now = $derived(at(trip));
  const day = $derived(trip.days.find(({ number }) => number === now.day));
  const tomorrow = $derived(day && trip.days[day.number]);

  const count = (number: number, what: string) => (number ? [`${number} ${what}${number === 1 ? "" : "s"}`] : []);

  /** Such as `3 stops and 1 booking in Camden, from 07:30`, which is enough to set the alarm. */
  function glimpse(day: Day): string {
    const items = day.items.filter((item) => isMoment(item) || !item.skipped);
    const booked = items.filter(isMoment).filter(({ moment }) => moment !== "night");
    const what = [
      ...count(stopsOn(day).filter(({ skipped }) => !skipped).length, "stop"),
      ...count(new Set(booked.map(({ booking }) => booking)).size, "booking"),
    ];
    const towns = [...new Set(items.flatMap(({ town }) => town?.name ?? []))];
    const from = items.find(({ time }) => time)?.time;
    return [
      what.join(" and ") || "Nothing planned yet",
      what.length && towns.length && towns.length < 3 ? ` in ${towns.join(" and ")}` : "",
      from ? `, from ${from}` : "",
    ].join("");
  }

  // On a large screen there is room for tomorrow beside today.
  const roomy = matchMedia("(min-width: 60rem)").matches;

  let writing = $state(false);
  let added = $state(false);
</script>

{#snippet rows(day: Day)}
  <ol class="rows">
    {#each day.items as item (item.id)}<li><TodayRow {trip} {day} {item} /></li>{/each}
  </ol>
{/snippet}

{#if day}
  <div class="today">
    <section aria-labelledby="today">
      <h2 id="today">Day {day.number}, {long(day.date!)}</h2>
      <p class="quiet">{trip.name}</p>
      {#if day.items.length}
        {@render rows(day)}
      {:else}
        <p class="nothing">Nothing planned for today. <a href="/trips/{trip.id}/plan">See the plan</a></p>
      {/if}
    </section>
    <div class="beside">
      {#if mayChange(trip)}
        <!-- The one for the Town's Postcard goes first, in `accent` and as wide as both. -->
        <div class="buttons add">
          <button class="soft" onclick={() => ([writing, added] = [true, false])}>Add a note</button>
          <AddPhotos adding={open.adding} onpicked={() => go(`/trips/${trip.id}/journal`)} />
        </div>
        <p class="added" role="status">
          {#if added}Added to the journal. <a href="/trips/{trip.id}/journal">Have a look</a>{/if}
        </p>
      {/if}
      {#if tomorrow}
        <!-- Anew each day, so that it is closed again on a phone. -->
        {#key tomorrow.id}
          <details class="panel" open={roomy}>
            <summary>
              <span class="glimpse">
                <strong>Tomorrow, Day {tomorrow.number}</strong> <span>{glimpse(tomorrow)}</span>
              </span>
              <Icon name="down" />
            </summary>
            {@render rows(tomorrow)}
          </details>
        {/key}
      {/if}
    </div>
  </div>
{:else}
  <Empty title={now.phase === "after" ? "This trip is over" : "This trip hasn’t started yet"}>
    {#if now.phase === "after"}
      <p><a href="/trips/{trip.id}/keepsake">Look back on it</a></p>
    {:else}
      <p><a href="/trips/{trip.id}/plan">See the plan</a></p>
    {/if}
  </Empty>
{/if}

{#if writing && (mayChange(trip) || typed.any)}
  <EntryForm {open} load={async () => {}} onclose={(saved) => ([writing, added] = [false, saved])} />
{/if}

<style>
  .today {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1.5rem 4rem;
    align-items: start;
  }

  h2,
  p {
    margin: 0;
  }

  h2 {
    font: 700 1.25rem / 1.35 var(--text);
  }

  .nothing {
    padding-block: 1.25rem;
  }

  .add > :global(button) {
    flex: 1;
    background: var(--soft);
    color: var(--deep);
  }

  .added:not(:empty) {
    padding-top: 0.6rem;
  }

  details {
    margin-top: 1rem;
  }

  summary {
    display: flex;
    align-items: center;
    gap: 1rem;
    margin: -1.25rem;
    padding: 1.25rem;
    cursor: pointer;
  }

  .glimpse {
    display: flex;
    flex: 1;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 0 1rem;
  }

  [open] summary :global(svg) {
    transform: rotate(180deg);
  }

  details .rows {
    margin-top: 1rem;
  }

  @media (min-width: 60rem) {
    .today {
      grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
    }
  }
</style>
