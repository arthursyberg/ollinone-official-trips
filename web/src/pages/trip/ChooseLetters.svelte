<!--
  The button that chooses which photos fill the letters of the Trip's name, and
  what it opens. It isn't there while the Trip has no photos.
-->
<script lang="ts">
  import { Attempt } from "../../attempt.svelte.ts";
  import { photoAt } from "../../journal.ts";
  import Dialog from "../../parts/Dialog.svelte";
  import Greetings from "../../parts/Greetings.svelte";
  import Problem from "../../parts/Problem.svelte";
  import JournalPhotos from "./JournalPhotos.svelte";
  import type { TabProps } from "./tabs.ts";

  let { trip, open }: TabProps = $props();

  let shown = $state(false);
  let loaded = $state(false);
  let chosen = $state<string[]>([]);

  function start() {
    [shown, loaded] = [true, false];
    // Also those that Trips took, so that it is easy to leave one of them out.
    chosen = [...trip.letters.photos];
  }

  const saving = new Attempt();
  const save = (photos: string[]) =>
    saving.make(async () => {
      await open.change("PUT", "/letters", { photos });
      shown = false;
    });
</script>

{#if trip.letters.photos.length || shown}<button onclick={start}>Choose the photos</button>{/if}

{#if shown}
  <Dialog title="Photos in the letters" bind:open={shown} onsubmit={() => save(chosen)} busy={saving.busy}>
    {#if saving.failed}<Problem retry={saving.again}>The photos weren’t saved.</Problem>{/if}
    <figure aria-label="Preview">
      <Greetings look={trip.look} name={trip.name} photos={chosen.map((photo) => photoAt(trip.id, photo, "small"))} />
    </figure>
    <JournalPhotos
      {trip}
      name={trip.name}
      label="They fill the letters in the order you choose them. One alone runs across the whole name."
      bind:chosen
      bind:loaded
    />
    {#snippet actions()}
      {#if trip.letters.chosen}
        <button type="button" class="soft" onclick={() => save([])}>Let Trips choose</button>
      {/if}
      <button type="submit" class="accent" disabled={!loaded || !chosen.length}>Use these photos</button>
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
