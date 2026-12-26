<!-- A Stop on a Day, with the buttons that change it. -->
<script lang="ts">
  import { tick } from "svelte";
  import Icon from "../../parts/Icon.svelte";
  import Menu from "../../parts/Menu.svelte";
  import type { Stop } from "../../trip.svelte.ts";
  import Grip from "./Grip.svelte";
  import type { Planner } from "./planner.svelte.ts";
  import Where from "./Where.svelte";

  let { stop, planner }: { stop: Stop; planner: Planner } = $props();

  let buttons = $state<HTMLElement>();
  const up = $derived(planner.canStep(stop, -1));
  const down = $derived(planner.canStep(stop, 1));

  /** Moving a row takes the focus off its buttons, so this gives it back. */
  async function step(event: MouseEvent, by: -1 | 1) {
    const pressed = event.currentTarget as HTMLButtonElement;
    await planner.step(stop, by);
    await tick();
    const usable = [...(buttons?.querySelectorAll<HTMLButtonElement>(":scope > button:not(:disabled)") ?? [])];
    (usable.includes(pressed) ? pressed : usable[0])?.focus();
  }
</script>

<div class={["stop", { skipped: stop.skipped }]}>
  <p class="time">
    {#if stop.time}<time datetime={stop.time}>{stop.time}</time>{:else}Any time{/if}
  </p>
  <div class="what">
    <h3>{stop.name}</h3>
    {#if stop.skipped}<p class="mark">Skipped</p>{/if}
    <Where {stop} />
    {#if stop.note}<p class="quiet note">{stop.note}</p>{/if}
  </div>
  {#if planner.allowed}<div class="actions" bind:this={buttons}>
      <Grip {stop} {planner} />
      {#if !stop.time}
        <button class="bare" aria-label="Move {stop.name} up" disabled={!up} onclick={(event) => step(event, -1)}>
          <Icon name="up" />
        </button>
        <button class="bare" aria-label="Move {stop.name} down" disabled={!down} onclick={(event) => step(event, 1)}>
          <Icon name="down" />
        </button>
      {/if}
      <Menu label="More for {stop.name}">
        <button onclick={() => (planner.writing = { stop })}>Edit</button>
        {#if stop.time && up}<button onclick={(event) => step(event, -1)}>Move up</button>{/if}
        {#if stop.time && down}<button onclick={(event) => step(event, 1)}>Move down</button>{/if}
        {#if planner.open.trip!.days.length > 1}
          <button onclick={() => (planner.choosing = stop)}>Move to another day</button>
        {/if}
        <button onclick={() => planner.send(stop, null)}>Move to Ideas</button>
        <button onclick={() => planner.skip(stop, !stop.skipped)}>
          {stop.skipped ? "Mark as not skipped" : "Mark as skipped"}
        </button>
        <button onclick={() => (planner.deleting = stop)}>Delete this stop</button>
      </Menu>
    </div>{/if}
</div>

<style>
  .stop {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 1rem;
  }

  p,
  h3 {
    margin: 0;
  }

  .time {
    flex: 0 0 4.5rem;
    color: var(--accent);
    font-size: 1.1rem;
    font-weight: 700;
    line-height: 1.4;
  }

  .what {
    flex: 1 1 8rem;
    min-width: 0;
  }

  .note {
    white-space: pre-line;
  }

  .skipped h3 {
    text-decoration: line-through;
  }

  .mark {
    font-size: 0.95em;
    font-weight: 600;
  }

  .actions {
    display: flex;
    flex: none;
    align-items: center;
    margin-left: auto;
  }
</style>
