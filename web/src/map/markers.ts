import type { Route } from "../trip.svelte.ts";
import { meet, type Box } from "./draw.ts";
import { onMap, project, type Line, type Point, type Size, type View } from "./view.ts";

const sides = ["right", "left", "below", "above"] as const;
export type Side = (typeof sides)[number];

/** A marker on the map: of one Town, or of several that are too close to tell apart. */
export interface Marker {
  /** The places of its Towns in the Route. There is at least one, and the first one names it. */
  towns: number[];
  at: Point;
  name: string;
  /** Where its name stands, if there is room for it. */
  side?: Side;
}

interface How {
  view: View;
  size: Size;
  /** How wide a marker is, and one for several Towns. */
  wide: number;
  wider: number;
  /** How high a line of text is. */
  line: number;
  /** How wide a name is. */
  measure: (name: string) => number;
  /** The Town that is open, whose name goes first. */
  opened: number | undefined;
  /** Whether Towns too close to tell apart share a marker. */
  together: boolean;
}

/** Whether a point on the map, seen from its middle, is in view, so far from its edge. */
export const inView = ({ x, y }: Point, { width, height }: Size, edge = 0) =>
  Math.abs(x) <= width / 2 - edge && Math.abs(y) <= height / 2 - edge;

/** Finds the markers for a view and where their names go, and what they take up. */
export function markersFor(route: Route, drawn: Line[], how: How): { markers: Marker[]; taken: Box[] } {
  const { view, size, wide, wider, line, measure, opened, together } = how;
  const markers: (Marker & { on: Point })[] = [];
  route.towns.forEach(({ town }, i) => {
    const at = project(town);
    const on = onMap(at, view);
    const near = together && markers.find((other) => Math.hypot(other.on.x - on.x, other.on.y - on.y) < wide * 0.85);
    if (near) near.towns.push(i);
    else markers.push({ towns: [i], at, on, name: town.name });
  });
  for (const marker of markers) if (marker.towns.length > 1) marker.name += ` and ${marker.towns.length - 1} more`;

  const seen = markers.filter(({ on }) => inView(on, size, -wide));
  const half = ({ towns }: Marker) => (towns.length > 1 ? wider : wide) / 2;
  const covered: Box[] = seen.map((marker) => {
    const { x, y } = marker.on;
    return { left: x - half(marker), right: x + half(marker), top: y - wide / 2, bottom: y + wide / 2 };
  });
  const dots = drawn.flatMap((points) => points.map((point) => onMap(point, view))).filter((dot) => inView(dot, size));
  /** For each marker, where its name can go, the best first: that is where the Route doesn't run through it. */
  const places = new Map(
    seen.map((marker) => {
      const { x, y } = marker.on;
      const [long, off, beside] = [measure(marker.name), wide / 2 + 5, half(marker) + 5];
      const [middle, across] = [
        { top: y - line / 2, bottom: y + line / 2 },
        { left: x - long / 2, right: x + long / 2 },
      ];
      const boxes: Record<Side, Box> = {
        right: { left: x + beside, right: x + beside + long, ...middle },
        left: { left: x - beside - long, right: x - beside, ...middle },
        below: { top: y + off - 3, bottom: y + off - 3 + line, ...across },
        above: { top: y - off + 3 - line, bottom: y - off + 3, ...across },
      };
      const crossed = ({ left, right, top, bottom }: Box) =>
        dots.filter(({ x, y }) => x > left && x < right && y > top && y < bottom).length;
      const fit = sides
        .map((side) => ({ side, box: boxes[side] }))
        .filter(({ box: { left, top, right, bottom } }) =>
          [
            { x: left, y: top },
            { x: right, y: bottom },
          ].every((corner) => inView(corner, size, 3)),
        )
        .filter(({ box }) => !covered.some((other) => meet(other, box)))
        .map((place) => ({ ...place, crossed: crossed(place.box) }))
        .sort((a, b) => a.crossed - b.crossed);
      return [marker, fit];
    }),
  );
  /** Gives each a place in turn, if any is left. */
  const inTurn = (order: Iterable<(typeof seen)[number]>) => {
    const taken: Box[] = [];
    const given = new Map<Marker, Side>();
    for (const marker of order) {
      const free = places.get(marker)!.find(({ box }) => !taken.some((other) => meet(other, box)));
      if (!free) continue;
      taken.push(free.box);
      given.set(marker, free.side);
    }
    return { taken, given };
  };
  // Whoever is first may take the only place of another, so it is tried from both ends.
  const first = seen.filter(({ towns }) => towns.includes(opened!));
  const [one, other] = [inTurn(new Set([...first, ...seen])), inTurn(new Set([...first, ...seen.toReversed()]))];
  const { taken, given } = other.given.size > one.given.size ? other : one;
  for (const [marker, side] of given) marker.side = side;
  return { markers, taken: [...covered, ...taken] };
}
