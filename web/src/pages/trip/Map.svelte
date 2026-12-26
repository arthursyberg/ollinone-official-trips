<!-- The Towns of a Trip on a map, and beside it what happens in each. -->
<script lang="ts">
  import { tick } from "svelte";
  import { ends } from "../../booking.ts";
  import { short } from "../../dates.svelte.ts";
  import Empty from "../../parts/Empty.svelte";
  import Icon from "../../parts/Icon.svelte";
  import RouteMap from "../../parts/RouteMap.svelte";
  import { whereIs } from "../../town.ts";
  import { isMoment, type Item } from "../../trip.svelte.ts";
  import { count, daysInWords } from "../../words.ts";
  import type { TabProps } from "./tabs.ts";

  let { trip }: TabProps = $props();

  const names = $derived(trip.route.towns.map(({ town }) => town.name));
  const towns = $derived(
    trip.route.towns.map(({ town, days }) => {
      const there = trip.days.flatMap(({ items, number, date }) => {
        const here = items.filter((item) => item.town?.id === town.id && (isMoment(item) || !item.skipped));
        return here.length ? [{ number, date, items: here }] : [];
      });
      const items = there.flatMap(({ items }) => items);
      const bookings = new Set(items.flatMap((item) => (isMoment(item) ? item.booking : []))).size;
      const stops = items.filter((item) => !isMoment(item)).length;
      const how = [stops && plural(stops, "stop"), bookings && plural(bookings, "booking")].filter(Boolean);
      // Portland in Oregon isn't the one in Maine.
      const twice = names.filter((name) => name === town.name).length > 1;
      return { town, there, about: [twice && whereIs(town), daysInWords(days), ...how].filter(Boolean).join(", ") };
    }),
  );
  /** What the line on the map says. */
  const journey = $derived(
    trip.route.legs
      .map(({ from, to, flight }, i, legs) => {
        const start = legs[i - 1]?.to === from ? "" : `${i ? "; " : ""}from ${names[from]}`;
        return `${start}, ${flight ? "by flight " : ""}to ${names[to]}`;
      })
      .join(""),
  );

  /** The id of the Town that is open. */
  let open = $state<number>();
  const opened = $derived.by(() => {
    const at = trip.route.towns.findIndex(({ town }) => town.id === open);
    return at < 0 ? undefined : at;
  });
  let list = $state<HTMLElement>();

  function toggle(town: number) {
    const { id } = trip.route.towns[town]!.town;
    open = open === id ? undefined : id;
  }
  /** Pressed on the map, so the list may have to scroll to it. */
  async function openOnMap(town: number) {
    toggle(town);
    await tick();
    if (open !== undefined) list?.children[town]?.scrollIntoView({ block: "nearest" });
  }

  function plural(number: number, one: string) {
    return `${number} ${one}${number === 1 ? "" : "s"}`;
  }

  function nameOf(item: Item) {
    if (!isMoment(item)) return item.name;
    const booking = trip.bookings.find(({ id }) => id === item.booking)!;
    const what = item.moment === "night" ? "night" : ends[booking.kind]?.[item.moment].toLowerCase();
    return booking.name + (what ? `, ${what}` : "");
  }
</script>

{#if towns.length}
  <div class="page">
    <div class="frame">
      <div class="print">
        <RouteMap route={trip.route} label="Map of the trip" {opened} onopen={openOnMap} />
      </div>
    </div>
    <section aria-labelledby="towns">
      <h2 id="towns">{count(towns.length, "town")}</h2>
      {#if journey}<p class="spoken">The route goes {journey}.</p>{/if}
      <ol class="rows" bind:this={list}>
        {#each towns as { town, there, about }, i (town.id)}
          <li class={{ opened: i === opened }}>
            <h3>
              <button class="bare" aria-expanded={i === opened} onclick={() => toggle(i)}>
                <span class="number">{i + 1}</span>
                <span class="name">{town.name}<span class="quiet">{about}</span></span>
                <Icon name={i === opened ? "up" : "down"} />
              </button>
            </h3>
            {#if i === opened}
              <div class="there">
                {#each there as { number, date, items } (number)}
                  <h4>Day {number}{date ? `, ${short(date)}` : ""}</h4>
                  <ul>
                    {#each items as item (item.id)}
                      <li>
                        {#if item.time}<time datetime={item.time}>{item.time}</time>{/if}
                        {nameOf(item)}
                      </li>
                    {/each}
                  </ul>
                {/each}
              </div>
            {/if}
          </li>
        {/each}
      </ol>
    </section>
  </div>
{:else}
  <Empty title="No towns to show yet">
    <p>Once something on a day has an address or a town, it shows here on a map.</p>
    <a class="button" href="/trips/{trip.id}">Go to the plan</a>
  </Empty>
{/if}

<style>
  .page {
    display: grid;
    grid-template-columns: minmax(0, 2.4fr) minmax(17rem, 1fr);
    gap: 2.5rem;
    align-items: start;
  }

  .frame {
    padding: 0.55rem 0.55rem 0.2rem;
    background: #fff;
    box-shadow: var(--shadow);
  }

  /* Never all of a screen, so that a finger beside it can still scroll the page. */
  .print {
    height: clamp(12rem, 46vw, 72svh);
  }

  ol > li {
    padding: 0.35rem 0;
    scroll-margin: 1rem;
  }

  h3 {
    margin: 0;
  }

  h3 button {
    display: flex;
    justify-content: start;
    gap: 0.9rem;
    width: 100%;
    padding: 0.4rem 0.25rem;
    font: inherit;
    text-align: left;
  }

  .number {
    display: grid;
    flex: none;
    place-items: center;
    width: 2.1rem;
    height: 2.1rem;
    border-radius: 50%;
    background: var(--accent);
    color: var(--light);
    font-size: 1rem;
  }

  .opened .number {
    background: var(--deep);
  }

  .name {
    flex: 1;
    min-width: 0;
    line-height: 1.3;
  }

  .name .quiet {
    display: block;
    margin-top: 0.15rem;
    font-size: 1rem;
    font-weight: 400;
  }

  .there {
    padding: 0.1rem 0 0.75rem 3.25rem;
  }

  h4 {
    margin: 0.6rem 0 0.1rem;
    color: var(--quiet);
    font-size: 0.95rem;
    font-weight: 600;
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  ul li {
    padding: 0.2rem 0;
  }

  time {
    font-weight: 700;
  }

  @media (max-width: 56rem) {
    .page {
      grid-template-columns: minmax(0, 1fr);
      gap: 1.75rem;
    }

    .print {
      height: clamp(12rem, 68vw, 62svh);
    }
  }
</style>
