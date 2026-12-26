<!-- Moves someone else's entry in the Journal, which the Trip's Owner may do, and nothing else about it. -->
<script lang="ts">
  import { Attempt } from "../../attempt.svelte.ts";
  import { altOf, creditOf, photoAt, type Entry } from "../../journal.ts";
  import Dialog from "../../parts/Dialog.svelte";
  import Problem from "../../parts/Problem.svelte";
  import type { OpenTrip } from "../../trip.svelte.ts";
  import WhereItGoes from "./WhereItGoes.svelte";

  interface Props {
    open: OpenTrip;
    entry: Entry;
    /** Gets the id of the Day it went to, if it was moved. */
    onclose: (to?: string) => void;
  }
  let { open, entry, onclose }: Props = $props();

  const trip = $derived(open.trip!);
  // svelte-ignore state_referenced_locally (only how it was when this opened counts)
  const before = { day: entry.day, stop: entry.stop ?? "" };
  let day = $state(before.day);
  let stop = $state(before.stop);

  const moving = new Attempt();
  const move = () =>
    moving.make(async () => {
      if (day !== before.day || stop !== before.stop) {
        await open.change("PATCH", `/journal/${entry.id}`, { place: { day, stop: stop || null } });
      }
      onclose(day);
    });
</script>

<Dialog
  title="Move this {entry.photo ? 'photo' : 'note'}"
  bind:open={() => true, () => onclose()}
  onsubmit={move}
  busy={moving.busy}
>
  {#if moving.failed}<Problem retry={moving.again}>It didn’t move, because that wasn’t saved.</Problem>{/if}
  {#if entry.photo}
    <img
      class="photo"
      src={photoAt(trip.id, entry.id, "small")}
      alt={altOf(entry, trip)}
      width={entry.photo.width}
      height={entry.photo.height}
    />
  {:else}
    <p class="text">{entry.text}</p>
  {/if}
  <p class="quiet">{creditOf(entry)} added it, and only they can change it. You can say where it goes.</p>
  <WhereItGoes {trip} bind:day bind:stop />
  {#snippet actions()}<button type="submit" class="accent">Move it</button>{/snippet}
</Dialog>

<style>
  img {
    width: auto;
    height: auto;
    max-height: 12rem;
    margin-bottom: 0.75rem;
  }

  .text {
    overflow: hidden;
    display: -webkit-box;
    margin-bottom: 0.5rem;
    overflow-wrap: anywhere;
    -webkit-box-orient: vertical;
    line-clamp: 4;
    -webkit-line-clamp: 4;
  }
</style>
