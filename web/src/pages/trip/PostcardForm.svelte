<!--
  Writes on a Postcard and chooses its photos. The first change to an untouched
  one makes it a card of whoever saves it, as does writing another for its Town.
-->
<script lang="ts">
  import { AddingPhotos } from "../../adding.svelte.ts";
  import { api } from "../../api.ts";
  import { Attempt } from "../../attempt.svelte.ts";
  import { altOf, isPhoto, photoAt, type Entry, type PhotoEntry } from "../../journal.ts";
  import { lettersIn } from "../../lettering.svelte.ts";
  import { Draft } from "../../once.svelte.ts";
  import BothVersions from "../../parts/BothVersions.svelte";
  import ChoosePhotos from "../../parts/ChoosePhotos.svelte";
  import Dialog from "../../parts/Dialog.svelte";
  import Field from "../../parts/Field.svelte";
  import Greetings from "../../parts/Greetings.svelte";
  import Loading from "../../parts/Loading.svelte";
  import Problem from "../../parts/Problem.svelte";
  import { frontOf, type Postcard } from "../../postcards.ts";
  import { Texts } from "../../texts.svelte.ts";
  import { stopsOn, type OpenTrip } from "../../trip.svelte.ts";
  import { at } from "../../today.ts";
  import NotSaved from "./NotSaved.svelte";

  interface Props {
    open: OpenTrip;
    /** One's own card to change, or a card from the Town that a new one is from. */
    card: Postcard;
    /** Writes one more, whatever `card` is. */
    another?: boolean;
    /** Gets the id of the card if it was saved. */
    onclose: (saved?: string) => void;
  }
  let { open, card, another = false, onclose }: Props = $props();

  const trip = $derived(open.trip!);
  // Someone else's change leaves alone what is done here.
  // svelte-ignore state_referenced_locally
  const [town, before] = [card.town, another ? { ...card, id: null, message: "", to: "", photos: [] } : card];
  type NewPostcard = { town: number; message: string; to: string; photos: string[] };
  const draft = new Draft<Postcard, NewPostcard>(before.id ?? undefined, (id) =>
    trip.postcards.find((card) => card.id === id),
  );
  const now = $derived(draft.current);
  const removed = $derived(draft.deleted);

  const texts = new Texts(
    { message: before.message, to: before.to },
    () => now && { message: now.message, to: now.to },
  );
  let chosen = $state([...before.photos]);
  let photosBefore = $state(before.photos);
  const rearranged = $derived(chosen.join() !== photosBefore.join());

  let photos = $state.raw<PhotoEntry[]>();
  const loading = new Attempt();
  const load = () =>
    loading.make(async () => {
      const entries = (await api<Entry[]>("GET", `/api/trips/${trip.id}/journal`)).filter(isPhoto);
      const stops = trip.days.flatMap(stopsOn);
      const days = trip.days.filter(({ number }) => card.days.includes(number)).map(({ id }) => id);
      const isFromHere = (entry: Entry) => {
        const place = entry.town ?? stops.find(({ id }) => id === entry.stop)?.town;
        return place ? place.id === town.id : days.includes(entry.day);
      };
      // Those from this Town first.
      photos = entries.toSorted((a, b) => Number(isFromHere(b)) - Number(isFromHere(a)));
    });
  load();

  // svelte-ignore state_referenced_locally
  const adding = new AddingPhotos(open, `/api/trips/${open.trip!.id}`);
  let picking = $state(false);
  let input = $state<HTMLInputElement>();
  /** The Day for a photo that doesn't tell: today if it is spent here, or the first one here. */
  const likely = () => {
    const here = card.days.includes(at(trip).day ?? 0) ? at(trip).day : (card.days[0] ?? 1);
    return (trip.days.find(({ number }) => number === here) ?? trip.days[0]!).id;
  };
  /** Puts photos in the Journal and on the card. */
  async function add(files: Iterable<File> = []) {
    picking = true;
    try {
      await adding.pick(files);
      const sent = adding.photos.filter(({ state }) => state === "ready" || state === "failed");
      for (const photo of sent) {
        const taken = trip.days.find(({ date }) => date && date === photo.date);
        adding.choose([photo], { day: taken?.id ?? likely(), stop: null, town: photo.where.town ?? town });
      }
      await adding.send();
      await load();
      const added = sent.filter(({ state }) => state === "added").map(({ entry }) => entry);
      chosen = [...chosen, ...added].slice(0, lettersIn(town.name));
    } finally {
      picking = false;
    }
  }

  const saving = new Attempt();
  const save = () =>
    saving.make(async () => {
      const saved = await texts.save(async (rewrites) => {
        // One that someone removed can be added again, but its author has to say so.
        if (draft.isNew) {
          const now = { town: town.id, ...texts.now, photos: $state.snapshot(chosen) };
          const as = await draft.add(now, (what, key) => open.write("POST", "/postcards", what, key));
          if (!as) return;
          // It was there since an earlier try, so what was done after that is a change.
          texts.startFrom(as);
          photosBefore = as.photos;
          rewrites = texts.rewrites;
        }
        const changed = { ...rewrites, ...(rearranged && { photos: chosen }) };
        if (Object.keys(changed).length) await draft.change((id) => open.write("PATCH", `/postcards/${id}`, changed));
      });
      if (saved) onclose(draft.id);
    });

  const small = (photo: string) => photoAt(trip.id, photo, "small");
