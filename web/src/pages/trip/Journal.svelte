<!-- The Journal of a Trip: its notes and photos, day by day. -->
<script lang="ts">
  import { tick } from "svelte";
  import { api, Refused } from "../../api.ts";
  import { Attempt } from "../../attempt.svelte.ts";
  import { long } from "../../dates.svelte.ts";
  import { altOf, captionOf, isPhoto, photoAt, type Entry } from "../../journal.ts";
  import { latest } from "../../latest.ts";
  import Empty from "../../parts/Empty.svelte";
  import Loading from "../../parts/Loading.svelte";
  import Menu from "../../parts/Menu.svelte";
  import PhotoViewer from "../../parts/PhotoViewer.svelte";
  import Problem from "../../parts/Problem.svelte";
  import { mayChange } from "../../trip.svelte.ts";
  import { typed } from "../../typed.svelte.ts";
  import Adding from "./Adding.svelte";
  import AddPhotos from "./AddPhotos.svelte";
  import EntryForm from "./EntryForm.svelte";
  import RemoveEntry from "./RemoveEntry.svelte";
  import type { TabProps } from "./tabs.ts";

  let { trip, open }: TabProps = $props();
  const adding = $derived(open.adding);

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
  /** What a change needs next. If it can't be loaded, the page says so. */
  const reload = () => load().catch(() => {});

  /** The Days that have something, with the Town they were in. */
  const days = $derived(
    trip.days
      .map((day) => {
        const found = (entries ?? []).filter((entry) => entry.day === day.id);
        const town = [...day.items, ...found].find(({ town }) => town)?.town;
        return { ...day, entries: found, town };
      })
      .filter(({ entries }) => entries.length),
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
  let removing = $state<Entry>();

  async function closeRemoving(gone: boolean) {
    const entry = removing!;
    removing = undefined;
    if (!gone) return;
    await reload();
    await tick();
    // The button that did it is gone, so the keyboard goes on from its Day.
    document.getElementById(`journal-${entry.day}`)?.focus();
  }
</script>

{#if loading.failed}
  <Problem retry={open.load}>
    {entries ? "This may not be the latest, because Trips couldn’t ask for it." : "The journal couldn’t be loaded."}
  </Problem>
{/if}

<div class={["journal", { adding: mayChange(trip) && adding.photos.length }]}>
  {#if mayChange(trip)}
    <div class="buttons add">
      <button onclick={() => (writing = "new")}>Add a note</button>
      <AddPhotos {adding} />
    </div>
    {#if adding.photos.length}<div class="new"><Adding {trip} {adding} /></div>{/if}
  {/if}
  <div class="days">
    {#each days as day (day.id)}
      <section aria-labelledby="journal-{day.id}">
        <header>
          <h2 id="journal-{day.id}" tabindex="-1">Day {day.number}</h2>
          {#if day.date || day.town}
            <p>{[day.date && long(day.date), day.town?.name].filter(Boolean).join(", ")}</p>
          {/if}
        </header>
        <ul>
          {#each day.entries as entry (entry.id)}
            <li
              class={entry.photo ? "print" : "note"}
              style:--ratio={entry.photo && entry.photo.width / entry.photo.height}
            >
              {#if isPhoto(entry)}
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
                  />
                  <span class="spoken">Open large</span>
                </button>
              {:else}
                <p class="text">{entry.text}</p>
              {/if}
              <div class="credit">
                <p class="quiet">{captionOf(entry, trip)}</p>
                {#if mayChange(trip) && (entry.mine || trip.role === "owner")}
                  <Menu label="More for {entry.photo ? altOf(entry, trip) : `the note by ${captionOf(entry, trip)}`}">
                    {#if entry.mine}<button onclick={() => (writing = entry)}>Edit</button>{/if}
                    <button onclick={() => (removing = entry)}>Remove this {entry.photo ? "photo" : "note"}</button>
                  </Menu>
                {/if}
              </div>
            </li>
          {/each}
        </ul>
      </section>
    {:else}
      {#if entries}
        <Empty title="Nothing in the journal yet">
          <p>
            {mayChange(trip)
              ? "Add a note or photos of a day, and everyone on this trip can look back on it."
              : "Notes and photos will be here once someone adds them."}
          </p>
        </Empty>
      {:else if !loading.failed}
        <Loading />
      {/if}
    {/each}
  </div>
</div>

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
{#if removing && mayChange(trip)}
  <RemoveEntry {open} entry={removing} onclose={closeRemoving} />
{/if}

<style>
  .journal {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1.5rem 4rem;
    align-items: start;
  }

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

  /* Photos in one row are as high as each other, whatever their shape. */
  ul {
    display: flex;
    flex-wrap: wrap;
    gap: 1.5rem 1.75rem;
    align-items: start;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    min-width: 0;
    max-width: 100%;
  }

  .print {
    flex: var(--ratio) 1 calc(var(--ratio) * 14rem);
    max-width: min(100%, var(--ratio) * 24rem);
  }

  .note {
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
