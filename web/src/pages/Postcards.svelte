<!-- The Postcards of every Trip the User can see, the latest Trip first. -->
<script lang="ts">
  import { untrack } from "svelte";
  import { api } from "../api.ts";
  import { Attempt } from "../attempt.svelte.ts";
  import { clock, month } from "../dates.svelte.ts";
  import Empty from "../parts/Empty.svelte";
  import Loading from "../parts/Loading.svelte";
  import Page from "../parts/Page.svelte";
  import PostcardList from "../parts/PostcardList.svelte";
  import PostcardViewer from "../parts/PostcardViewer.svelte";
  import Problem from "../parts/Problem.svelte";
  import { fromWhom, shownFrom, type TripWithPostcards } from "../postcards.ts";
  import { daysInWords } from "../words.ts";

  let trips = $state.raw<TripWithPostcards[]>();
  const loading = new Attempt();
  $effect(() => {
    // Now, and again each day that the page stays open.
    void clock.date;
    untrack(() => loading.make(async () => (trips = await api<TripWithPostcards[]>("GET", "/api/postcards"))));
  });
  const shelves = $derived((trips ?? []).map((trip) => ({ trip, cards: shownFrom(trip, trip.postcards) })));

  let shown = $state<string>();
</script>

<Page title="Postcards">
  <h1 class="spoken">Postcards</h1>
  {#if loading.failed && !trips}
    <Problem retry={loading.again}>Your postcards couldn’t be loaded.</Problem>
  {:else if !trips}
    <Loading />
  {:else}
    {#each shelves as { trip, cards } (trip.id)}
      <section aria-labelledby="from-{trip.id}">
        <h2 id="from-{trip.id}">
          <a href="/trips/{trip.id}">{trip.name}{trip.startsOn ? `, ${month(trip.startsOn)}` : ""}</a>
        </h2>
        <PostcardList {cards} onopen={({ key }) => (shown = key)}>
          {#snippet caption(card)}
            <strong>{card.town.name}</strong>,
            <span class="quiet">
              {fromWhom(card) || (card.photos.length ? daysInWords(card.days).toLowerCase() : "no photos yet")}
            </span>
          {/snippet}
        </PostcardList>
      </section>
    {:else}
      <Empty title="No postcards yet">
        <p>
          Each town on a trip gets one by itself, from the first day you are there. A trip without dates has them at
          once.
        </p>
      </Empty>
    {/each}
  {/if}
</Page>

<PostcardViewer cards={shelves.flatMap(({ cards }) => cards)} bind:shown>
  {#snippet actions({ trip })}
    <a class="button soft" href="/trips/{trip.id}/postcards">Go to {trip.name}</a>
  {/snippet}
</PostcardViewer>

<style>
  section + section {
    margin-top: 3rem;
  }

  h2 a {
    display: inline-block;
    max-width: 100%;
    overflow-wrap: anywhere;
    text-decoration: none;
  }

  h2 a:hover {
    text-decoration: underline;
  }
</style>
