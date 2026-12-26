<!--
  What is in the Journal of a Trip, day by day, with everything that is done
  with it but adding photos: the tab for it and the Keepsake both show this.
-->
<script lang="ts">
  import { tick, type Snippet } from "svelte";
  import { api, Refused } from "../../api.ts";
  import { Attempt } from "../../attempt.svelte.ts";
  import { long } from "../../dates.svelte.ts";
  import { altOf, captionOf, isPhoto, photoAt, type Entry } from "../../journal.ts";
  import { latest } from "../../latest.ts";
  import Loading from "../../parts/Loading.svelte";
  import Menu from "../../parts/Menu.svelte";
  import PhotoViewer from "../../parts/PhotoViewer.svelte";
  import Problem from "../../parts/Problem.svelte";
  import { isMoment, mayChange, stopsOn } from "../../trip.svelte.ts";
  import { typed } from "../../typed.svelte.ts";
  import { inWords } from "../../words.ts";
  import EntryForm from "./EntryForm.svelte";
  import MoveEntry from "./MoveEntry.svelte";
  import RemoveEntry from "./RemoveEntry.svelte";
  import type { TabProps } from "./tabs.ts";

  interface Props extends TabProps {
    /** Names the Stops of each Day too, but for skipped ones that nobody wrote about. */
    stops?: boolean;
    /** Shown while there is nothing at all. */
    empty: Snippet;
  }
  let { trip, open, stops = false, empty }: Props = $props();

  let entries = $state.raw<Entry[]>();
  const load = latest(async () => void (entries = await api<Entry[]>("GET", `/api/trips/${trip.id}/journal`)));
  const loading = new Attempt();
  $effect(() => {
    // Now, and again whenever anything in the Trip changed.
    void open.loaded;
    load().then(
      () => (loading.failed = ""),
      (error) => {
        if (!(error instanceof Refused)) throw error;
        loading.failed = error.code;
      },
    );
  });
  /** The photos that couldn't be loaded. */
  let lost = $state<string[]>([]);
  /** What a change needs next. If it can't be loaded, the page says so. */
  const reload = () => load().catch(() => {});

  /** The Days that have something, with the Towns they were spent in. */
  const days = $derived(
    trip.days
      .map((day) => {
        const found = (entries ?? []).filter((entry) => entry.day === day.id);
        const visited = day.items.filter((item) => isMoment(item) || !item.skipped).flatMap(({ town }) => town ?? []);
        const photographed = found.flatMap(({ town }) => town ?? []).slice(0, 1);
        const towns = [...new Set((visited.length ? visited : photographed).map(({ name }) => name))];
        const did = stops
          ? stopsOn(day).filter(({ id, skipped }) => !skipped || found.some(({ stop }) => stop === id))
          : [];
        return { ...day, entries: found, towns, stops: did };
      })
      .filter(({ entries, stops }) => entries.length || stops.length),
  );
  const photos = $derived(
    days
      .flatMap(({ entries }) => entries)
      .filter(isPhoto)
      .map((entry) => ({
        ...{ id: entry.id, src: photoAt(trip.id, entry.id), alt: altOf(entry, trip), ...entry.photo },
        caption: [entry.text, captionOf(entry, trip)].filter(Boolean).join(" · "),
      })),
  );

  let shown = $state<string>();
  /** The entry being changed, or `new` for a note. */
  let writing = $state<Entry | "new">();
  const edited = $derived(writing === "new" ? undefined : writing);
  let moving = $state<Entry>();
  let removing = $state<Entry>();

  /** Opens the form for a new note. */
  export const write = () => void (writing = "new");

  /** Whatever had the focus is gone, so the keyboard goes on from its Day. */
  async function goOnFrom(day: string) {
    await reload();
    await tick();
    document.getElementById(`journal-${day}`)?.focus();
  }
</script>

