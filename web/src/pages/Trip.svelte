<!-- One Trip: its name, its buttons, and the tab that is open. -->
<script lang="ts">
  import Loading from "../parts/Loading.svelte";
  import Page from "../parts/Page.svelte";
  import Problem from "../parts/Problem.svelte";
  import type { Params } from "../router.svelte.ts";
  import { OpenTrip } from "../trip.svelte.ts";
  import NotFound from "./NotFound.svelte";
  import ChangeLook from "./trip/ChangeLook.svelte";
  import { tabs } from "./trip/tabs.ts";

  let { params }: { params: Params } = $props();

  // App.svelte makes this page anew for another Trip, and keeps it from tab to tab.
  // svelte-ignore state_referenced_locally
  const open = new OpenTrip(params.trip!);
  const trip = $derived(open.trip);
  const tab = $derived(tabs.find(({ path }) => path === (params.tab ?? "")));
  const links = $derived(
    tabs.map(({ path, label }) => ({ href: `/trips/${params.trip}${path && `/${path}`}`, label })),
  );

  let choosingLook = $state(false);
</script>

{#if open.gone || !tab}
  <NotFound />
{:else if trip}
  <Page title={trip.name} look={trip.look} name={trip.name} tabs={links.length > 1 ? links : undefined}>
    {#snippet actions()}
      <button onclick={() => (choosingLook = true)}>Change the look</button>
    {/snippet}
    {#if open.unanswered}
      <Problem retry={open.load}>This may not be the latest, because Trips couldn’t ask for it.</Problem>
    {/if}
    <tab.Screen {trip} {open} />
  </Page>
  {#if choosingLook}<ChangeLook {trip} {open} bind:shown={choosingLook} />{/if}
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
