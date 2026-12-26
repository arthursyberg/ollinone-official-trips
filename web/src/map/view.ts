import type { Leg, Route } from "../trip.svelte.ts";

/**
 * A point on the world as a square, where x and y go from 0 to 1 (Web
 * Mercator). The world goes on to the sides, so x may be more or less.
 */
export interface Point {
  x: number;
  y: number;
}

/** What a map shows: the point in its middle, and how large the world is there. */
export interface View extends Point {
  zoom: number;
}

export interface Size {
  width: number;
  height: number;
}

/** How wide the whole world is at a zoom, in CSS pixels. */
export const worldAt = (zoom: number) => 512 * 2 ** zoom;

export function project({ lat, lon }: { lat: number; lon: number }): Point {
  const sine = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return { x: lon / 360 + 0.5, y: 0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI) };
}

/** How far it is to the right from one point to another, the short way round the world. */
export const across = (from: number, to: number) => to - from - Math.round(to - from);

/** Where a point is on the map, from its middle. */
export const onMap = (point: Point, view: View): Point => ({
  x: across(view.x, point.x) * worldAt(view.zoom),
  y: (point.y - view.y) * worldAt(view.zoom),
});

/** Close enough to tell two neighborhoods apart. What is drawn gets coarse long before. */
const CLOSEST = 12;

/** The nearest view that shows no more than one world, and nothing beyond its poles. */
export function kept({ x, y, zoom }: View, { width, height }: Size): View {
  const farthest = Math.log2(Math.max(width, height, 1) / 512);
  zoom = Math.max(farthest, Math.min(CLOSEST, zoom));
  const half = height / 2 / worldAt(zoom);
  return { x: x - Math.floor(x), y: Math.max(half, Math.min(1 - half, y)), zoom };
}

/** Zooms by so many steps, while the point at `at`, seen from the middle, stays where it is. */
export function zoomed(view: View, by: number, size: Size, at: Point = { x: 0, y: 0 }): View {
  const { zoom } = kept({ ...view, zoom: view.zoom + by }, size);
  const [before, after] = [worldAt(view.zoom), worldAt(zoom)];
  return kept({ x: view.x + at.x / before - at.x / after, y: view.y + at.y / before - at.y / after, zoom }, size);
}

/** A leg of the Route as points from one Town to the other, the short way round. */
export type Line = Point[];

const STEPS = 24;

/** Every leg once, however often it is traveled: straight over land, and as an arc for a flight. */
export function lines({ towns, legs }: Route): Line[] {
  const places = towns.map(({ town }) => project(town));
  const key = ({ from, to, flight }: Leg) => `${from}${flight ? "~" : "-"}${to}`;
  const drawn = new Set<string>();
  const all: Line[] = [];
  for (const leg of legs) {
    const back = key({ ...leg, from: leg.to, to: leg.from });
    if (drawn.has(key(leg)) || (!leg.flight && drawn.has(back))) continue;
    drawn.add(key(leg));
    const from = places[leg.from]!;
    const [dx, dy] = [across(from.x, places[leg.to]!.x), places[leg.to]!.y - from.y];
    // It bows up, and the way back down, so that both show.
    const up = drawn.has(back) ? -1 : 1;
    const bow = leg.flight ? 0.2 * up * (dx < 0 ? -1 : 1) : 0;
    all.push(
      Array.from({ length: STEPS + 1 }, (_, i) => {
        const along = i / STEPS;
        const off = 4 * along * (1 - along) * bow;
        const y = from.y + dy * along - dx * off;
        return { x: from.x + dx * along + dy * off, y: Math.max(0.01, Math.min(0.99, y)) };
      }),
    );
  }
  return all;
}

/** The view that has all of the Route on it. */
export function whole(route: Route, size: Size, edge: Point): View {
  const all = [...route.towns.map(({ town }) => [project(town)]), ...lines(route)];
  // The world is round, so find the widest stretch with nothing on it: the view is the rest.
  const stretches = all
    .map((line) => {
      const xs = line.map(({ x }) => x);
      const from = Math.min(...xs);
      return { from: from - Math.floor(from), to: Math.max(...xs) - Math.floor(from) };
    })
    .sort((a, b) => a.from - b.from);
  let [end, gap, start] = [Math.max(...stretches.map(({ to }) => to)) - 1, -Infinity, 0];
  for (const { from, to } of stretches) {
    if (from - end > gap) [gap, start] = [from - end, from];
    end = Math.max(end, to);
  }
  if (gap <= 0) {
    // All around the world: only the line may leave on one side and come in on the other.
    const xs = route.towns.map(({ town }) => project(town).x).sort((a, b) => a - b);
    const gaps = xs.map((x, i) => x - (xs[i - 1] ?? xs.at(-1)! - 1));
    const widest = gaps.indexOf(Math.max(...gaps));
    start = xs[widest]! - gaps[widest]! / 2;
  }
  const ys = all.flat().map(({ y }) => y);
  const [top, bottom, wide] = [Math.min(...ys), Math.max(...ys), 1 - Math.max(0, gap)];
  const fits = Math.min(
    Math.max(40, size.width - 2 * edge.x) / Math.max(wide, 1e-9),
    Math.max(40, size.height - 2 * edge.y) / Math.max(bottom - top, 1e-9),
  );
  // One Town alone is shown with what is around it.
  const closest = route.towns.length > 1 ? 9 : 7.5;
  return kept({ x: start + wide / 2, y: (top + bottom) / 2, zoom: Math.min(closest, Math.log2(fits / 512)) }, size);
}
