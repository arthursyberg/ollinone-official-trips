<!-- One Trip: its name, its buttons, and the tab that is open. -->
<script lang="ts">
  import { untrack } from "svelte";
  import Icon from "../parts/Icon.svelte";
  import Loading from "../parts/Loading.svelte";
  import Menu from "../parts/Menu.svelte";
  import Page from "../parts/Page.svelte";
  import Problem from "../parts/Problem.svelte";
  import type { Params } from "../router.svelte.ts";
  import { at } from "../today.ts";
  import { mayChange, OpenTrip } from "../trip.svelte.ts";
  import { inLettersOf, photoAt } from "../journal.ts";
  import { typed } from "../typed.svelte.ts";
  import NotFound from "./NotFound.svelte";
  import ChangeLook from "./trip/ChangeLook.svelte";
  import ItineraryPdf from "./trip/ItineraryPdf.svelte";
  import People from "./trip/People.svelte";
  import DeleteTrip from "./trip/DeleteTrip.svelte";
  import RenameTrip from "./trip/RenameTrip.svelte";
  import { opensOn, tabs } from "./trip/tabs.ts";

  let { params }: { params: Params } = $props();

  // App.svelte makes this page anew for another Trip, and keeps it from tab to tab.
  // svelte-ignore state_referenced_locally
  const open = new OpenTrip(params.trip!);
  $effect(() => open.follow());
  const trip = $derived(open.trip);
  const now = $derived(trip && at(trip));

  /** A new Day may be the first in a Town, which has a Postcard from then on. */
  const day = $derived(now && `${now.phase} ${now.day}`);
  let asked: string | undefined;
  $effect(() => {
    if (asked && day && day !== asked) void open.load();
    asked = day ?? asked;
  });

  /**
   * The tab for the Trip's address without one. It is chosen on the way there
   * and then stays, so that midnight takes nobody off what they are doing.
   */
  let opened = $state("");
  /** On its own, as the effect would otherwise choose again with every change to the Trip. */
  const loaded = $derived(!!trip);
  $effect.pre(() => {
    if (loaded && !params.tab) opened = untrack(() => opensOn[now!.phase]);
  });
  const tab = $derived(tabs.find(({ path }) => path === (params.tab ?? opened)));
  const links = $derived(
    tabs
      .filter(({ path, during }) => !during || now?.phase === during || tab?.path === path)
      .map(({ path, label, icon }) => ({
        ...{ href: `/trips/${params.trip}/${path}`, label, icon },
        current: tab?.path === path,
      })),
  );
  /** Today's screen has the Town in giant letters, and only what one needs in the street. */
  const today = $derived(tab?.path === "today" && now?.phase === "now" ? now : undefined);

  const keepsake = $derived(tab?.path === "keepsake" && now?.phase === "after");
  /** One across the whole width needs all its pixels. */
  const photos = $derived.by(() => {
    if (!trip) return [];
    const [only, another] = trip.letters.photos;
    return keepsake && only && !another ? [photoAt(trip.id, only)] : inLettersOf(trip);
  });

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

{#if (params.tab && !tab) || (open.gone && !trip)}
  <NotFound />
{:else if open.gone && !typed.any}
  <NotFound title="This trip is gone" />
{:else if trip && tab}
  {#snippet actions()}
    {#if mayChange(trip)}
      <button onclick={() => (showingPeople = true)}>{trip.role === "owner" ? "Share" : "Who’s going"}</button>
    {/if}
    <button onclick={() => (printing = true)}>Itinerary PDF</button>
    {#if mayChange(trip)}
      <button onclick={() => (choosingLook = true)}>Change the look</button>
      <Menu label="More for this trip">
        {#snippet button()}<Icon name="more" />{/snippet}
        <button onclick={() => (renaming = true)}>Rename this trip</button>
        {#if trip.role === "owner"}<button onclick={() => (deleting = true)}>Delete this trip</button>{/if}
      </Menu>
    {/if}
  {/snippet}
  <Page
    title={trip.name}
    look={trip.look}
    name={today ? (today.town ?? "Today") : trip.name}
    {photos}
    above={today?.town ? "Today in" : keepsake ? "Greetings from" : undefined}
    low={!!today}
    grand={keepsake}
    tabs={links}
    tabsOf={trip.name}
    actions={today || keepsake ? undefined : actions}
  >
    {#if open.refused}
      <Problem>That wasn’t saved, because you can only look at this trip now.</Problem>
    {/if}
    {#if open.unanswered}
      <Problem retry={open.load}>This may not be the latest, because Trips couldn’t ask for it.</Problem>
    {/if}
    <tab.Screen {trip} {open} {actions} />
  </Page>
  {#if mayChange(trip)}
    {#if choosingLook}<ChangeLook {trip} {open} bind:shown={choosingLook} />{/if}
    {#if showingPeople}<People {trip} {open} bind:shown={showingPeople} />{/if}
  {/if}
  {#if renaming && (mayChange(trip) || typed.any)}<RenameTrip {trip} {open} bind:shown={renaming} />{/if}
  {#if printing}<ItineraryPdf {trip} bind:shown={printing} />{/if}
  {#if deleting}<DeleteTrip {trip} onclose={() => (deleting = false)} />{/if}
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
