<!-- Writes a new note, or changes an entry in the Journal, for its author. -->
<script lang="ts">
  import { Attempt } from "../../attempt.svelte.ts";
  import { photoAt, type Entry } from "../../journal.ts";
  import AddressAndTown from "../../parts/AddressAndTown.svelte";
  import BothVersions from "../../parts/BothVersions.svelte";
  import Dialog from "../../parts/Dialog.svelte";
  import Field from "../../parts/Field.svelte";
  import Problem from "../../parts/Problem.svelte";
  import { Texts } from "../../texts.svelte.ts";
  import { at } from "../../today.ts";
  import type { Town } from "../../town.ts";
  import type { OpenTrip } from "../../trip.svelte.ts";
  import NotSaved from "./NotSaved.svelte";
  import WhereItGoes from "./WhereItGoes.svelte";

  interface Props {
    open: OpenTrip;
    /** None to write a new note. */
    entry?: Entry;
    /** The entry as the page has it now, or nothing if someone removed it. */
    now?: Entry;
    /** Loads the Journal again. */
    load: () => Promise<void>;
    onclose: (saved: boolean) => void;
  }
  let { open, entry, now, load, onclose }: Props = $props();

  const trip = $derived(open.trip!);
  // Someone else's change leaves alone what is typed here.
  // svelte-ignore state_referenced_locally
  const texts = new Texts({ text: entry?.text ?? "" }, () => now && { text: now.text });
  // svelte-ignore state_referenced_locally
  const before = entry
    ? { day: entry.day, stop: entry.stop ?? "", town: entry.town }
    : { day: (trip.days.find(({ number }) => number === at(trip).day) ?? trip.days[0]!).id, stop: "", town: null };
  let day = $state(before.day);
  let stop = $state(before.stop);
  let town = $state.raw<Town | null | undefined>(before.town);
  const moved = $derived(day !== before.day || stop !== before.stop);

  const removed = $derived(!!entry && !now);
  const photo = $derived(entry?.photo);

  const saving = new Attempt();
  const save = () =>
    saving.make(async () => {
      const place = { day, stop: stop || null };
      const saved = await texts.save(async (rewrites) => {
        try {
          // A note that someone removed can be added again, but its author has to say so.
          if (!entry || removed) return await open.write("POST", "/journal", { ...place, text: texts.now.text });
          const changed = {
            ...rewrites,
            ...(moved && { place }),
            ...(town?.id !== before.town?.id && { town: town?.id ?? null }),
          };
          if (Object.keys(changed).length) await open.write("PATCH", `/journal/${entry.id}`, changed);
        } finally {
          await load();
        }
      });
      if (saved) onclose(true);
    });
</script>

<Dialog
  title={!entry ? "Add a note" : photo ? "Edit this photo" : "Edit this note"}
  bind:open={() => true, onclose}
  onsubmit={save}
  typed={texts.typed || (!!entry && (moved || town?.id !== before.town?.id))}
>
  {#if removed}
    <Problem>
      {photo ? "Someone removed this photo." : "Someone removed this note. What you typed is still here."}
    </Problem>
  {:else if saving.failed === "invalid"}
    <Problem>A note needs some words.</Problem>
  {:else if saving.failed === "too_many_entries"}
    <Problem>This trip’s journal is full.</Problem>
  {:else}
    <NotSaved {saving} {open} />
  {/if}
  {#if texts.clashes.length}
    <BothVersions {texts} labels={{ text: photo ? "What it shows" : "Note" }} />
  {:else if photo && entry}
    {#if !removed}
      <img class="photo" src={photoAt(trip.id, entry.id, "small")} alt="" width={photo.width} height={photo.height} />
    {/if}
    <Field
      label="What it shows"
      rows={2}
      maxlength={1000}
      hint="For someone who can’t see it, such as “A white lighthouse on a rock”."
      bind:value={texts.now.text}
    />
  {:else}
    <Field label="Note" rows={6} maxlength={5000} required bind:value={texts.now.text} />
  {/if}
  <WhereItGoes {trip} bind:day bind:stop />
  {#if photo}<AddressAndTown trip={trip.id} bind:town />{/if}
  {#snippet actions()}
    {#if removed && photo}
      <button type="button" class="soft" onclick={() => onclose(false)}>All right</button>
    {:else}
      <button type="submit" class="accent">
        {texts.clashes.length ? "Keep this" : !entry || removed ? "Add it" : "Save"}
      </button>
    {/if}
  {/snippet}
</Dialog>

<style>
  img {
    width: auto;
    height: auto;
    max-height: 12rem;
    margin-bottom: 1.1rem;
  }
</style>
