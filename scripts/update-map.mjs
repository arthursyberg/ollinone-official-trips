#!/usr/bin/env node
// Makes map/world.bin from Natural Earth (https://www.naturalearthdata.com,
// public domain). Run it only to update the map or to change what is on it, and
// commit what it writes: builds and tests use the file in the repository.
//
//   node scripts/update-map.mjs            # downloads about 170 MB
//   node scripts/update-map.mjs <folder>   # keeps the downloads there, and uses those it finds
//
// The world is a square, as in every map on the web (Web Mercator), cut into 1
// tile, then 4 by 4, 16 by 16 and 64 by 64. Each of these levels has its own
// detail, and a page loads only the tiles it shows.
//
// Numbers in world.bin are varints unless it says otherwise:
//
//   "TRIPSMAP", then one u32 (little-endian) for each tile of each level, row by
//   row, and one more: where the tile starts after these, and so where it ends.
//   A tile with nothing in it, which is all sea, has no bytes. Any other is gzip of:
//
//   groups: kind (as in KINDS), ten times the zoom from which it shows, how many
//     shapes: how many points, then x and y of each as zigzag steps from the last
//     or towns: x, y, the length of the name in bytes, the name
//
// 4096 steps are the width of a tile, and everything reaches a little over its edge.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const VERSION = "v5.1.2";
const downloads = process.argv[2] ?? mkdtempSync(join(tmpdir(), "natural-earth-"));
mkdirSync(downloads, { recursive: true });

/** The features of one file of Natural Earth, with their properties in small letters. */
const loaded = new Map();
function features(file) {
  if (loaded.has(file)) return loaded.get(file);
  const here = join(downloads, `ne_${file}.geojson`);
  if (!existsSync(here)) {
    const url = `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/${VERSION}/geojson/ne_${file}.geojson`;
    execFileSync("curl", ["--fail", "--silent", "--show-error", "--compressed", "--output", `${here}.part`, url], {
      stdio: "inherit",
    });
    renameSync(`${here}.part`, here);
  }
  const all = JSON.parse(readFileSync(here, "utf8"))
    .features.filter(({ geometry }) => geometry)
    .map(({ geometry, properties }) => ({
      ...geometry,
      about: Object.fromEntries(Object.entries(properties).map(([key, value]) => [key.toLowerCase(), value])),
    }));
  loaded.set(file, all);
  return all;
}

const KINDS = ["land", "lake", "river", "region", "road", "rail", "border", "disputed", "town"];
const EXTENT = 4096;
/** How far a tile reaches over its edge, so that no gap shows between two. */
const OVER = 16;

/** Shows everywhere from the first zoom of its level. */
const always = () => 0;
/** Natural Earth's zooms are for tiles of 256 pixels, and those of the page for 512. */
const theirs = ({ min_zoom }) => Math.max(0, (min_zoom ?? 0) - 1);
const atLeast = (zoom) => (about) => Math.max(zoom, theirs(about));

// Who a border belongs to is not for Trips to say: every one that Natural Earth
// doesn't call a plain international boundary is drawn the same, as disputed.
const plain = ({ featurecla }) => featurecla.startsWith("International boundary");
const roads = ({ featurecla, type }) => featurecla === "Road" && type !== "Track";
const rails = ({ featurecla }) => featurecla === "Railroad";
const land = ({ featurecla }) => featurecla !== "Null island";
const flows = ({ featurecla }) => !featurecla.includes("ntermittent");

