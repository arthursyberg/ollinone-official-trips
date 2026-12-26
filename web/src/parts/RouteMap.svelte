<!--
  A map of the Towns of a Trip and the Route that joins them. It moves and
  zooms by touch, mouse, keys and buttons. With `still` it is a picture, for
  where it is small: nothing on it moves, and its towns have no numbers.

  It is as large as the box it stands in, which needs a height, and wears the
  color set around it. Whatever it shows has to be in words beside it too.
-->
<script lang="ts">
  import { untrack } from "svelte";
  import { draw, needed, type Box, type Style } from "../map/draw.ts";
  import { inView, markersFor, type Marker } from "../map/markers.ts";
  import { loadTile } from "../map/tiles.ts";
  import { kept, lines, onMap, project, whole, worldAt, zoomed, type Point, type View } from "../map/view.ts";
  import type { Route } from "../trip.svelte.ts";
  import Icon from "./Icon.svelte";
  import Problem from "./Problem.svelte";

  interface Props {
    route: Route;
    /** What it is a map of, for a screen reader. */
    label: string;
    still?: boolean;
    /** The Town that is open, by its place in the Route. The map moves to it if it isn't in view. */
    opened?: number;
    /** Someone pressed the marker of a Town. */
    onopen?: (town: number) => void;
  }
  let { route, label, still = false, opened, onopen }: Props = $props();

  /** The drawing reaches this far over the edge, so that there is something to see while it is moved. */
  const spare = $derived(still ? 0 : 160);
  /** One press of a button or key: a step of the zoom, or this much of the map. */
  const STEP = 1;
  const SHARE = 0.3;

  const id = $props.id();
  let frame = $state<HTMLElement>()!;
  let canvas: HTMLCanvasElement;
  let [width, height] = $state([0, 0]);
  const size = $derived({ width, height });
  const path = $derived(lines(route));

  let view = $state.raw<View>();
  /** Whether someone moved it, so that it isn't put back when something changes. */
  let moved = $state(false);
  /** The view that the drawing is of, and the markers that were worked out for it. */
  let drawing = $state.raw<View>();
  let markers = $state.raw<Marker[]>([]);
  let failed = $state(false);

  /** How large 1rem is, which is more on a television. */
  const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize);
  /** All of the Route, but where the map is narrow, beside the buttons and not under them. */
  function all() {
    if (still) return whole(route, size, { x: 60, y: 30 });
    const aside = width < 40 * rem() ? 4 * rem() : 0;
    const beside = whole(route, { width: width - aside, height }, { x: Math.min(90, width / 8), y: 45 });
    return kept({ ...beside, x: beside.x + aside / 2 / worldAt(beside.zoom) }, size);
  }

  // All of the Route, unless someone looks at something else.
  const towns = $derived(route.towns.map(({ town }) => town.id).join());
  $effect.pre(() => {
    void towns;
    if (!width || !height) return;
    const now = untrack(() => view);
    view = untrack(() => moved) && now ? kept(now, size) : all();
  });

  // Moving only shifts what is drawn already. It is drawn anew once it rests,
  // or before anyone sees beyond its edge or how coarse it got.
  $effect(() => {
    void [route, opened, still];
    if (!view || !width) return;
    const now = drawing;
    const shift = now && onMap(now, view);
    const times = now ? 2 ** (view.zoom - now.zoom) : 0;
    const reaches =
      !!shift &&
      times > 0.6 &&
      times < 1.8 &&
      Math.abs(shift.x) <= (width / 2 + spare) * times - width / 2 &&
      Math.abs(shift.y) <= (height / 2 + spare) * times - height / 2;
    if (!reaches) return void untrack(redraw);
    if (now === view) return;
    const resting = setTimeout(redraw, 120);
    return () => clearTimeout(resting);
  });
  $effect(() => {
    void [route, opened, size, still];
    untrack(redraw);
  });
  // The first names may be drawn before their font is here.
  $effect(() => void document.fonts.ready.then(redraw));
  // It wears what <html> or anything in between wears.
  $effect(() => {
    const change = new MutationObserver(redraw);
    for (let around: Element | null = frame; around; around = around.parentElement)
      change.observe(around, { attributeFilter: ["data-colors"] });
    return () => change.disconnect();
  });

  function style(): Style {
    const css = getComputedStyle(frame);
    const color = (name: string) => css.getPropertyValue(`--${name}`);
    return {
      ...{ sea: color("sea"), land: color("land"), shore: color("light"), border: color("border") },
      ...{ region: color("region"), road: color("road"), rail: color("rail"), route: color("accent") },
      name: color("quiet"),
      ...{ font: css.fontFamily, rem: rem() },
    };
  }

  function redraw() {
    if (!view || !width || !height || !canvas) return;
    const context = canvas.getContext("2d")!;
    const large = { width: width + 2 * spare, height: height + 2 * spare };
    // More than two to a pixel can't be seen, and takes a phone long.
    const ratio = Math.min(2, devicePixelRatio);
    const [across, down] = [Math.round(large.width * ratio), Math.round(large.height * ratio)];
    if (canvas.width !== across || canvas.height !== down) [canvas.width, canvas.height] = [across, down];
    const now = style();
    context.font = `700 ${(still ? 0.9 : 1) * now.rem}px ${now.font}`;
    const found = markersFor(route, path, {
      ...{ view, size, opened, together: !still },
      wide: (still ? 0.9 : 2) * now.rem,
      wider: 3.4 * now.rem,
      line: 1.4 * now.rem,
      measure: (name) => context.measureText(name).width + 2,
    });
    markers = found.markers;
    const taken = still ? found.taken : [...found.taken, buttons()];
    context.setTransform(ratio, 0, 0, ratio, across / 2, down / 2);
    draw(context, view, large, now, path, taken, still);
    drawing = view;
    load();
  }

  /** What the buttons cover, seen from the middle. */
  function buttons(): Box {
    const [right, bottom] = [width / 2, height / 2];
    return { left: right - 4 * rem(), top: bottom - 7 * rem(), right, bottom };
  }

  let waiting = 0;
  function load() {
    const round = ++waiting;
    const large = { width: width + 2 * spare, height: height + 2 * spare };
    const missing = needed(view!, large).flatMap(({ level, x, y }) => loadTile(level, x, y) ?? []);
    if (!missing.length) failed = false;
    let soon = false;
    for (const tile of missing) {
      tile.then(
        () => {
          // Those that arrive together are drawn together.
          if (soon) return;
          soon = true;
          setTimeout(() => round === waiting && redraw(), 50);
        },
        () => round === waiting && (failed = true),
      );
    }
  }

  /** Goes to another view, in a moment or at once for those who prefer less motion. */
  let going = 0;
  function go(to: View) {
    moved = true;
    cancelAnimationFrame(going);
    if (!view || matchMedia("(prefers-reduced-motion: reduce)").matches) return void (view = to);
    const from = view;
    const way = { x: to.x - from.x - Math.round(to.x - from.x), y: to.y - from.y, zoom: to.zoom - from.zoom };
    let began: number | undefined;
    const next = (time: number) => {
      began ??= time;
      const part = Math.min(1, (time - began) / 250);
      if (part === 1) return void (view = to);
      const eased = 1 - (1 - part) ** 3;
      view = kept({ x: from.x + way.x * eased, y: from.y + way.y * eased, zoom: from.zoom + way.zoom * eased }, size);
      going = requestAnimationFrame(next);
    };
    going = requestAnimationFrame(next);
  }
  $effect(() => () => cancelAnimationFrame(going));

  function set(to: View) {
    cancelAnimationFrame(going);
    moved = true;
    view = to;
  }

  const zoom = (by: number) => go(zoomed(view!, by, size));
  const move = (x: number, y: number) => {
    const world = worldAt(view!.zoom);
    go(kept({ ...view!, x: view!.x + (x * SHARE * width) / world, y: view!.y + (y * SHARE * height) / world }, size));
  };
  const back = () => {
    go(all());
    moved = false;
  };

  // A Town that is opened elsewhere comes into view, with a marker of its own.
  $effect(() => {
    if (opened === undefined || !route.towns[opened]) return;
    const town = opened;
    untrack(() => {
      if (!view || !width) return;
      const at = project(route.towns[town]!.town);
      const alone = markers.some(({ towns }) => towns.length === 1 && towns[0] === town);
      if (alone && inView(onMap(at, view), size, 20)) return;
      go(kept({ ...at, zoom: alone ? view.zoom : apart([town], at) }, size));
    });
  });

  /** The zoom from which these Towns each have a marker of their own, with some room between them. */
  function apart(these: number[], from?: Point): number {
    const places = these.map((i) => project(route.towns[i]!.town));
    const others = from ? route.towns.map(({ town }) => project(town)) : places;
    let nearest = Infinity;
    for (const one of places)
      for (const other of others) {
        const far = Math.hypot(onMap(other, { ...one, zoom: 0 }).x, onMap(other, { ...one, zoom: 0 }).y);
        if (far) nearest = Math.min(nearest, far);
      }
    return Math.max(view!.zoom, Math.log2((2.6 * rem()) / nearest));
  }

  function press({ towns: [first, ...more] }: Marker) {
    if (dragged) return;
    if (!more.length) return onopen?.(first!);
    // The nearest that has all of them, or tells at least some apart.
    const some = whole({ towns: [first!, ...more].map((i) => route.towns[i]!), legs: [] }, size, { x: 90, y: 60 });
    const nearer = some.zoom > view!.zoom + 0.5 ? some : kept({ ...some, zoom: apart([first!, ...more]) }, size);
    if (nearer.zoom > view!.zoom + 0.01) go(nearer);
    else onopen?.(first!);
  }

  // ---- Fingers, and the mouse ----

  const fingers = new Map<number, Point>();
  let dragged = false;
  let dragging = $state(false);

  const seen = ({ clientX, clientY }: MouseEvent): Point => {
    const { left, top } = frame.getBoundingClientRect();
    return { x: clientX - left - width / 2, y: clientY - top - height / 2 };
  };
  /** The point between the fingers, and how far apart they are. */
  function grasp() {
    const [a, b = a] = [...fingers.values()] as [Point, Point?];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, far: Math.hypot(a.x - b.x, a.y - b.y) };
  }

  function down(event: PointerEvent) {
    if (event.button || (event.target as Element).closest(".buttons")) return;
    if (!fingers.size) dragged = false;
    fingers.set(event.pointerId, seen(event));
    cancelAnimationFrame(going);
  }
  function drag(event: PointerEvent) {
    const before = fingers.get(event.pointerId);
    if (!before || !view) return;
    const at = seen(event);
    // A finger on a marker is never quite still.
    if (!dragged && fingers.size === 1 && Math.hypot(at.x - before.x, at.y - before.y) < 5) return;
    if (!dragged) {
      dragged = dragging = true;
      for (const finger of fingers.keys()) frame.setPointerCapture(finger);
    }
    const was = grasp();
    fingers.set(event.pointerId, at);
    const now = grasp();
    const world = worldAt(view.zoom);
    const shifted = { ...view, x: view.x - (now.x - was.x) / world, y: view.y - (now.y - was.y) / world };
    set(zoomed(shifted, was.far && now.far ? Math.log2(now.far / was.far) : 0, size, now));
  }
  function up(event: PointerEvent) {
    fingers.delete(event.pointerId);
    if (!fingers.size) dragging = false;
  }

  function wheel(event: WheelEvent) {
    event.preventDefault();
    if (!view) return;
    const lines = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 20 : 1;
    // Two fingers on a touchpad arrive as a wheel with Ctrl, in much smaller steps.
    const by = (-event.deltaY * lines) / (event.ctrlKey ? 80 : 350);
    set(zoomed(view, Math.max(-1, Math.min(1, by)), size, seen(event)));
  }
  $effect(() => {
    if (still) return;
    frame.addEventListener("wheel", wheel, { passive: false });
    return () => frame.removeEventListener("wheel", wheel);
  });

  const keys: Record<string, () => void> = {
    ArrowLeft: () => move(-1, 0),
    ArrowRight: () => move(1, 0),
    ArrowUp: () => move(0, -1),
    ArrowDown: () => move(0, 1),
    "+": () => zoom(STEP),
    "=": () => zoom(STEP),
    "-": () => zoom(-STEP),
    "0": () => back(),
  };
  function key(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey || !keys[event.key] || !view) return;
    event.preventDefault();
    keys[event.key]!();
  }

  const listed = new Intl.ListFormat("en-GB");
  const spoken = ({ towns, name }: Marker) =>
    towns.length > 1
      ? `Zoom in on ${listed.format(towns.map((i) => route.towns[i]!.town.name))}`
      : `${towns[0]! + 1} ${name}`;
  const number = ({ towns }: Marker) => {
    const [first, last] = [towns[0]! + 1, towns.at(-1)! + 1];
    if (towns.length === 1) return first;
    return last - first === towns.length - 1 ? `${first}–${last}` : `${first} +${towns.length - 1}`;
  };
  const shown = $derived(
    view
      ? markers.map((marker) => ({ marker, on: onMap(marker.at, view!) })).filter(({ on }) => inView(on, size, -16))
      : [],
  );
  const shift = $derived(view && drawing && onMap(drawing, view));
  const times = $derived(view && drawing ? 2 ** (view.zoom - drawing.zoom) : 1);
