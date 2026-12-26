<!-- Writes a new Booking, or changes one, and adds and removes its files. -->
<script lang="ts">
  import { Refused } from "../../api.ts";
  import { Attempt } from "../../attempt.svelte.ts";
  import { ends, goesElsewhere, kinds } from "../../booking.ts";
  import { reach } from "../../dates.svelte.ts";
  import { Draft, Once, type Added } from "../../once.svelte.ts";
  import AddressAndTown from "../../parts/AddressAndTown.svelte";
  import BothVersions from "../../parts/BothVersions.svelte";
  import Choices from "../../parts/Choices.svelte";
  import Dialog from "../../parts/Dialog.svelte";
  import Field from "../../parts/Field.svelte";
  import Icon from "../../parts/Icon.svelte";
  import Problem from "../../parts/Problem.svelte";
  import { Texts } from "../../texts.svelte.ts";
  import type { Town } from "../../town.ts";
  import { mayChange, MOST_BOOKINGS, MOST_FILES, type Booking, type Kind, type OpenTrip } from "../../trip.svelte.ts";
  import NotSaved from "./NotSaved.svelte";

  interface Props {
    open: OpenTrip;
    /** None to write a new one. */
    booking?: Booking;
    onclose: () => void;
  }
  let { open, booking, onclose }: Props = $props();

  /** In bytes, as in src/routes/booking_files.rs. */
  const LARGEST = 25 * 1024 * 1024;
  /** Why the server didn't take a file. */
  const refusals: Record<string, string> = {
    not_a_file_we_take: "It isn’t a PDF, JPEG, PNG or WebP.",
    too_large: "It is larger than 25 MB.",
    too_many_files: `A booking can have ${MOST_FILES} files at most.`,
  };

  // svelte-ignore state_referenced_locally
  const draft = new Draft<Booking, NewBooking>(booking?.id, (id) => open.trip!.bookings.find((one) => one.id === id));
  const current = $derived(draft.current);
  /** Someone deleted it meanwhile, so this adds it as a new one. */
  const deleted = $derived(draft.deleted);

  const textsOf = (booking?: Booking) => ({
    name: booking?.name ?? "",
    address: booking?.address ?? "",
    endAddress: booking?.endAddress ?? "",
    confirmation: booking?.private?.confirmation ?? "",
  });
  const latest = () => current && textsOf(current);
  /** Everything else, as the fields have it. */
  const restOf = (booking?: Booking) => ({
    kind: booking?.kind ?? ("flight" as Kind),
    startsOn: booking?.startsOn ?? "",
    startTime: booking?.startTime ?? "",
    endsOn: booking?.endsOn ?? "",
    endTime: booking?.endTime ?? "",
    town: (booking?.town ?? null) as Town | null | undefined,
    endTown: (booking?.endTown ?? null) as Town | null | undefined,
    townPicked: booking?.townPicked ?? false,
    endTownPicked: booking?.endTownPicked ?? false,
    travelers: booking?.private?.travelers ?? [],
  });
  type Rest = ReturnType<typeof restOf>;
  /** The Towns go with whether someone picked them. */
  type Part = Exclude<keyof Rest, "townPicked" | "endTownPicked">;

  // Someone else's change leaves alone what is typed here.
  // svelte-ignore state_referenced_locally
  const texts = new Texts(textsOf(booking), latest);
  // svelte-ignore state_referenced_locally
  let before = $state.raw(restOf(booking));
  // svelte-ignore state_referenced_locally
  let now = $state(restOf(booking));

  /** What the server gets of a new one. */
  type NewBooking = ReturnType<typeof textsOf> & Record<Part, unknown>;

  const text = $derived(ends[now.kind]);
  const stored = $derived(deleted ? [] : (current?.private?.files ?? []));
  const travelers = $derived(open.trip!.travelers ?? []);

  /** What the server gets of one of these. A Town that nobody picked is left out, as the server works it out. */
  function sent(part: Part, of: Rest = now) {
    if (part === "town" || part === "endTown") return of[`${part}Picked`] ? (of[part]?.id ?? null) : undefined;
    return of[part] === "" ? null : of[part];
  }
  const isChanged = (part: Part) => `${sent(part)}` !== `${sent(part, before)}`;
  const parts = Object.keys(restOf()).filter((part) => !part.endsWith("Picked")) as Part[];

  interface AddedFile {
    file: File;
    /** So that sending it again adds it once. */
    once: Once<File>;
    /** Why it can't be added. */
    problem?: string;
  }
  let adding = $state.raw<AddedFile[]>([]);
  /** The ids of the files to remove. */
  let removing = $state.raw<string[]>([]);
  /** The name of the file that is on its way. */
  let sending = $state("");

  function pick(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const picked = [...input.files!].map((file) => ({
      file,
      once: new Once<File>(),
      problem: file.size > LARGEST ? refusals.too_large : undefined,
    }));
    adding = [...adding, ...picked];
    // So that the same one can be picked again.
    input.value = "";
  }

  /** Marks a file to be removed, or not after all. */
  const remove = (id: string) =>
    (removing = removing.includes(id) ? removing.filter((other) => other !== id) : [...removing, id]);

  const saving = new Attempt();

  /** Saves everything but the files, and gives whether that worked. */
  async function saveFields(): Promise<boolean> {
    // Whoever keeps someone else's address keeps the Town that came with it.
    for (const { name, keep } of texts.clashes) {
      if (keep !== "theirs" || !current) continue;
      const { town, townPicked, endTown, endTownPicked } = current;
      const kept = name === "address" ? { town, townPicked } : name === "endAddress" ? { endTown, endTownPicked } : {};
      Object.assign(now, kept);
      before = { ...before, ...kept };
    }
    return texts.save(async (rewrites) => {
      if (draft.isNew) {
        const rest = Object.fromEntries(parts.map((part) => [part, sent(part)])) as Record<Part, unknown>;
        const what = { ...rest, ...texts.now };
        const as = await draft.add(what, (what, key) => open.write("POST", "/bookings", what, key));
        // Its files went with the one that was deleted.
        removing = [];
        if (!as) return;
        // It was there since an earlier try, so what was written after that is a change.
        texts.startFrom(as);
        rewrites = texts.rewrites;
        const changed = parts.filter((part) => JSON.stringify(as[part]) !== JSON.stringify(rest[part]));
        await change({ ...rewrites, ...Object.fromEntries(changed.map((part) => [part, rest[part]])) });
        return;
      }
      // Only what was changed here, so that someone else's change to the rest stays.
      const changed: Record<string, unknown> = { ...rewrites };
      for (const part of parts) if (isChanged(part)) changed[part] = sent(part);
      await change(changed);
    });
  }

  async function change(changed: Record<string, unknown>) {
    if (Object.keys(changed).length) await draft.change((id) => open.write("PATCH", `/bookings/${id}`, changed));
  }

  const save = () =>
    saving.make(async () => {
      if (!(await saveFields())) return;
      // That much is saved, whatever happens to the files.
      if (current) {
        const { town, townPicked, endTown, endTownPicked } = current;
        Object.assign(now, { town, townPicked, endTown, endTownPicked });
      }
      before = { ...now, travelers: [...now.travelers] };
      texts.startFrom(texts.now);

      let refused = false;
      try {
        for (const file of removing) {
          await open.write("DELETE", `/bookings/${draft.id}/files/${file}`).catch((error) => {
            // Someone else was faster.
            if (!(error instanceof Refused && error.code === "not_found")) throw error;
          });
          removing = removing.filter((other) => other !== file);
        }
        for (const added of adding.filter(({ problem }) => !problem)) {
          const { file } = added;
          sending = file.name;
          try {
            const path = `/bookings/${draft.id}/files?name=${encodeURIComponent(file.name)}`;
            await added.once.add(file, (file, key) => open.send<Added>(path, file, key));
            adding = adding.filter((other) => other !== added);
          } catch (error) {
            const problem = error instanceof Refused ? refusals[error.code] : undefined;
            if (!problem) throw error;
            adding = adding.map((other) => (other === added ? { ...added, problem } : other));
            refused = true;
          }
        }
      } finally {
        sending = "";
      }
      if (!refused) onclose();
    });
