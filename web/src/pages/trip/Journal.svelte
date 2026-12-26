<!-- The Journal of a Trip: its notes and photos, day by day. -->
<script lang="ts">
  import Empty from "../../parts/Empty.svelte";
  import { mayChange } from "../../trip.svelte.ts";
  import Adding from "./Adding.svelte";
  import AddPhotos from "./AddPhotos.svelte";
  import ChooseLetters from "./ChooseLetters.svelte";
  import Entries from "./Entries.svelte";
  import type { TabProps } from "./tabs.ts";

  let { trip, open }: TabProps = $props();
  const adding = $derived(open.adding);

  let entries: ReturnType<typeof Entries>;
</script>

<div class={["journal", { adding: mayChange(trip) && adding.photos.length }]}>
  {#if mayChange(trip)}
    <div class="buttons add">
      <button onclick={() => entries.write()}>Add a note</button>
      <AddPhotos {adding} />
      <ChooseLetters {trip} {open} />
    </div>
    {#if adding.photos.length}<div class="new"><Adding {trip} {adding} /></div>{/if}
  {/if}
  <div class="days">
    <Entries {trip} {open} bind:this={entries}>
      {#snippet empty()}
        <Empty title="Nothing in the journal yet">
          <p>
            {mayChange(trip)
              ? "Add a note or photos of a day, and everyone on this trip can look back on it."
              : "Notes and photos will be here once someone adds them."}
          </p>
        </Empty>
      {/snippet}
    </Entries>
  </div>
</div>

<style>
  .journal {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1.5rem 4rem;
    align-items: start;
  }

  @media (min-width: 70rem) {
    .journal.adding {
      grid-template-columns: minmax(0, 1fr) 27rem;
    }

    .add {
      grid-column: 1 / -1;
    }

    .new {
      position: sticky;
      grid-column: 2;
      grid-row: 2;
      top: 1rem;
      overflow-y: auto;
      max-height: calc(100dvh - 2rem);
      border-radius: 0.6rem;
    }

    .adding .days {
      grid-column: 1;
      grid-row: 2;
    }
  }
</style>