</script>

{#snippet inside()}
  <canvas
    bind:this={canvas}
    aria-hidden="true"
    style:width="{width + 2 * spare}px"
    style:height="{height + 2 * spare}px"
    style:left="{-spare}px"
    style:top="{-spare}px"
    style:transform={shift && `translate(${shift.x}px, ${shift.y}px) scale(${times})`}
  ></canvas>
  {#each shown as { marker, on } (marker.towns[0])}
    <div
      class={["marker", { many: marker.towns.length > 1 }]}
      style:transform="translate({width / 2 + on.x}px, {height / 2 + on.y}px)"
    >
      {#if still}
        <span class="dot"></span>
      {:else}
        <button
          type="button"
          class={{ opened: marker.towns.length === 1 && marker.towns[0] === opened }}
          aria-label={spoken(marker)}
          aria-expanded={marker.towns.length === 1 ? marker.towns[0] === opened : undefined}
          onclick={() => press(marker)}
        >
          {number(marker)}
        </button>
      {/if}
      {#if marker.side}<span class={["name", marker.side]} aria-hidden="true">{marker.name}</span>{/if}
    </div>
  {/each}
{/snippet}

{#if still}
  <div
    class="map still"
    role="img"
    aria-label={label}
    bind:this={frame}
    bind:clientWidth={width}
    bind:clientHeight={height}
  >
    {@render inside()}
  </div>
{:else}
  <div class="whole">
    <!-- An application, so that a screen reader leaves it the arrow keys. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      class={["map", { dragging }]}
      role="application"
      tabindex="0"
      aria-label={label}
      aria-describedby="{id}-how"
      bind:this={frame}
      bind:clientWidth={width}
      bind:clientHeight={height}
      onkeydown={key}
      onpointerdown={down}
      onpointermove={drag}
      onpointerup={up}
      onpointercancel={up}
      onlostpointercapture={(event) => {
        // What was touched first loses it to the map, which is no end.
        if (event.target === frame) up(event);
      }}
      ondblclick={(event) => {
        if (event.target === canvas) go(zoomed(view!, STEP, size, seen(event)));
      }}
    >
      {@render inside()}
      <div class="buttons">
        <button type="button" aria-label="Zoom in" onclick={() => zoom(STEP)}><Icon name="plus" /></button>
        <button type="button" aria-label="Zoom out" onclick={() => zoom(-STEP)}><Icon name="minus" /></button>
      </div>
    </div>
    <div class="moves" role="group" aria-label="Move the map">
      <button type="button" class="bare" aria-label="Left" onclick={() => move(-1, 0)}><Icon name="left" /></button>
      <button type="button" class="bare" aria-label="Up" onclick={() => move(0, -1)}><Icon name="up" /></button>
      <button type="button" class="bare" aria-label="Down" onclick={() => move(0, 1)}><Icon name="down" /></button>
      <button type="button" class="bare" aria-label="Right" onclick={() => move(1, 0)}><Icon name="right" /></button>
      <button type="button" class="bare back" onclick={back}>Whole route</button>
    </div>
  </div>
  <p class="spoken" id="{id}-how">
    The arrow keys move the map, plus and minus zoom, and zero shows the whole route. The list says all that it shows.
  </p>
  {#if failed}
    <Problem retry={redraw}>Part of the map couldn’t be loaded.</Problem>
  {/if}
{/if}

<style>
  .whole {
    display: flex;
    flex-direction: column;
    height: 100%;
  }

  .map {
    position: relative;
    overflow: hidden;
    flex: 1;
    width: 100%;
    min-height: 0;
    height: 100%;
    background: var(--sea);
    /* Sideways and up is for the map, and so are two fingers. */
    touch-action: none;
    user-select: none;
    cursor: grab;
  }

  .still {
    touch-action: auto;
    cursor: inherit;
  }

  .dragging {
    cursor: grabbing;
  }

  .map:focus-visible {
    outline-offset: 0;
  }

  canvas {
    position: absolute;
    max-width: none;
    will-change: transform;
  }

  .marker {
    position: absolute;
    top: 0;
    left: 0;
    width: 0;
    height: 0;
  }

  .marker button {
    position: absolute;
    min-width: 2rem;
    max-width: none;
    min-height: 2rem;
    padding: 0 0.45rem;
    border: 0.15rem solid var(--light);
    border-radius: 1rem;
    background: var(--accent);
    font-weight: 700;
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
    transform: translate(-50%, -50%);
  }

  /* Room for a finger around it. */
  .marker button::after {
    position: absolute;
    inset: -0.45rem;
    content: "";
  }

  .many button {
    width: 3.4rem;
  }

  .marker .opened {
    background: var(--deep);
  }

  .dot {
    position: absolute;
    width: 0.9rem;
    height: 0.9rem;
    border: 0.12rem solid var(--light);
    border-radius: 50%;
    background: var(--accent);
    transform: translate(-50%, -50%);
  }

  .name {
    --off: calc(1rem + 5px);
    --beside: var(--off);

    position: absolute;
    color: var(--deep);
    font-weight: 700;
    font-size: 1rem;
    line-height: 1.4;
    white-space: nowrap;
    pointer-events: none;
    text-shadow:
      0.1rem 0 var(--land),
      -0.1rem 0 var(--land),
      0 0.1rem var(--land),
      0 -0.1rem var(--land),
      0.07rem 0.07rem var(--land),
      -0.07rem 0.07rem var(--land),
      0.07rem -0.07rem var(--land),
      -0.07rem -0.07rem var(--land);
  }

  .many .name {
    --beside: calc(1.7rem + 5px);
  }

  .still .name {
    --off: calc(0.45rem + 5px);

    font-size: 0.9rem;
  }

  .right {
    left: var(--beside);
    transform: translateY(-50%);
  }

  .left {
    right: var(--beside);
    transform: translateY(-50%);
  }

  .below {
    top: calc(var(--off) - 3px);
    transform: translateX(-50%);
  }

  .above {
    bottom: calc(var(--off) - 3px);
    transform: translateX(-50%);
  }

  .buttons {
    position: absolute;
    right: 0.75rem;
    bottom: 0.75rem;
    display: grid;
  }

  .buttons button {
    padding: 0;
    background: var(--light);
    color: var(--deep);
  }

  .moves {
    display: flex;
    align-items: center;
    background: #fff;
    color: var(--deep);
  }

  @media (max-width: 24rem) {
    .moves button:not(.back) {
      min-width: 2.4rem;
      padding-inline: 0;
    }
  }

  .back {
    white-space: nowrap;
    margin-left: auto;
  }
</style>
