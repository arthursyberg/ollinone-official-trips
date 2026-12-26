<!-- Says what is in the way when a Day can't be removed because of its Journal entries. -->
<script lang="ts">
  import { api, Refused } from "../../api.ts";
  import { creditOf, isPhoto, type Entry } from "../../journal.ts";
  import Problem from "../../parts/Problem.svelte";
  import type { Day, Trip } from "../../trip.svelte.ts";

  let { trip, day }: { trip: Trip; day: Day } = $props();

  let entries = $state<Entry[]>([]);
  $effect(() => {
    const { id } = day;
    api<Entry[]>("GET", `/api/trips/${trip.id}/journal`).then(
      (all) => (entries = all.filter((entry) => entry.day === id)),
      (error) => {
        if (!(error instanceof Refused)) throw error;
      },
    );
  });

  const count = (number: number, what: string) => (number ? [`${number} ${what}${number === 1 ? "" : "s"}`] : []);
  const and = (parts: string[]) => new Intl.ListFormat("en-US").format(parts);
  const photos = $derived(entries.filter(isPhoto).length);
  const what = $derived(and([...count(entries.length - photos, "note"), ...count(photos, "photo")]));
  const whose = $derived(and([...new Set(entries.map((entry) => (entry.mine ? "you" : creditOf(entry))))]));
</script>

<Problem>
  Day {day.number} has {what || "notes or photos"}{whose && ` by ${whose}`} in the
  <a href="/trips/{trip.id}/journal">Journal</a>, so it can’t be removed. Whoever added them can move them to another
  day, and they or the trip’s owner can remove them.
</Problem>

<style>
  a {
    /* Room for a finger. */
    padding-block: 0.6rem;
  }
</style>