/** What is on each level: its number says that it has 2 to the power of that many tiles side by side. */
const levels = [
  { level: 0, tolerance: 2, scale: "50m" },
  { level: 2, tolerance: 2, scale: "50m" },
  { level: 4, tolerance: 2, scale: "10m" },
  { level: 6, tolerance: 1, scale: "10m" },
].map(({ level, tolerance, scale }) => ({
  level,
  tolerance,
  // Kind, files, which of their features, and from which zoom.
  layers:
    scale === "50m"
      ? [
          ["land", ["50m_land"], land, always],
          ["lake", ["50m_lakes"], () => true, theirs],
          ["river", ["50m_rivers_lake_centerlines"], flows, atLeast(1)],
          ["region", ["50m_admin_1_states_provinces_lines"], () => true, atLeast(2)],
          ["border", ["50m_admin_0_boundary_lines_land"], plain, always],
          ["disputed", ["50m_admin_0_boundary_lines_land"], (about) => !plain(about), always],
          ["disputed", ["50m_admin_0_boundary_lines_disputed_areas"], () => true, theirs],
          ["town", ["10m_populated_places"], () => true, theirs],
        ]
      : [
          ["land", ["10m_land", "10m_minor_islands"], land, always],
          ["lake", ["10m_lakes", "10m_lakes_europe", "10m_lakes_north_america"], () => true, theirs],
          ["river", ["10m_rivers_lake_centerlines", "10m_rivers_europe", "10m_rivers_north_america"], flows, theirs],
          ["region", ["10m_admin_1_states_provinces_lines"], () => true, theirs],
          ["road", ["10m_roads"], roads, atLeast(5)],
          ["rail", ["10m_railroads"], rails, (about) => Math.max(5.5, about.scalerank - 1)],
          ["border", ["10m_admin_0_boundary_lines_land"], plain, always],
          ["disputed", ["10m_admin_0_boundary_lines_land"], (about) => !plain(about), always],
          ["disputed", ["10m_admin_0_boundary_lines_disputed_areas"], () => true, theirs],
          ["town", ["10m_populated_places"], () => true, theirs],
        ],
}));

/** Where a place is on the square world, from 0 to 1. */
function project([lon, lat]) {
  const sine = Math.sin((lat * Math.PI) / 180);
  const y = 0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI);
  return [lon / 360 + 0.5, Math.min(2, Math.max(-1, y))];
}

