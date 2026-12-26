<!-- Writes a new Stop or Idea, or changes one. -->
<script lang="ts">
  import { Attempt } from "../../attempt.svelte.ts";
  import AddressAndTown from "../../parts/AddressAndTown.svelte";
  import BothVersions from "../../parts/BothVersions.svelte";
  import Dialog from "../../parts/Dialog.svelte";
  import Field from "../../parts/Field.svelte";
  import Problem from "../../parts/Problem.svelte";
  import { Texts } from "../../texts.svelte.ts";
  import { MOST_STOPS, type Stop } from "../../trip.svelte.ts";
  import NotSaved from "./NotSaved.svelte";
  import type { Town } from "../../town.ts";
  import type { Planner } from "./planner.svelte.ts";

  interface Props {
    planner: Planner;
    /** None to write a new one. */
    stop?: Stop;
    /** The id of the Day it is on or goes on, or `null` for the Ideas. */
    day: string | null;
  }
  let { planner, stop, day }: Props = $props();

  const open = $derived(planner.open);
  // Someone else's change leaves alone what is typed here.
  // svelte-ignore state_referenced_locally
  const texts = new Texts(textsOf(stop), () => stop && textsOf(planner.find(stop.id)));
  // svelte-ignore state_referenced_locally
  const timeBefore = stop?.time ?? "";
  let time = $state(timeBefore);
  // svelte-ignore state_referenced_locally
  let townBefore = $state.raw(stop?.town ?? null);
  // svelte-ignore state_referenced_locally
  let town = $state.raw<Town | null | undefined>(townBefore);

  function textsOf(stop?: Stop) {
    return { name: stop?.name ?? "", address: stop?.address ?? "", note: stop?.note ?? "" };
  }

  /** Someone deleted it meanwhile, so this adds it as a new one. */
  const deleted = $derived(!!stop && !planner.find(stop.id));
  // svelte-ignore state_referenced_locally
  let home = $state(day);
  // Where it is, or was when it was deleted.
  $effect.pre(() => {
    if (!deleted) home = day;
  });
  /** The Day a new one is for went to the Ideas with all it had, so this goes there too. */
  const removed = $derived((!stop || deleted) && home !== null && !open.trip!.days.some(({ id }) => id === home));
  /** What it was for is gone, but it can still be added. */
  const homeless = $derived((removed || deleted) && planner.allowed && !open.gone);
  const title = $derived.by(() => {
    if (stop && !deleted) return day ? "Edit this stop" : "Edit this idea";
    const number = open.trip!.days.find(({ id }) => id === home)?.number;
    return number ? `Add a stop to Day ${number}` : "Add an idea";
  });

  /** Left out while the Town in the address isn't known yet, so that the server works it out. */
  const place = () => (town === undefined ? undefined : (town?.id ?? null));

  const saving = new Attempt();
  const save = () =>
    saving.make(async () => {
      // Whoever keeps someone else's address keeps the Town that came with it.
      if (stop && texts.clashes.some(({ name, keep }) => name === "address" && keep === "theirs")) {
        town = planner.find(stop.id)?.town;
        townBefore = town ?? null;
      }
      if (stop && !deleted) {
        const saved = await texts.save(async (rewrites) => {
          // Only what was changed here, so that someone else's change to the rest stays.
          const changed = {
            ...rewrites,
            ...(time !== timeBefore && { time: time || null }),
            ...((rewrites.address || town?.id !== townBefore?.id) && { town: place() }),
          };
          if (Object.keys(changed).length) await open.write("PATCH", `/stops/${stop.id}`, changed);
        });
        if (!saved) return;
      } else {
        // Through the texts, as someone may have been choosing between two versions of one.
        await texts.save(() =>
          open.write("POST", "/stops", {
            day: removed ? null : home,
            time: time || null,
            ...texts.now,
            town: place(),
          }),
        );
      }
      planner.writing = undefined;
    });
</script>

<Dialog
  {title}
  bind:open={() => true, () => (planner.writing = undefined)}
  onsubmit={save}
  typed={texts.typed || time !== timeBefore || town?.id !== townBefore?.id}
>
  {#if saving.failed === "invalid"}
    <Problem>It needs a name, on one line.</Problem>
  {:else if saving.failed === "too_many_stops"}
    <Problem>A trip can have {MOST_STOPS.toLocaleString("en-US")} stops and ideas at most.</Problem>
  {:else if !(homeless && saving.failed === "not_found")}
    <NotSaved {saving} {open} />
  {/if}
  {#if homeless && removed}
    <Problem>Someone removed that day. What you typed is still here, and goes to Ideas when you add it.</Problem>
  {:else if homeless}
    <Problem>
      Someone deleted this {home ? "stop" : "idea"}. What you typed is still here, and you can add it as a new one.
    </Problem>
  {/if}
  {#if texts.clashes.length}
    <BothVersions {texts} labels={{ name: "Name", address: "Address", note: "Note" }} />
  {:else}
    <Field label="Name" bind:value={texts.now.name} required maxlength={120} autocomplete="off" />
    <Field label="Time" type="time" bind:value={time} hint="Leave it empty if any time will do." />
    <AddressAndTown trip={open.trip!.id} bind:address={texts.now.address} bind:town />
    <Field label="Note" rows={3} maxlength={5000} bind:value={texts.now.note} />
  {/if}
  {#snippet actions()}
    <button type="submit" class="accent">
      {texts.clashes.length ? "Keep this" : stop && !deleted ? "Save" : "Add it"}
    </button>
  {/snippet}
</Dialog>
