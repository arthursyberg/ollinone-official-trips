<script lang="ts">
  import { load, me } from "./me.svelte.ts";
  import Home from "./pages/Home.svelte";
  import HubSilent from "./pages/HubSilent.svelte";
  import NotFound from "./pages/NotFound.svelte";
  import SignedOut from "./pages/SignedOut.svelte";
  import Header from "./parts/Header.svelte";
  import { at, find } from "./router.svelte.ts";

  // Every page that needs a session. A new one goes here.
  const pages = {
    "/": Home,
  };

  const signedOut = $derived(at.path === "/signed-out");
  const found = $derived(find(pages, at.path));

  if (at.path !== "/signed-out") load();
</script>

{#if signedOut}
  <SignedOut />
{:else if me.username}
  <Header />
  <main>
    {#if found}
      <found.Page params={found.params} />
    {:else}
      <NotFound />
    {/if}
  </main>
{:else if me.hubSilent}
  <HubSilent />
{/if}
