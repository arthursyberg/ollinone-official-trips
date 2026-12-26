<!-- A small map that is only a picture, as the Keepsake has one: /parts/map?trip=... -->
<script lang="ts">
  import { api } from "../api.ts";
  import Page from "../parts/Page.svelte";
  import RouteMap from "../parts/RouteMap.svelte";
  import { at } from "../router.svelte.ts";
  import type { Trip } from "../trip.svelte.ts";

  const trip = api<Trip>("GET", `/api/trips/${new URLSearchParams(at.query).get("trip")}`);
</script>

{#await trip then { route, look }}
  <Page title="A small map" {look}>
    <h1>A small map</h1>
    <div class="photo"><RouteMap {route} label="Map of Portland, Bristol and Camden" still /></div>
  </Page>
{/await}

<style>
  div {
    width: 18rem;
    height: 14rem;
    rotate: -2deg;
  }
</style>