/** Leaves out points that are less than `tolerance` off the line between those that stay (Douglas-Peucker). */
function simplify(points, tolerance) {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const parts = [[0, points.length - 1]];
  while (parts.length) {
    const [from, to] = parts.pop();
    const [[ax, ay], [bx, by]] = [points[from], points[to]];
    const [dx, dy] = [bx - ax, by - ay];
    const length = dx * dx + dy * dy;
    let [farthest, at] = [tolerance * tolerance, 0];
    for (let i = from + 1; i < to; i++) {
      const [px, py] = [points[i][0] - ax, points[i][1] - ay];
      const along = length ? Math.min(1, Math.max(0, (px * dx + py * dy) / length)) : 0;
      const off = (px - along * dx) ** 2 + (py - along * dy) ** 2;
      if (off > farthest) [farthest, at] = [off, i];
    }
    if (at) {
      keep[at] = 1;
      parts.push([from, at], [at, to]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

const area = (ring) =>
  ring.reduce((sum, [x, y], i) => {
    const [px, py] = ring.at(i - 1);
    return sum + (px * y - x * py) / 2;
  }, 0);

/** The part of a ring on one side of a line, where `axis` is 0 for x and 1 for y (Sutherland-Hodgman). */
function cutRing(ring, axis, limit, side) {
  const inside = (point) => (point[axis] - limit) * side >= 0;
  const cut = [];
  ring.forEach((point, i) => {
    const before = ring.at(i - 1);
    if (inside(point) !== inside(before)) {
      const share = (limit - before[axis]) / (point[axis] - before[axis]);
      const other = before[1 - axis] + share * (point[1 - axis] - before[1 - axis]);
      cut.push(axis ? [other, limit] : [limit, other]);
    }
    if (inside(point)) cut.push(point);
  });
  return cut;
}

/** The same for a line, which may fall into several. */
function cutLine(line, axis, limit, side) {
  const inside = (point) => (point[axis] - limit) * side >= 0;
  const lines = [];
  let now;
  line.forEach((point, i) => {
    const before = line[i - 1];
    if (before && inside(point) !== inside(before)) {
      const share = (limit - before[axis]) / (point[axis] - before[axis]);
      const other = before[1 - axis] + share * (point[1 - axis] - before[1 - axis]);
      const crossing = axis ? [other, limit] : [limit, other];
      if (now) {
        now.push(crossing);
        now = undefined;
      } else lines.push((now = [crossing]));
    }
    if (!inside(point)) return;
    if (now) now.push(point);
    else lines.push((now = [point]));
  });
  return lines.filter(({ length }) => length > 1);
}

/** Cuts shapes into columns or rows of tiles, and hands on what is in each. */
function strips(shapes, cut, axis, count, each) {
  const at = new Map();
  for (const shape of shapes) {
    let [low, high] = [Infinity, -Infinity];
    for (const point of shape) {
      low = Math.min(low, point[axis]);
      high = Math.max(high, point[axis]);
    }
    const first = Math.max(0, Math.floor((low - OVER) / EXTENT));
    const last = Math.min(count - 1, Math.floor((high + OVER) / EXTENT));
    for (let i = first; i <= last; i++) {
      const [from, to] = [i * EXTENT - OVER, (i + 1) * EXTENT + OVER];
      let parts = [shape];
      if (low < from) parts = parts.flatMap((part) => cut(part, axis, from, 1));
      if (high > to) parts = parts.flatMap((part) => cut(part, axis, to, -1));
      if (parts.length) at.set(i, [...(at.get(i) ?? []), ...parts]);
    }
  }
  for (const [i, parts] of at) each(i, parts);
}

class Bytes {
  bytes = [];
  number(value) {
    while (value > 127) {
      this.bytes.push((value & 127) | 128);
      value >>>= 7;
    }
    this.bytes.push(value);
  }
  step(value) {
    this.number(value < 0 ? -value * 2 - 1 : value * 2);
  }
}

/** The tiles of one level, by their place in it. */
function cutLevel({ level, tolerance, layers }) {
  const count = 2 ** level;
  /** For each tile, its shapes by kind and zoom. */
  const tiles = new Map();
  const add = (x, y, kind, zoom, shapes) => {
    const tile = y * count + x;
    if (!tiles.has(tile)) tiles.set(tile, new Map());
    const group = KINDS.indexOf(kind) * 1000 + Math.round(zoom * 10);
    const groups = tiles.get(tile);
    if (!groups.has(group)) groups.set(group, []);
    for (const shape of shapes) groups.get(group).push(shape);
  };
  // The last level is for every zoom after it, and the others for two each.
  const until = level === levels.at(-1).level ? Infinity : level + 2;

  for (const [kind, files, wanted, from] of layers) {
    for (const { type, coordinates, about } of files.flatMap(features)) {
      if (!wanted(about)) continue;
      const zoom = Math.min(from(about), 25);
      if (zoom >= until) continue;
      const place = (point) => project(point).map((part) => part * count * EXTENT);
      if (kind === "town") {
        const [x, y] = place(coordinates);
        const tile = [Math.floor(x / EXTENT), Math.floor(y / EXTENT)];
        const at = [Math.round(x - tile[0] * EXTENT), Math.round(y - tile[1] * EXTENT)];
        add(...tile, kind, zoom, [{ at, name: about.name_en || about.name, people: about.pop_max }]);
        continue;
      }
      const areas = kind === "land" || kind === "lake";
      let shapes;
      if (areas) {
        // The edges of the world are no coasts, so they go where a tile is cut off.
        const world = count * EXTENT;
        const push = (part) => (part <= 0.5 ? -OVER * 2 : part >= world - 0.5 ? world + OVER * 2 : part);
        shapes = (type === "Polygon" ? [coordinates] : coordinates).flatMap((rings) =>
          rings.flatMap((ring, i) => {
            const points = ring.slice(0, -1).map(place);
            // As a line it would start and end at one point, and fold up.
            const half = points.length >> 1;
            let small = [
              ...simplify(points.slice(0, half + 1), tolerance).slice(0, -1),
              ...simplify([...points.slice(half), points[0]], tolerance).slice(0, -1),
            ];
            if (small.length < 3 && level === levels.at(-1).level) small = points;
            const size = area(small);
            if (small.length < 3 || (Math.abs(size) < 6 && level !== levels.at(-1).level)) return [];
            // What is around turns one way, and holes the other.
            if (size > 0 === i > 0) small.reverse();
            return [small.map(([x, y]) => [push(x), y])];
          }),
        );
      } else {
        shapes = (type === "LineString" ? [coordinates] : coordinates).map((line) =>
          simplify(line.map(place), tolerance),
        );
      }
      const cut = areas ? (...how) => [cutRing(...how)].filter(({ length }) => length > 2) : cutLine;
      strips(shapes, cut, 0, count, (x, column) =>
        strips(column, cut, 1, count, (y, parts) =>
          add(
            x,
            y,
            kind,
            zoom,
            parts.map((part) => part.map(([px, py]) => [px - x * EXTENT, py - y * EXTENT])),
          ),
        ),
      );
    }
  }
  return new Map([...tiles].map(([tile, groups]) => [tile, write(groups)]));
}

/** Lines that go on where another ends become one, which takes less room. */
function join_lines(lines) {
  const key = ([x, y]) => `${x},${y}`;
  const starts = new Map();
  for (const line of lines) if (!starts.has(key(line[0]))) starts.set(key(line[0]), line);
  const used = new Set();
  const all = [];
  const isEnd = new Set(lines.map((line) => key(line.at(-1))));
  const order = [...lines.filter((line) => !isEnd.has(key(line[0]))), ...lines];
  for (const line of order) {
    if (used.has(line)) continue;
    used.add(line);
    const joined = [...line];
    for (let next; (next = starts.get(key(joined.at(-1)))) && !used.has(next);) {
      used.add(next);
      joined.push(...next.slice(1));
    }
    all.push(joined);
  }
  return all;
}

function write(groups) {
  const out = new Bytes();
  for (const [group, shapes] of [...groups].sort(([a], [b]) => a - b)) {
    const kind = KINDS[Math.floor(group / 1000)];
    const written = new Bytes();
    let count = 0;
    if (kind === "town") {
      shapes.sort((a, b) => b.people - a.people || (a.name < b.name ? -1 : 1));
      for (const { at, name } of shapes) {
        const bytes = Buffer.from(name);
        for (const part of [...at, bytes.length]) written.number(part);
        written.bytes.push(...bytes);
        count++;
      }
    } else {
      const areas = kind === "land" || kind === "lake";
      const rounded = shapes.map((shape) =>
        shape
          .map(([x, y]) => [Math.round(x), Math.round(y)])
          .filter(([x, y], i, all) => !i || x !== all[i - 1][0] || y !== all[i - 1][1]),
      );
      let [x, y] = [0, 0];
      for (const shape of areas ? rounded : join_lines(rounded)) {
        if (shape.length < (areas ? 3 : 2)) continue;
        written.number(shape.length);
        for (const [nextX, nextY] of shape) {
          written.step(nextX - x);
          written.step(nextY - y);
          [x, y] = [nextX, nextY];
        }
        count++;
      }
    }
    if (!count) continue;
    for (const part of [Math.floor(group / 1000), group % 1000, count]) out.number(part);
    for (const byte of written.bytes) out.bytes.push(byte);
  }
  const zipped = gzipSync(Uint8Array.from(out.bytes), { level: 9 });
  // The system it was made on, which would make the file differ from one to another.
  zipped[9] = 255;
  return zipped;
}

const tiles = [];
for (const level of levels) {
  const cut = cutLevel(level);
  for (let i = 0; i < 4 ** level.level; i++) tiles.push(cut.get(i) ?? Buffer.alloc(0));
  const size = [...cut.values()].reduce((sum, { length }) => sum + length, 0);
  const largest = Math.max(...[...cut.values()].map(({ length }) => length));
  console.log(`level ${level.level}: ${cut.size} tiles, ${size >> 10} KB, the largest ${largest >> 10} KB`);
}
const starts = Buffer.alloc((tiles.length + 1) * 4);
let end = 0;
tiles.forEach((tile, i) => {
  starts.writeUInt32LE(end, i * 4);
  end += tile.length;
});
starts.writeUInt32LE(end, tiles.length * 4);
const world = Buffer.concat([Buffer.from("TRIPSMAP"), starts, ...tiles]);
const path = (to) => fileURLToPath(new URL(`../${to}`, import.meta.url));
writeFileSync(path("map/world.bin"), world);
// It is in the address of every tile, so browsers may keep them for good.
const version = createHash("sha256").update(world).digest("hex").slice(0, 12);
writeFileSync(path("map/version"), version);
writeFileSync(
  path("web/src/map/version.ts"),
  `// Written by scripts/update-map.mjs, as is map/version.\nexport const version = "${version}";\n`,
);
console.log(`${world.length >> 10} KB in all, version ${version}`);
