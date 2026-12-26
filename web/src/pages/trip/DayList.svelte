<!-- The Days of a Trip side by side, to jump to one or add one, and when it starts. -->
<script lang="ts">
  import { short } from "../../dates.svelte.ts";
  import { mayChange } from "../../trip.svelte.ts";
  import { typed } from "../../typed.svelte.ts";
  import type { TabProps } from "./tabs.ts";
  import StartDate from "./StartDate.svelte";

  let { trip, open, onadd }: TabProps & { onadd: () => void } = $props();

  let moving = $state(false);
</script>

<div>
  {#if !trip.startsOn}<p class="quiet">No dates yet</p>{/if}
  {#if mayChange(trip)}
    <button class="soft wide" onclick={() => (moving = true)}>
      {trip.startsOn ? "Move the trip" : "Set the start date"}
    </button>
  {/if}
  <nav aria-label="Days">
    <ol>
      {#each trip.days as day (day.id)}
        <li>
          <a href="#day-{day.id}">
            <strong>Day {day.number}</strong>
            {#if day.date}<span>{short(day.date)}</span>{/if}
          </a>
        </li>
      {/each}
    </ol>
  </nav>
  {#if mayChange(trip)}<button class="outline wide" onclick={onadd}>Add a day</button>{/if}
</div>

{#if moving && (mayChange(trip) || typed.any)}<StartDate {trip} {open} bind:shown={moving} />{/if}

<style>
  p {
    margin-bottom: 0.5rem;
  }

  ol {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 8rem), 1fr));
    gap: 0.6rem;
    margin: 0.6rem 0;
    padding: 0;
    list-style: none;
  }

  a {
    display: flex;
    flex-direction: column;
    justify-content: center;
    height: 100%;
    min-height: 2.75rem;
    padding: 0.6rem 1rem;
    border-radius: var(--round);
    background: var(--panel);
    font-size: 1rem;
    line-height: 1.6;
    text-decoration: none;
  }

  .outline {
    color: var(--accent);
  }

  @media (min-width: 52.01rem) {
    ol {
      grid-template-columns: 1fr;
    }
  }
</style>
