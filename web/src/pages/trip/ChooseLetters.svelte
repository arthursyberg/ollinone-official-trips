<!--
  The button that chooses which photos fill the letters of the Trip's name, and
  what it opens. It isn't there while the Trip has no photos.
-->
<script lang="ts">
  import { api } from "../../api.ts";
  import { Attempt } from "../../attempt.svelte.ts";
  import { altOf, isPhoto, photoAt, type Entry, type PhotoEntry } from "../../journal.ts";
  import { lettersIn } from "../../lettering.svelte.ts";
  import ChoosePhotos from "../../parts/ChoosePhotos.svelte";
  import Dialog from "../../parts/Dialog.svelte";
  import Greetings from "../../parts/Greetings.svelte";
  import Loading from "../../parts/Loading.svelte";
  import Problem from "../../parts/Problem.svelte";
  import type { TabProps } from "./tabs.ts";

  let { trip, open }: TabProps = $props();

  let shown = $state(false);
  let photos = $state.raw<PhotoEntry[]>();
  let chosen = $state<string[]>([]);

  const loading = new Attempt();
  const load = () =>
    loading.make(async () => (photos = (await api<Entry[]>("GET", `/api/trips/${trip.id}/journal`)).filter(isPhoto)));

  function start() {
    [shown, photos] = [true, undefined];
    // Also those that Trips took, so that it is easy to leave one of them out.
    chosen = [...trip.letters.photos];
    load();
  }

  const saving = new Attempt();
  const save = (photos: string[]) =>
    saving.make(async () => {
      await open.change("PUT", "/letters", { photos });
      shown = false;
    });

  const small = (photo: string) => photoAt(trip.id, photo, "small");
</script>

{#if trip.letters.photos.length || shown}<button onclick={start}>Choose the photos</button>{/if}

{#if shown}
  <Dialog title="Photos in the letters" bind:open={shown} onsubmit={() => save(chosen)} busy={saving.busy}>
    {#if saving.failed}<Problem retry={saving.again}>The photos weren’t saved.</Problem>{/if}
    <figure aria-label="Preview"><Greetings look={trip.look} name={trip.name} photos={chosen.map(small)} /></figure>
    {#if photos}
      <ChoosePhotos
        label="They fill the letters in the order you choose them. One alone runs across the whole name."
        photos={photos.map((entry) => ({ id: entry.id, src: small(entry.id), alt: altOf(entry, trip) }))}
        most={lettersIn(trip.name)}
        full="Every letter has a photo. Take one out to choose another."
        bind:chosen
      />
    {:else if loading.failed}
      <Problem retry={load}>The photos couldn’t be loaded.</Problem>
    {:else}
      <Loading />
    {/if}
    {#snippet actions()}
      {#if trip.letters.chosen}
        <button type="button" class="soft" onclick={() => save([])}>Let Trips choose</button>
      {/if}
      <button type="submit" class="accent" disabled={!photos || !chosen.length}>Use these photos</button>
    {/snippet}
  </Dialog>
{/if}

<style>
  figure {
    --tilt: -1deg;

    max-width: 20rem;
    margin: 0.5rem auto 1.5rem;
  }
</style>
