<!-- One Trip: its name, its buttons, and the tab that is open. -->
<script lang="ts">
  import Loading from "../parts/Loading.svelte";
  import Page from "../parts/Page.svelte";
  import Problem from "../parts/Problem.svelte";
  import type { Params } from "../router.svelte.ts";
  import { mayChange, OpenTrip } from "../trip.svelte.ts";
  import { typed } from "../typed.svelte.ts";
  import NotFound from "./NotFound.svelte";
  import ChangeLook from "./trip/ChangeLook.svelte";
  import ItineraryPdf from "./trip/ItineraryPdf.svelte";
  import People from "./trip/People.svelte";
  import DeleteTrip from "./trip/DeleteTrip.svelte";
  import RenameTrip from "./trip/RenameTrip.svelte";
  import { tabs } from "./trip/tabs.ts";

  let { params }: { params: Params } = $props();

  // App.svelte makes this page anew for another Trip, and keeps it from tab to tab.
  // svelte-ignore state_referenced_locally
  const open = new OpenTrip(params.trip!);
  $effect(() => open.follow());
  const trip = $derived(open.trip);
  const tab = $derived(tabs.find(({ path }) => path === (params.tab ?? "")));
  const links = $derived(
    tabs.map(({ path, label }) => ({ href: `/trips/${params.trip}${path && `/${path}`}`, label })),
  );

  const { adding } = open;
  // Photos that aren't in the Journal yet would be lost with the page.
  typed.hold(() => adding.any && !open.gone && !!trip && mayChange(trip));

  let choosingLook = $state(false);
  let renaming = $state(false);
  let showingPeople = $state(false);
  let deleting = $state(false);
  let printing = $state(false);
</script>

<svelte:window
  onbeforeunload={(event) => {
    if (adding.any) event.preventDefault();
  }}
/>

{#if !tab || (open.gone && !trip)}
  <NotFound />
{:else if open.gone && !typed.any}
  <NotFound title="This trip is gone" />
{:else if trip}
  <Page title={trip.name} look={trip.look} name={trip.name} tabs={links.length > 1 ? links : undefined}>
    {#snippet actions()}
      {#if mayChange(trip)}
        <button onclick={() => (showingPeople = true)}>{trip.role === "owner" ? "Share" : "Who’s going"}</button>
        <button onclick={() => (renaming = true)}>Rename</button>
        <button onclick={() => (choosingLook = true)}>Change the look</button>
      {/if}
      <button onclick={() => (printing = true)}>Itinerary PDF</button>
      {#if trip.role === "owner"}<button onclick={() => (deleting = true)}>Delete</button>{/if}
    {/snippet}
    {#if open.refused}
      <Problem>That wasn’t saved, because you can only look at this trip now.</Problem>
    {/if}
    {#if open.unanswered}
      <Problem retry={open.load}>This may not be the latest, because Trips couldn’t ask for it.</Problem>
    {/if}
    <tab.Screen {trip} {open} />
  </Page>
  {#if mayChange(trip)}
    {#if choosingLook}<ChangeLook {trip} {open} bind:shown={choosingLook} />{/if}
    {#if showingPeople}<People {trip} {open} bind:shown={showingPeople} />{/if}
  {/if}
  {#if renaming && (mayChange(trip) || typed.any)}<RenameTrip {trip} {open} bind:shown={renaming} />{/if}
  {#if printing}<ItineraryPdf {trip} bind:shown={printing} />{/if}
  {#if deleting}<DeleteTrip {trip} bind:shown={deleting} />{/if}
{:else}
  <Page title="Trip">
    <h1 class="spoken">Trip</h1>
    {#if open.unanswered}
      <Problem retry={open.load}>This trip couldn’t be loaded.</Problem>
    {:else}
      <Loading />
    {/if}
  </Page>
{/if}
