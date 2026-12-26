<script module lang="ts">
  // Every background is drawn on a plane 200 high and as wide as it has to be,
  // with the middle at x = 150. A postcard shows x from 0 to 300; a page's
  // header shows more to the sides, so everything repeats out to these edges.
  const [LEFT, RIGHT] = [-2100, 2400];

  /** A path's shape at `x`, and again every `step` across the plane. */
  function repeat(step: number, x: number, shape: string): string {
    let path = "";
    for (let at = x - Math.ceil((x - LEFT) / step) * step; at < RIGHT; at += step) path += `M${at} ${shape}`;
    return path;
  }

  // Shapes end at the top and bottom of the plane, or accessibility checks
  // take them to cover what stands over and under the picture.
  const rays = Array.from({ length: 13 }, (_, i) => {
    const edge = (degrees: number) => {
      const [sideways, up] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
      const length = Math.min(144 / up, RIGHT / Math.abs(sideways));
      return `${(150 - length * sideways).toFixed(1)} ${(144 - length * up).toFixed(1)}`;
    };
    return `M150 144L${edge(i * 14.4)}L${edge(i * 14.4 + 7.2)}Z`;
  }).join("");

  /** A ring's outer edge, around a point 39 below the top. */
  const ring = (radius: number) => {
    const half = Math.sqrt(radius ** 2 - 39 ** 2).toFixed(1);
    return `M240 0h-${half}A${radius} ${radius} 0 1 0 ${240 + Number(half)} 0z`;
  };

  // Quarter circles, each in a square of 50: which corner is its center, for six squares side by side.
  const corner = {
    "top left": "h50a50 50 0 0 1-50 50z",
    "top right": "m50 0v50a50 50 0 0 1-50-50z",
    "bottom right": "m50 50h-50a50 50 0 0 1 50-50z",
    "bottom left": "m0 50v-50a50 50 0 0 1 50 50z",
  };
  const quarters = (y: number, squares: [number, keyof typeof corner][]) =>
    squares.map(([square, center]) => repeat(300, square * 50, `${y}${corner[center]}`)).join("");
  const quartersInSecond =
    quarters(0, [
      [0, "top left"],
      [2, "bottom right"],
      [4, "top right"],
    ]) +
    quarters(150, [
      [1, "bottom left"],
      [3, "top right"],
      [5, "top left"],
    ]);
  const quartersInShape =
    quarters(0, [
      [1, "top right"],
      [3, "bottom left"],
      [5, "bottom right"],
    ]) +
    quarters(150, [
      [0, "bottom right"],
      [2, "top left"],
      [4, "bottom left"],
    ]);

  const peak = (x: number, top: number, half: number) => ({
    whole: repeat(300, x, `${top}l${half} ${200 - top}h${-2 * half}z`),
    shade: repeat(300, x, `${top}l${half} ${200 - top}h${-half}z`),
  });
  const peaks = [
    { ...peak(66, 28, 95), color: "second" },
    { ...peak(200, 8, 100), color: "shape" },
    { ...peak(287, 73, 67), color: "second" },
  ];

  const stripe = (x: number, width: number) => repeat(400, x, `0h${width}l-79 200h${-width}z`);
  const stripes = { second: stripe(126, 37) + stripe(240, 37), shape: stripe(183, 20) };

  /** A round-topped door standing on the ground, `half` as wide on each side of `x`. */
  const door = (x: number, half: number) => repeat(200, x - half, `200V99a${half} ${half} 0 0 1 ${2 * half} 0V200z`);
  const arches = {
    second: door(50, 43),
    shape: door(150, 43),
    gaps: door(50, 30) + door(150, 30),
    coreInShape: door(50, 18),
    coreInSecond: door(150, 18),
  };

  const stairs = [0, 1, 2, 3, 4].map((step) => `H${25 + step * 25}V${98 + step * 21}`).join("");
  const stairsBack = [0, 1, 2, 3, 4].map((step) => `H${175 + step * 25}V${161 - step * 21}`).join("");
  const steps = `M${LEFT} 77${stairs}${stairsBack}H${RIGHT}V200H${LEFT}Z`;

  const scallops = [0, 1, 2, 3, 4].map((row) => ({
    color: row % 2 ? "second" : "shape",
    d: `M${LEFT + (row % 2 ? 23.35 : 0)} ${130 + row * 21}H${RIGHT}`,
  }));
