<!-- The Trips the User deleted and can still bring back. -->
<script lang="ts">
  import { api, Refused } from "../api.ts";
  import { Attempt } from "../attempt.svelte.ts";
  import { dateOf, dayAndMonth } from "../dates.svelte.ts";
  import Busy from "../parts/Busy.svelte";
  import Empty from "../parts/Empty.svelte";
  import Greetings from "../parts/Greetings.svelte";
  import Loading from "../parts/Loading.svelte";
  import Page from "../parts/Page.svelte";
  import Problem from "../parts/Problem.svelte";
  import { go } from "../router.svelte.ts";
  import type { Trip } from "../trip.svelte.ts";

  /** With the moment until which it can be brought back. */
  type DeletedTrip = Pick<Trip, "id" | "name" | "look"> & { goneAt: string };

  let trips = $state<DeletedTrip[]>();
  /** Someone tried to bring back a Trip after its time was up. */
  let late = $state(false);

  const loading = new Attempt();
  const load = () => loading.make(async () => (trips = await api<DeletedTrip[]>("GET", "/api/recently-deleted")));
  void load();

  const restoring = new Attempt();
  const bringBack = ({ id }: DeletedTrip) =>
    restoring.make(async () => {
      late = false;
      try {
        await api("POST", `/api/recently-deleted/${id}/restore`);
        go(`/trips/${id}`);
      } catch (error) {
        if (!(error instanceof Refused && error.code === "not_found")) throw error;
        late = true;
        await load();
      }
    });
</script>

<Page title="Recently deleted">
  <h1>Recently deleted</h1>
  {#if restoring.failed}<Problem retry={restoring.again}>The trip wasn’t brought back.</Problem>{/if}
  <Busy busy={restoring.busy} />
  {#if late}<Problem>That trip can’t be brought back any more.</Problem>{/if}
  {#if loading.failed}
    <Problem retry={loading.again}>Your deleted trips couldn’t be loaded.</Problem>
  {:else if !trips}
    <Loading />
  {:else if !trips.length}
    <Empty title="No deleted trips">
      <p>A trip you delete stays here for 30 days, in case you want it back.</p>
    </Empty>
  {:else}
    <p>Only you see these trips. Bring one back, and everyone it was shared with sees it again.</p>
    <ul class="greetings">
      {#each trips as trip (trip.id)}
        <li>
          <!-- The name under it says it to screen readers. -->
          <div aria-hidden="true"><Greetings look={trip.look} name={trip.name} /></div>
          <strong>{trip.name}</strong>
          <p class="quiet">You can bring it back until {dayAndMonth(dateOf(new Date(trip.goneAt)))}.</p>
          <button onclick={() => bringBack(trip)}>Bring back <span class="spoken">{trip.name}</span></button>
        </li>
      {/each}
    </ul>
  {/if}
</Page>

<style>
  strong {
    display: block;
    margin-top: 1.1rem;
    font-size: 1.15rem;
  }
</style>
