import { download } from "../api.ts";
import { version } from "./version.ts";

/** What is on the map, in the order it is drawn. scripts/update-map.mjs has the same list. */
const KINDS = ["land", "lake", "river", "region", "road", "rail", "border", "disputed", "town"] as const;
type Kind = (typeof KINDS)[number];
export type Shape = Exclude<Kind, "town">;

/** How many steps a tile is wide, and how far it reaches over its edge. */
export const EXTENT = 4096;
const OVER = 16;

/** The levels of detail. Each has 2 to the power of its number tiles side by side. */
const LEVELS = [6, 4, 2, 0];
/** The level to draw a zoom with. */
export const levelFor = (zoom: number) => LEVELS.find((level) => level + 0.5 <= zoom) ?? 0;

interface Drawn {
  kind: Shape;
  /** From which zoom it shows. */
  from: number;
  path: Path2D;
  /** Of land and lakes, the shore, without the edges that are only there because the tile ends. */
  shore?: Path2D;
}

export interface MapTown {
  from: number;
  name: string;
  x: number;
  y: number;
}

export interface Tile {
  shapes: Drawn[];
  /** The larger ones first, among those that show from the same zoom. */
  towns: MapTown[];
}

/** Reads a tile, as scripts/update-map.mjs describes it. */
function read(bytes: Uint8Array): Tile {
  const tile: Tile = { shapes: [], towns: [] };
  const text = new TextDecoder();
  let at = 0;
  const number = () => {
    let [value, shift] = [0, 0];
    for (;;) {
      const byte = bytes[at++]!;
      value |= (byte & 127) << shift;
      if (byte < 128) return value;
      shift += 7;
    }
  };
  const step = () => {
    const value = number();
    return value & 1 ? -(value + 1) / 2 : value / 2;
  };
  const cut = (a: number, b: number) => a === b && (a === -OVER || a === EXTENT + OVER);
  while (at < bytes.length) {
    const kind = KINDS[number()]!;
    const from = number() / 10;
    let count = number();
    if (kind === "town") {
      while (count--) {
        const [x, y, length] = [number(), number(), number()];
        tile.towns.push({ from, x, y, name: text.decode(bytes.subarray(at, (at += length))) });
      }
      continue;
    }
    const path = new Path2D();
    const shore = kind === "land" || kind === "lake" ? new Path2D() : undefined;
    let [x, y] = [0, 0];
    while (count--) {
      const points = number();
      let [startX, startY, wasCut] = [0, 0, true];
      for (let i = 0; i < points; i++) {
        const [beforeX, beforeY] = [x, y];
        x += step();
        y += step();
        if (!i) {
          path.moveTo(x, y);
          [startX, startY] = [x, y];
          continue;
        }
        path.lineTo(x, y);
        if (!shore) continue;
        const isCut = cut(beforeX, x) || cut(beforeY, y);
        if (!isCut) {
          if (wasCut) shore.moveTo(beforeX, beforeY);
          shore.lineTo(x, y);
        }
        wasCut = isCut;
      }
      if (!shore) continue;
      path.closePath();
      if (!cut(x, startX) && !cut(y, startY)) {
        if (wasCut) shore.moveTo(x, y);
        shore.lineTo(startX, startY);
      }
    }
    tile.shapes.push({ kind, from, path, shore });
  }
  return tile;
}

/** So many stay in memory, which is several screens full. */
const KEPT = 60;

/** The tiles that were loaded, for every map on the page. The one used last is at the end. */
const loaded = new Map<string, Tile>();
const loading = new Map<string, Promise<void>>();

/** A tile that is here already, whichever world to the side `x` is in. */
export function tileAt(level: number, x: number, y: number): Tile | undefined {
  const key = keyOf(level, x, y);
  const tile = loaded.get(key);
  if (tile) {
    loaded.delete(key);
    loaded.set(key, tile);
  }
  return tile;
}

/** Loads one, unless it is here already. It fails if the server can't be reached. */
export function loadTile(level: number, x: number, y: number): Promise<void> | undefined {
  const key = keyOf(level, x, y);
  if (loaded.has(key)) return;
  let answer = loading.get(key);
  if (!answer) {
    answer = download(`/api/map/${version}/${key}`)
      .then((bytes) => {
        loaded.set(key, read(new Uint8Array(bytes)));
        for (const oldest of loaded.keys()) {
          if (loaded.size <= KEPT) break;
          loaded.delete(oldest);
        }
      })
      .finally(() => loading.delete(key));
    loading.set(key, answer);
  }
  return answer;
}

function keyOf(level: number, x: number, y: number) {
  const side = 2 ** level;
  return `${level}/${((x % side) + side) % side}/${y}`;
}
