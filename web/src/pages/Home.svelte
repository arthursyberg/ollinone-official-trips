<!-- Every Trip the User can see, as cards. -->
<script lang="ts">
  import { untrack } from "svelte";
  import { api } from "../api.ts";
  import { Attempt } from "../attempt.svelte.ts";
  import { clock, dayAndMonth, month } from "../dates.svelte.ts";
  import { inLettersOf } from "../journal.ts";
  import Empty from "../parts/Empty.svelte";
  import Greetings from "../parts/Greetings.svelte";
  import Loading from "../parts/Loading.svelte";
  import Page from "../parts/Page.svelte";
  import Problem from "../parts/Problem.svelte";
  import { at, type Phase } from "../today.ts";
  import type { ListedTrip } from "../trip.svelte.ts";
  import NewTrip from "./NewTrip.svelte";

  let trips = $state<ListedTrip[]>();
  let planning = $state(false);

  const loading = new Attempt();
  $effect(() => {
    // Now, and again each day that the page stays open.
    void clock.date;
    untrack(() => loading.make(async () => (trips = await api<ListedTrip[]>("GET", "/api/trips"))));
  });

  const days = ({ days }: ListedTrip) => (days === 1 ? "1 day" : `${days} days`);
  const groups: { phase: Phase; title: string; about(trip: ListedTrip): string }[] = [
    {
      phase: "now",
      title: "Happening now",
      about: (trip) => {
        const { day, town } = at(trip);
        return `Day ${day} of ${trip.days}${town ? `, in ${town} today` : ""}`;
      },
    },
    {
      phase: "before",
      title: "Coming up",
      about: (trip) => `${trip.startsOn ? `Starts ${dayAndMonth(trip.startsOn)}` : "No dates yet"}, ${days(trip)}`,
    },
    { phase: "after", title: "Finished", about: (trip) => `${month(trip.startsOn!)}, ${days(trip)}` },
  ];

  /** The groups that have a Trip, each with the nearest to today first, and those without dates last. */
  const filled = $derived(
    groups
      .map((group) => {
        const order = group.phase === "after" ? -1 : 1;
        const found = (trips ?? [])
          .filter((trip) => at(trip).phase === group.phase)
          .sort((a, b) => order * (a.startsOn ?? "9999").localeCompare(b.startsOn ?? "9999"));
        return { ...group, found };
      })
      .filter(({ found }) => found.length),
  );
</script>

<Page title="Trips">
  {#snippet actions()}<button onclick={() => (planning = true)}>Plan a trip</button>{/snippet}

  <h1 class="spoken">Your trips</h1>
  {#if loading.failed && !trips}
    <Problem retry={loading.again}>Your trips couldn’t be loaded.</Problem>
  {:else if !trips}
    <Loading />
  {:else if !trips.length}
    <Empty title="No trips yet">
      <p>All it takes is a name. Dates can come later.</p>
    </Empty>
  {:else}
    {#each filled as { phase, title, about, found } (phase)}
      <section aria-labelledby={phase}>
        <h2 id={phase}>{title}</h2>
        <ul class="greetings">
          {#each found as trip (trip.id)}
            <li>
              <a href="/trips/{trip.id}">
                <!-- The name under it says it to screen readers. -->
                <div aria-hidden="true"><Greetings look={trip.look} name={trip.name} photos={inLettersOf(trip)} /></div>
                <strong>{trip.name}</strong>
              </a>
              <span class="quiet">{about(trip)}</span>
            </li>
          {/each}
        </ul>
      </section>
    {/each}
  {/if}
  {#if trips}<p class="deleted"><a href="/recently-deleted">Recently deleted</a></p>{/if}
</Page>

{#if planning}<NewTrip bind:open={planning} />{/if}

<style>
  section + section,
  .deleted {
    margin-top: 3rem;
  }

  .deleted a {
    display: inline-block;
    padding-block: 0.6rem;
  }

  li a {
    display: block;
    text-decoration: none;
  }

  strong {
    display: block;
    margin-top: 1.1rem;
    font-size: 1.15rem;
  }
</style>
