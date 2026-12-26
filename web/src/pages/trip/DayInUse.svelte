<!-- Says what is in the way when a Day can't be removed because of its Bookings or Journal entries. -->
<script lang="ts">
  import { api, Refused } from "../../api.ts";
  import { creditOf, isPhoto, type Entry } from "../../journal.ts";
  import Problem from "../../parts/Problem.svelte";
  import { isMoment, type Day, type Trip } from "../../trip.svelte.ts";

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

  /** The names of what is booked for it. A stay is also on the nights between its ends. */
  const booked = $derived.by(() => {
    const items = trip.days.find(({ id }) => id === day.id)?.items ?? [];
    const on = new Set(items.filter(isMoment).map(({ booking }) => booking));
    return trip.bookings.filter(({ id }) => on.has(id)).map(({ name }) => name);
  });

  const count = (number: number, what: string) => (number ? [`${number} ${what}${number === 1 ? "" : "s"}`] : []);
  const and = (parts: string[]) => new Intl.ListFormat("en-US").format(parts);
  const photos = $derived(entries.filter(isPhoto).length);
  const what = $derived(and([...count(entries.length - photos, "note"), ...count(photos, "photo")]));
  const whose = $derived(and([...new Set(entries.map((entry) => (entry.mine ? "you" : creditOf(entry))))]));
</script>

<Problem>
  Day {day.number} can’t be removed yet.
  {#if booked.length}
    {and(booked)}
    {booked.length === 1 ? "is" : "are"} on it: give {booked.length === 1 ? "it" : "them"} other dates, or delete
    {booked.length === 1 ? "it" : "them"}, in <a href="/trips/{trip.id}/bookings">Bookings</a>.
  {/if}
  {#if entries.length}
    It has {what} by {whose} in the <a href="/trips/{trip.id}/journal">Journal</a>: whoever added them can move them to
    another day, and they or the trip’s owner can remove them.
  {/if}
</Problem>

<style>
  a {
    /* Room for a finger. */
    padding-block: 0.6rem;
  }
</style>
