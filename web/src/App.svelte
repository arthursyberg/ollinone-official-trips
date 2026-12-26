<script lang="ts">
  import { fonts } from "./lettering.svelte.ts";
  import { load, me } from "./me.svelte.ts";
  import About from "./pages/About.svelte";
  import Home from "./pages/Home.svelte";
  import HubSilent from "./pages/HubSilent.svelte";
  import NotFound from "./pages/NotFound.svelte";
  import Postcards from "./pages/Postcards.svelte";
  import RecentlyDeleted from "./pages/RecentlyDeleted.svelte";
  import SignedOut from "./pages/SignedOut.svelte";
  import Trip from "./pages/Trip.svelte";
  import { at, find, type Page } from "./router.svelte.ts";
  import { pages as test } from "./test/pages.ts";

  // Every page that needs a session, each in a parts/Page.svelte. A new one goes here.
  const pages: Record<string, Page> = {
    "/": Home,
    "/about": About,
    "/postcards": Postcards,
    "/recently-deleted": RecentlyDeleted,
    "/trips/:trip": Trip,
    // One of the tabs in pages/trip/tabs.ts.
    "/trips/:trip/:tab": Trip,
    ...test,
  };

  const signedOut = $derived(at.path === "/signed-out");
  const found = $derived(find(pages, at.path));

  if (at.path !== "/signed-out") load();
</script>

{#if !fonts.ready}
  <!-- Nothing yet: the fonts nearly always come before the first answer. -->
{:else if signedOut}
  <SignedOut />
{:else if me.username}
  {#if found}
    {#key found.params.trip}<found.Page params={found.params} />{/key}
  {:else}
    <NotFound />
  {/if}
{:else if me.hubSilent}
  <HubSilent />
{/if}