</script>

<Dialog
  title="{before.id ? 'Your postcard' : 'A postcard'} from {town.name}"
  bind:open={() => true, () => onclose()}
  onsubmit={save}
  busy={saving.busy}
  typed={texts.typed || rearranged || adding.any}
>
  {#if removed}
    <Problem>Someone removed this postcard. What you typed is still here.</Problem>
  {:else if saving.failed === "too_many_postcards"}
    <Problem>This trip has as many postcards as it can hold.</Problem>
  {:else}
    <NotSaved {saving} {open} />
  {/if}
  {#if texts.clashes.length}
    <BothVersions {texts} labels={{ message: "Message", to: "To" }} />
  {:else}
    <Field label="Message" rows={5} maxlength={400} bind:value={texts.now.message} />
    <Field
      label="To"
      rows={3}
      maxlength={120}
      hint="Only words on the postcard, such as “The kitchen fridge”. Trips sends it to nobody."
      bind:value={texts.now.to}
    />
  {/if}
  <h3>The front</h3>
  <figure aria-label="Preview"><Greetings {...frontOf({ trip, town, photos: chosen })} /></figure>
  {#each adding.unreadable as photo (photo.id)}
    <Problem retry={undefined}>
      {photo.name} can’t be opened in this browser. JPEG, PNG, WebP, GIF and AVIF work, and HEIC only in Safari.
    </Problem>
  {/each}
  {#if adding.failed.length && !picking}
    {#if adding.failed.some(({ why }) => why === "too_many_entries")}
      <Problem>The photo wasn’t added, because this trip’s journal is full.</Problem>
    {:else}
      <Problem retry={() => add()}>The photo didn’t make it.</Problem>
    {/if}
  {/if}
  {#if photos}
    {#if photos.length}
      <ChoosePhotos
        label="One photo fills the front. Several fill the letters, in the order you choose them."
        photos={photos.map((entry) => ({ id: entry.id, src: small(entry.id), alt: altOf(entry, trip) }))}
        most={lettersIn(town.name)}
        full="Every letter has a photo. Take one out to choose another."
        bind:chosen
      />
    {/if}
  {:else if loading.failed}
    <Problem retry={load}>The photos couldn’t be loaded.</Problem>
  {:else}
    <Loading />
  {/if}
  <div class="add">
    <button type="button" class="soft" disabled={picking} onclick={() => input!.click()}>
      {picking ? "Adding…" : "Add a new photo"}
    </button>
    <span class="quiet">It goes in the journal too.</span>
    <input
      bind:this={input}
      type="file"
      accept="image/*"
      multiple
      hidden
      aria-label="New photos"
      onchange={() => {
        void add([...(input!.files ?? [])]);
        input!.value = "";
      }}
    />
  </div>
  {#snippet actions()}
    <button
      type="submit"
      class="accent"
      disabled={picking || (!before.id && !texts.typed && !rearranged && !saving.failed)}
    >
      {texts.clashes.length ? "Keep this" : removed ? "Add it again" : "Save"}
    </button>
  {/snippet}
</Dialog>

<style>
  figure {
    --tilt: -1deg;

    max-width: 20rem;
    margin: 0.5rem auto 1.5rem;
  }

  .add {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
    margin-top: 1rem;
  }
</style>
