<!--
  How a Trip opens once it is over: the Route, and what was seen and written
  down day by day, under its name in letters as large as the page. Everything
  can still be changed.
-->
<script lang="ts">
  import { ends, kinds } from "../../booking.ts";
  import { short } from "../../dates.svelte.ts";
  import { me } from "../../me.svelte.ts";
  import Empty from "../../parts/Empty.svelte";
  import Icon from "../../parts/Icon.svelte";
  import RouteMap from "../../parts/RouteMap.svelte";
  import { go } from "../../router.svelte.ts";
  import { at } from "../../today.ts";
  import { mayChange } from "../../trip.svelte.ts";
  import { typed } from "../../typed.svelte.ts";
  import { count, inWords, monthsInWords } from "../../words.ts";
  import AddPhotos from "./AddPhotos.svelte";
  import ChooseLetters from "./ChooseLetters.svelte";
  import Entries from "./Entries.svelte";
  import TripPostcards from "./TripPostcards.svelte";
  import type { ScreenProps } from "./tabs.ts";

  let { trip, open, actions }: ScreenProps = $props();

  const over = $derived(at(trip).phase === "after");
  /** Whoever changes the dates meanwhile takes nobody off what they are typing here. */
  let shown = $state(false);
  $effect.pre(() => {
    if (over || !typed.any) shown = over;
  });
  const cards = $derived(trip.postcards);
  const towns = $derived(trip.route.towns.map(({ town }) => town.name));

  /** Such as `Six days in September with Nora and Theo`. */
  const summary = $derived.by(() => {
    const names = (trip.travelers ?? []).map(({ username }) => username);
    // To who went alone, their own name says nothing.
    const alone = names.length === 1 && names[0] === me.username;
    const [first, last] = [trip.days[0]?.date, trip.days.at(-1)?.date];
    return [
      count(trip.days.length, "day"),
      first && last ? monthsInWords(first, last) : "",
      names.length && !alone ? `with ${inWords(names)}` : "",
    ]
      .filter(Boolean)
      .join(" ");
  });

  let entries = $state<ReturnType<typeof Entries>>();
</script>

{#if shown}
  <div class="keepsake">
    <div class="journey">
      <h2>{summary}</h2>
      {#if towns.length}
        <a href="/trips/{trip.id}/map" class="map photo">
          <RouteMap route={trip.route} label="Map of the route through {inWords(towns)}" still />
        </a>
      {/if}
    </div>

    <div class="story">
      <section class={{ postcards: cards.length }}>
        {#if cards.length}
          <h2>
            {count(new Set(cards.map(({ town }) => town.id)).size, "town")}, {count(
              cards.length,
              "postcard",
            ).toLowerCase()}
          </h2>
        {/if}
        <TripPostcards {trip} {open} small />
      </section>
      <Entries {trip} {open} stops bind:this={entries}>
        {#snippet empty()}
          <Empty title="Nothing written down yet">
            <p>
              {mayChange(trip)
                ? "Late photos and notes still fit. Add some, and everyone on this trip can look back on it."
                : "Notes and photos will be here once someone adds them."}
            </p>
          </Empty>
        {/snippet}
      </Entries>
      {#if trip.bookings.length}
        <details>
          <summary>{count(trip.bookings.length, "booking")} <Icon name="down" /></summary>
          <ul class="rows">
            {#each trip.bookings as { id, kind, name, startsOn, endsOn } (id)}
              <li>
                <a href="/trips/{trip.id}/bookings#booking-{id}">{name}</a>
                <p class="quiet">
                  {kinds[kind]}, {short(startsOn)}{ends[kind] && endsOn && endsOn !== startsOn
                    ? ` to ${short(endsOn)}`
                    : ""}
                </p>
              </li>
            {/each}
          </ul>
        </details>
      {/if}
    </div>

    <div class="change">
      {#if mayChange(trip)}
        <div class="buttons add">
          <button onclick={() => entries!.write()}>Add a note</button>
          <AddPhotos adding={open.adding} onpicked={() => go(`/trips/${trip.id}/journal`)} />
        </div>
      {/if}
      <div class="buttons">
        {#if mayChange(trip)}<ChooseLetters {trip} {open} />{/if}
        {@render actions()}
      </div>
    </div>
  </div>
{:else}
  <Empty title="This trip isn’t over yet"><p><a href="/trips/{trip.id}/plan">See the plan</a></p></Empty>
{/if}

<style>
  .keepsake {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 2.5rem;
  }

  .journey h2 {
    font: 600 1.35rem / 1.35 var(--text);
  }

  .map {
    height: 17.5rem;
    border-color: var(--light);
    rotate: -2deg;
  }

  /* What is added most stands out, and the rest leaves the page to the story. */
  .change > .buttons > :global(button) {
    border-color: color-mix(in srgb, var(--light) 45%, var(--deep));
    background: transparent;
    color: var(--light);
  }

  .change .add {
    margin-bottom: 0.6rem;
  }

  .change > .add > :global(button) {
    border-color: transparent;
    background: var(--soft);
    color: var(--deep);
  }

  .postcards {
    margin-bottom: 2rem;
    padding-bottom: 2rem;
    border-bottom: 2px solid var(--second);
  }

  details {
    margin-top: 2.5rem;
    border-top: 2px solid var(--second);
  }

  summary {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 1rem 0;
    font-size: 1.1rem;
    font-weight: 600;
    cursor: pointer;
  }

  [open] summary :global(svg) {
    rotate: 180deg;
  }

  .rows p {
    margin: 0;
  }

  @media (min-width: 60rem) {
    .keepsake {
      grid-template-columns: minmax(0, 1fr) minmax(0, 2.8fr);
      grid-template-rows: auto 1fr;
      column-gap: 3rem;
    }

    .story {
      grid-column: 2;
      grid-row: 1 / span 2;
    }
  }
</style>
