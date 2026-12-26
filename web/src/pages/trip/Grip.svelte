<!--
  What a Stop is dragged by. Only for a mouse or a finger, as there are buttons
  for everything it does.
-->
<script lang="ts">
  import Icon from "../../parts/Icon.svelte";
  import type { Stop } from "../../trip.svelte.ts";
  import type { Planner } from "./planner.svelte.ts";

  let { stop, planner }: { stop: Stop; planner: Planner } = $props();
</script>

<span aria-hidden="true" title="Drag to move" onpointerdown={(event) => planner.grab(event, stop)}>
  <Icon name="grip" />
</span>

<style>
  span {
    display: grid;
    flex: none;
    place-items: center;
    width: 2.75rem;
    height: 2.75rem;
    color: var(--quiet);
    cursor: grab;
    /* A finger here drags the Stop, and anywhere else it scrolls the page. */
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
  }

  span:active {
    cursor: grabbing;
  }
</style>