</script>

{#snippet when(name: "start" | "end", on: "startsOn" | "endsOn", at: "startTime" | "endTime", required: boolean)}
  <div class="when">
    <Field
      label={text && !goesElsewhere(now.kind) ? text[name] : "Date"}
      type="date"
      {required}
      min={name === "end" && now.kind !== "flight" && now.kind !== "train" ? now.startsOn || reach.min : reach.min}
      max={reach.max}
      bind:value={now[on]}
      onchange={() => {
        // Most arrive on the day they leave.
        if (name === "start" && (now.kind === "flight" || now.kind === "train") && !now.endsOn)
          now.endsOn = now.startsOn;
      }}
    />
    <Field label={text && !goesElsewhere(now.kind) ? `${text[name]} time` : "Time"} type="time" bind:value={now[at]} />
  </div>
{/snippet}

<Dialog
  title={draft.isNew ? "Add a booking" : "Edit this booking"}
  bind:open={() => true, onclose}
  onsubmit={save}
  busy={saving.busy && !sending}
  typed={texts.typed || parts.some(isChanged) || adding.length > 0 || removing.length > 0}
>
  {#if saving.failed === "invalid"}
    <Problem>It needs a name on one line, and dates that exist.</Problem>
  {:else if saving.failed === "ends_before_start"}
    <Problem>It ends before it starts. Have a look at the dates and times.</Problem>
  {:else if saving.failed === "too_many_bookings"}
    <Problem>A trip can have {MOST_BOOKINGS} bookings at most.</Problem>
  {:else if !(deleted && saving.failed === "not_found")}
    <NotSaved {saving} {open} />
  {/if}
  {#if deleted && mayChange(open.trip!) && !open.gone}
    <Problem>
      Someone deleted this booking and its files. What you typed is still here, and you can add it as a new one.
    </Problem>
  {/if}

  {#if texts.clashes.length}
    <BothVersions
      {texts}
      labels={{
        name: "Name",
        address: "Address",
        endAddress: `Address (${text?.end.toLowerCase()})`,
        confirmation: "Confirmation number",
      }}
    />
  {:else}
    <Choices label="Kind" options={kinds} bind:value={now.kind} />
    <Field label="Name" bind:value={texts.now.name} required maxlength={120} autocomplete="off" />
    {#if text && goesElsewhere(now.kind)}
      <fieldset>
        <legend>{text.start}</legend>
        <AddressAndTown
          trip={open.trip!.id}
          bind:address={texts.now.address}
          bind:town={now.town}
          bind:picked={now.townPicked}
        />
        {@render when("start", "startsOn", "startTime", true)}
      </fieldset>
      <fieldset>
        <legend>{text.end}</legend>
        {#if now.kind === "car"}<p class="quiet">Leave the address empty if it is the same.</p>{/if}
        <AddressAndTown
          trip={open.trip!.id}
          bind:address={texts.now.endAddress}
          bind:town={now.endTown}
          bind:picked={now.endTownPicked}
        />
        {@render when("end", "endsOn", "endTime", !!now.endTime)}
      </fieldset>
    {:else}
      <AddressAndTown
        trip={open.trip!.id}
        bind:address={texts.now.address}
        bind:town={now.town}
        bind:picked={now.townPicked}
      />
      {@render when("start", "startsOn", "startTime", true)}
      {#if text}{@render when("end", "endsOn", "endTime", true)}{/if}
    {/if}

    <fieldset>
      <legend>For</legend>
      {#each travelers as { id, username } (id)}
        <label class="check"><input type="checkbox" value={id} bind:group={now.travelers} />{username}</label>
      {:else}
        <p class="quiet">
          Nobody is going on this trip yet. Say who is with the “{open.trip!.role === "owner"
            ? "Share"
            : "Who’s going"}” button on top.
        </p>
      {/each}
    </fieldset>

    <Field label="Confirmation number" bind:value={texts.now.confirmation} maxlength={60} autocomplete="off" />
    <div class="files" role="group" aria-label="Files">
      <ul>
        {#each stored as { id, name } (id)}
          <li>
            <Icon name="file" />
            <span class={{ gone: removing.includes(id) }}>{name}</span>
            <button type="button" class="soft" onclick={() => remove(id)}>
              {removing.includes(id) ? "Keep" : "Remove"}<span class="spoken">: {name}</span>
            </button>
          </li>
        {/each}
        {#each adding as added (added)}
          <li>
            <Icon name="file" />
            <span>
              {added.file.name}
              {#if added.problem}<strong role="alert">This can’t be added. {added.problem}</strong>{/if}
            </span>
            <button type="button" class="soft" onclick={() => (adding = adding.filter((other) => other !== added))}>
              Remove<span class="spoken">: {added.file.name}</span>
            </button>
          </li>
        {/each}
      </ul>
      <label class="button">
        <input
          type="file"
          multiple
          accept="application/pdf,image/jpeg,image/png,image/webp"
          class="spoken"
          onchange={pick}
        />
        Add files
      </label>
      <p class="quiet">PDFs or images, up to 25 MB each</p>
    </div>
    <p class="quiet">The confirmation number and files are visible to the owner, editors and travelers only.</p>
  {/if}
  <p role="status">{sending ? `Adding ${sending}…` : ""}</p>
  {#snippet actions()}
    <button type="submit" class="accent" disabled={saving.busy}>
      {texts.clashes.length ? "Keep this" : draft.isNew ? "Add it" : "Save"}
    </button>
  {/snippet}
</Dialog>

<style>
  fieldset {
    min-width: 0;
    margin: 0 0 1.1rem;
    padding: 0;
    border: 0;
  }

  legend {
    margin-bottom: 0.35rem;
    padding: 0;
    font-size: 1.1rem;
    font-weight: 700;
  }

  .when {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 9.5rem), 1fr));
    gap: 0 1rem;
  }

  .files {
    display: grid;
    justify-items: center;
    margin-bottom: 1.1rem;
    padding: 1.1rem;
    border: 2px dashed var(--edge-line);
    border-radius: var(--round);
    text-align: center;
  }

  .files p {
    margin: 0.5rem 0 0;
  }

  .files .button {
    position: relative;
  }

  .files .button:has(:focus-visible) {
    outline: 3px solid var(--deep);
    outline-offset: 2px;
    box-shadow: 0 0 0 2px var(--light);
  }

  ul {
    display: grid;
    gap: 0.6rem;
    width: 100%;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  ul:not(:empty) {
    margin-bottom: 1rem;
  }

  li {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    text-align: start;
  }

  li > span {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  li button {
    /* Its words are also read out, so they stand still. */
    position: relative;
    flex: none;
    padding-inline: 0.9rem;
  }

  li strong {
    display: block;
    color: var(--accent);
  }

  .gone {
    text-decoration: line-through;
  }

  [role="status"]:empty {
    display: none;
  }
</style>
