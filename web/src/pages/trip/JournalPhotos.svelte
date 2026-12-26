<!-- Chooses photos of the Trip's Journal for the letters of a name, in order. -->
<script lang="ts">
  import { api } from "../../api.ts";
  import { Attempt } from "../../attempt.svelte.ts";
  import { altOf, isPhoto, photoAt, type Entry, type PhotoEntry } from "../../journal.ts";
  import { lettersIn } from "../../lettering.svelte.ts";
  import ChoosePhotos from "../../parts/ChoosePhotos.svelte";
  import Loading from "../../parts/Loading.svelte";
  import Problem from "../../parts/Problem.svelte";
  import type { Town } from "../../town.ts";
  import type { Trip } from "../../trip.svelte.ts";

  interface Props {
    trip: Trip;
    /** The name whose letters they fill. */
    name: string;
    label: string;
    /** Whose photos come first. */
    town?: Town;
    /** The ids of those that are chosen, in order. */
    chosen: string[];
    /** Whether they are here to choose from. */
    loaded?: boolean;
  }
  let { trip, name, label, town, chosen = $bindable(), loaded = $bindable(false) }: Props = $props();

  let photos = $state.raw<PhotoEntry[]>();
  const loading = new Attempt();
  /** Call it after one was added. */
  export const load = () =>
    loading.make(async () => {
      const entries = (await api<Entry[]>("GET", `/api/trips/${trip.id}/journal`)).filter(isPhoto);
      const isFromHere = ({ takenIn }: Entry) => !!town && takenIn?.id === town.id;
      photos = entries.toSorted((a, b) => Number(isFromHere(b)) - Number(isFromHere(a)));
      loaded = true;
    });
  load();
</script>

{#if photos}
  {#if photos.length}
    <ChoosePhotos
      {label}
      photos={photos.map((entry) => ({
        id: entry.id,
        src: photoAt(trip.id, entry.id, "small"),
        alt: altOf(entry, trip),
      }))}
      most={lettersIn(name)}
      full="Every letter has a photo. Take one out to choose another."
      bind:chosen
    />
  {/if}
{:else if loading.failed}
  <Problem retry={load}>The photos couldn’t be loaded.</Problem>
{:else}
  <Loading />
{/if}
