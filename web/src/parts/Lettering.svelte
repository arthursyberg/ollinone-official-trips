<!--
  A name in giant letters, as on a "Greetings from" postcard. One photo runs
  across the whole name, several take turns letter by letter, and none leaves
  plain letters in the colors of the set.

  The letters are as large as the font size where it stands, and take the width
  there is. A long name wraps, and shrinks only if a word is still too wide or
  the lines are higher together than `room`, in font sizes.

  Screen readers get the name in ordinary text, so put it in a heading.
-->
<script lang="ts">
  import { SvelteSet } from "svelte/reactivity";
  import { BLOCK, EDGE, fonts, layOut, widthOf } from "../lettering.svelte.ts";

  interface Props {
    name: string;
    /** Addresses of the photos in the letters. */
    photos?: string[];
    /** Written over the name, such as "Greetings from". */
    above?: string;
    /** Letters in one light color, for a name on top of a photo. */
    plain?: boolean;
    centered?: boolean;
    room?: number;
  }
  let { name, photos = [], above, plain = false, centered = false, room = Infinity }: Props = $props();

  const id = $props.id();
  let width = $state(0);
  let size = $state(0);

  const layout = $derived(
    fonts.ready && width && size && name.trim() ? layOut(name, size, width, room * size, centered) : undefined,
  );
  const letters = $derived(
    layout?.lines.flatMap(({ y, letters }) => letters.map((letter) => ({ ...letter, y }))) ?? [],
  );
  // The writing above keeps its size when the name shrinks, and almost touches it.
  const script = $derived(above ? { size: size * 0.38, height: size * 0.73 } : { size: 0, height: 0 });
  /** Where it starts: over the first letter, or as far to the left as it needs to fit. */
  const start = $derived.by(() => {
    if (!above || !letters.length) return 0;
    const first = Math.min(...letters.map(({ x }) => x)) - edge;
    return Math.max(0, Math.min(first, (width - script.size * widthOf(above, "Yellowtail")) / 2));
  });
  const edge = $derived(layout ? EDGE * layout.size : 0);
  /** Photos that didn't load. The plain letters show in their place. */
  const failed = new SvelteSet<string>();
  /** Which letters show which photo, and the box it fills: one letter's, or the whole name's. */
  const fills = $derived.by(() => {
    if (!layout || plain || !photos.length) return [];
    const { size, face } = layout;
    const groups = photos.length === 1 ? [letters] : letters.map((letter) => [letter]);
    return groups.flatMap((letters, i) => {
      const photo = photos[i % photos.length]!;
      if (!letters.length || failed.has(photo)) return [];
      // Round letters reach a little further than straight ones, on every side.
      const further = 0.03 * size;
      const x = Math.min(...letters.map((letter) => letter.x)) - further;
      const y = letters[0]!.y - face.above * size - further;
      const width = Math.max(...letters.map((letter) => letter.x + letter.width)) - x + further;
      const height = letters.at(-1)!.y + face.below * size - y + further;
      return [{ photo, letters, x, y, width, height }];
    });
  });
</script>

<span class="lettering" bind:clientWidth={width}>
  <span class="spoken">{above ? `${above} ${name}` : name}</span>
  <span class="size" bind:offsetWidth={size}></span>
  {#if layout}
    <svg aria-hidden="true" {width} height={layout.height + script.height} font-size={layout.size} class={{ plain }}>
      <g transform="translate(0 {script.height})">
        <g style:font-family={layout.face.family} style:font-weight={layout.face.weight}>
          <defs>
            <g id="{id}-name">
              {#each layout.lines as line}
                <text y={line.y}>
                  {#each line.letters as letter}<tspan x={letter.x}>{letter.text}</tspan>{/each}
                </text>
              {/each}
            </g>
            {#each fills as fill, i}
              <clipPath id="{id}-{i}">
                {#each fill.letters as letter}
                  <text x={letter.x} y={letter.y}>{letter.text}</text>
                {/each}
              </clipPath>
            {/each}
          </defs>
          <g class="block" stroke-width={2 * edge}>
            {#each [6, 5, 4, 3, 2, 1] as step}
              <use href="#{id}-name" x={(BLOCK.x * layout.size * step) / 6} y={(BLOCK.y * layout.size * step) / 6} />
            {/each}
          </g>
          <use class="edge" href="#{id}-name" stroke-width={2 * edge} />
          {#each layout.lines as line}
            <text y={line.y}>
              {#each line.letters as letter}<tspan x={letter.x} class="letter-{(letter.turn % 3) + 1}">
                  {letter.text}
                </tspan>{/each}
            </text>
          {/each}
          {#each fills as { photo, x, y, width, height }, i}
            <image
              href={photo}
              {x}
              {y}
              {width}
              {height}
              preserveAspectRatio="xMidYMid slice"
              clip-path="url(#{id}-{i})"
              onerror={() => failed.add(photo)}
            />
          {/each}
        </g>
      </g>
      {#if above}
        <text
          class="above"
          font-size={script.size}
          stroke-width={script.size * 0.2}
          transform="translate({start + size * 0.06} {script.height - size * 0.02}) rotate(-7)"
        >
          {above}
        </text>
      {/if}
    </svg>
  {/if}
</span>

<style>
  .lettering {
    display: block;
    position: relative;
    width: 100%;
    line-height: 0;
  }

  .size {
    position: absolute;
    visibility: hidden;
    width: 1em;
  }

  svg {
    display: block;
    overflow: visible;
    text-rendering: geometricPrecision;
    user-select: none;
  }

  .block,
  .edge,
  .above {
    stroke-linejoin: round;
    stroke-linecap: round;
  }

  .block {
    fill: var(--deep);
    stroke: var(--deep);
  }

  .edge {
    fill: var(--light);
    stroke: var(--light);
  }

  .letter-1 {
    fill: var(--letter-1);
  }

  .letter-2 {
    fill: var(--letter-2);
  }

  .letter-3 {
    fill: var(--letter-3);
  }

  .plain tspan {
    fill: var(--light);
  }

  .above {
    fill: var(--light);
    stroke: var(--deep);
    font-family: var(--script);
    paint-order: stroke;
  }
</style>