</script>

<!--
  One of the 10 backgrounds, in the colors worn where it stands. It fills its
  box. The box and what stands in front of it need `position: relative`.
-->
<script lang="ts">
  import type { Look } from "../look.ts";

  let { background }: { background: Look["background"] } = $props();
</script>

<!-- So narrow a view box makes the height alone decide the size, with x = 150 in the middle. -->
<div>
  <svg aria-hidden="true" viewBox="149.95 0.5 0.1 199">
    <rect class="ground" x={LEFT} width={RIGHT - LEFT} height="200" />
    {#if background === "sun"}
      <circle class="shape sun" cx="234" cy="46" r="29" />
      <rect class="second" x={LEFT} y="137" width={RIGHT - LEFT} height="63" />
    {:else if background === "rays"}
      <path class="shape ray" d={rays} />
      <circle class="shape" cx="150" cy="144" r="50" />
      <rect class="second" x={LEFT} y="144" width={RIGHT - LEFT} height="56" />
    {:else if background === "rings"}
      <path class="second" d={ring(143)} />
      <path class="ground" d={ring(113)} />
      <path class="shape" d={ring(83)} />
      <path class="ground" d={ring(53)} />
      <circle class="second" cx="240" cy="39" r="25" />
    {:else if background === "quarters"}
      <path class="second" d={quartersInSecond} />
      <path class="shape" d={quartersInShape} />
    {:else if background === "triangles"}
      {#each peaks as { whole, shade, color }}
        <path class={color} d={whole} />
        <path class="shade" d={shade} />
      {/each}
    {:else if background === "scallops"}
      <!-- Dots of no length with round ends are circles, as many as fit. -->
      {#each scallops as { color, d }}
        <path class="dots {color}" {d} stroke-width="47" />
        <path class="dots ground" {d} stroke-width="31" />
        <path class="dots {color}" {d} stroke-width="15" />
      {/each}
    {:else if background === "stripes"}
      <path class="second" d={stripes.second} />
      <path class="shape" d={stripes.shape} />
    {:else if background === "arches"}
      <path class="second" d={arches.second} />
      <path class="shape" d={arches.shape} />
      <path class="ground" d={arches.gaps} />
      <path class="shape" d={arches.coreInShape} />
      <path class="second" d={arches.coreInSecond} />
    {:else if background === "steps"}
      <circle class="shape" cx="150" cy="49" r="32" />
      <path class="second" d={steps} />
    {:else if background === "halves"}
      <path class="second" d={repeat(300, 0, "100a100 100 0 0 1 200 0z")} />
      <path class="shape" d={repeat(300, 100, "100a100 100 0 0 0 200 0z")} />
      <path class="second" d={repeat(300, 240, "42a20 20 0 0 0 40 0a20 20 0 0 0-40 0z")} />
      <path class="shape" d={repeat(300, 20, "161a20 20 0 0 0 40 0a20 20 0 0 0-40 0z")} />
    {/if}
  </svg>
</div>

<style>
  div {
    container-type: size;
    position: absolute;
    inset: 0;
  }

  svg {
    display: block;
    width: 100%;
    height: 100%;
    background: var(--ground);
  }

  .ground {
    color: var(--ground);
  }

  .second {
    color: var(--second);
  }

  .shape {
    color: var(--shape);
  }

  path,
  circle,
  rect {
    fill: currentColor;
  }

  /* Behind a Trip's name on a wide screen, where it would be small and off to the side. */
  @container (min-aspect-ratio: 3) {
    .sun {
      cx: 150px;
      cy: 70px;
      r: 62px;
    }
  }

  /* On a stamp, around the number of days. */
  @container (max-aspect-ratio: 1.1) {
    .sun {
      cx: 150px;
      cy: 92px;
      r: 58px;
    }
  }

  .ray {
    opacity: 0.33;
  }

  .shade {
    color: #000;
    opacity: 0.09;
  }

  .dots {
    stroke: currentColor;
    stroke-dasharray: 0 46.7;
    stroke-linecap: round;
  }
</style>