{#if loading.failed}
  <Problem retry={open.load}>
    {entries ? "This may not be the latest, because Trips couldn’t ask for it." : "The journal couldn’t be loaded."}
  </Problem>
{/if}

{#each entries ? days : [] as day (day.id)}
  <section aria-labelledby="journal-{day.id}">
    <header>
      <h2 id="journal-{day.id}" tabindex="-1">Day {day.number}</h2>
      {#if day.date || day.towns.length}
        <p>{[day.date && long(day.date), inWords(day.towns)].filter(Boolean).join(", ")}</p>
      {/if}
    </header>
    {#if day.stops.length}
      <ul class="stops" aria-label="Stops">
        {#each day.stops as { id, name, skipped } (id)}<li>{name}{skipped ? " (skipped)" : ""}</li>{/each}
      </ul>
    {/if}
    {#if day.entries.length}
      <ul class="entries">
        {#each day.entries as entry (entry.id)}
          <li
            class={entry.photo ? "print" : "note"}
            style:--ratio={entry.photo && entry.photo.width / entry.photo.height}
          >
            {#if isPhoto(entry)}
              {#if lost.includes(entry.id)}
                <Problem retry={() => (lost = lost.filter((id) => id !== entry.id))}>
                  This photo couldn’t be loaded.
                </Problem>
              {:else}
                <button class="look" onclick={() => (shown = entry.id)}>
                  <img
                    class="photo"
                    src={photoAt(trip.id, entry.id, "small")}
                    srcset="{photoAt(trip.id, entry.id, 'small')} 1024w, {photoAt(trip.id, entry.id)} 2560w"
                    sizes="(max-width: 40rem) 100vw, 30rem"
                    alt={altOf(entry, trip)}
                    width={entry.photo.width}
                    height={entry.photo.height}
                    loading="lazy"
                    onerror={() => (lost = [...lost, entry.id])}
                  />
                  <span class="spoken">Open large</span>
                </button>
              {/if}
            {:else}
              <p class="text">{entry.text}</p>
            {/if}
            <div class="credit">
              <p class="quiet">{captionOf(entry, trip)}</p>
              {#if mayChange(trip) && (entry.mine || trip.role === "owner")}
                <Menu label="More for {entry.photo ? altOf(entry, trip) : `the note by ${captionOf(entry, trip)}`}">
                  {#if entry.mine}
                    <button onclick={() => (writing = entry)}>Edit</button>
                  {:else}
                    <button onclick={() => (moving = entry)}>Move to another day</button>
                  {/if}
                  <button onclick={() => (removing = entry)}>Remove this {entry.photo ? "photo" : "note"}</button>
                </Menu>
              {/if}
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
{:else}
  {#if entries}
    {@render empty()}
  {:else if !loading.failed}
    <Loading />
  {/if}
{/each}

<PhotoViewer {photos} bind:shown />

{#if writing && (mayChange(trip) || typed.any)}
  <EntryForm
    {open}
    entry={edited}
    now={entries?.find(({ id }) => id === edited?.id)}
    load={reload}
    onclose={() => (writing = undefined)}
  />
{/if}
{#if moving && trip.role === "owner"}
  <MoveEntry
    {open}
    entry={moving}
    onclose={(to) => {
      moving = undefined;
      if (to) goOnFrom(to);
    }}
  />
{/if}
{#if removing && mayChange(trip)}
  <RemoveEntry
    {open}
    entry={removing}
    onclose={(gone) => {
      const { day } = removing!;
      removing = undefined;
      if (gone) goOnFrom(day);
    }}
  />
{/if}

<style>
  section + section {
    margin-top: 2.5rem;
  }

  header {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 1.5rem;
    margin-bottom: 1rem;
  }

  h2,
  p {
    margin: 0;
  }

  header p {
    font-size: 1.1rem;
    font-weight: 500;
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  /* One after another, with a dot between two. */
  .stops {
    margin: -0.6rem 0 1rem;
  }

  .stops li {
    display: inline;
  }

  .stops li + li::before {
    content: " · ";
  }

  /* Photos in one row are as high as each other, whatever their shape. */
  .entries {
    display: flex;
    flex-wrap: wrap;
    gap: 1.5rem 1.75rem;
    align-items: start;
  }

  .entries li {
    min-width: 0;
    max-width: 100%;
  }

  .entries .print {
    flex: var(--ratio) 1 calc(var(--ratio) * 14rem);
    max-width: min(100%, var(--ratio) * 24rem);
  }

  .entries .note {
    flex: 1 1 18rem;
    max-width: 36rem;
    padding: 1.25rem 1.25rem 0.75rem;
    border-radius: 0.6rem;
    background: var(--panel);
  }

  .text {
    font-size: 1.15rem;
    overflow-wrap: anywhere;
    white-space: pre-line;
  }

  .look {
    display: block;
    width: 100%;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: none;
  }

  .photo {
    width: 100%;
    height: auto;
  }

  .credit {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    min-height: 2.75rem;
  }

  .credit p {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  /* On the dark page of a Keepsake, notes need no box. */
  :global(.deep) .note {
    padding: 0;
    border-radius: 0;
    background: none;
  }
</style>
