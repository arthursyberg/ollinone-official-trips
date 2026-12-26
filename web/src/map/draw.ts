import { EXTENT, levelFor, tileAt, type MapTown, type Shape, type Tile } from "./tiles.ts";
import { onMap, worldAt, type Line, type Size, type View } from "./view.ts";

/** The colors and font of a map, as the CSS around it has them. */
export interface Style {
  sea: string;
  land: string;
  shore: string;
  border: string;
  region: string;
  road: string;
  rail: string;
  route: string;
  /** For the towns that are only there to find one's way. */
  name: string;
  font: string;
  /** How large 1rem is. */
  rem: number;
}

/** A place on the map, from its middle. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export const meet = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

interface Place {
  level: number;
  x: number;
  y: number;
}

/** The tiles that a view needs. */
export function needed(view: View, size: Size): Place[] {
  const level = levelFor(view.zoom);
  const side = 2 ** level;
  const world = worldAt(view.zoom);
  const [across, down] = [size.width / 2 / world, size.height / 2 / world];
  const places: Place[] = [];
  for (let y = Math.max(0, Math.floor((view.y - down) * side)); y < Math.min(side, (view.y + down) * side); y++)
    for (let x = Math.floor((view.x - across) * side); x < (view.x + across) * side; x++) places.push({ level, x, y });
  // Those in the middle first.
  const far = ({ x, y }: Place) => Math.hypot((x + 0.5) / side - view.x, (y + 0.5) / side - view.y);
  return places.sort((a, b) => far(a) - far(b));
}

const kinds: Shape[] = ["land", "lake", "river", "region", "road", "rail", "border", "disputed"];

/**
 * Draws the map and the Route, with the names of towns where nothing in
 * `taken` is. `context` has its origin in the middle of the map and measures in
 * CSS pixels.
 */
export function draw(
  context: CanvasRenderingContext2D,
  view: View,
  size: Size,
  style: Style,
  route: Line[],
  taken: Box[],
  still: boolean,
) {
  const { width, height } = size;
  const world = worldAt(view.zoom);
  // On a television everything is larger, and so it shows as much as on a screen that is nearer.
  const larger = style.rem / 16;
  const zoom = view.zoom - Math.log2(larger);
  context.fillStyle = style.sea;
  context.fillRect(-width / 2, -height / 2, width, height);
  context.lineJoin = "round";

  const sharp: { place: Place; tile: Tile }[] = [];
  for (const place of needed(view, size)) {
    const tile = tileAt(place.level, place.x, place.y);
    if (tile) sharp.push({ place, tile });
    else insteadOf(place);
  }
  shapes(sharp);
  routeLines();
  if (!still) names(sharp);

  /** Until a tile is here, the same part of a coarser one that is. */
  function insteadOf(place: Place) {
    for (let level = place.level - 2; level >= 0; level -= 2) {
      const times = 2 ** (place.level - level);
      const coarser = { level, x: Math.floor(place.x / times), y: Math.floor(place.y / times) };
      const tile = tileAt(coarser.level, coarser.x, coarser.y);
      if (!tile) continue;
      const { left, top, wide } = cornerOf(place);
      context.save();
      context.beginPath();
      context.rect(left, top, wide, wide);
      context.clip();
      shapes([{ place: coarser, tile }]);
      context.restore();
      return;
    }
  }

  function cornerOf({ level, x, y }: Place) {
    const wide = world / 2 ** level;
    return { left: x * wide - view.x * world, top: y * wide - view.y * world, wide };
  }

  /** One kind after the other, so that no tile covers the edge of the one beside it. */
  function shapes(tiles: { place: Place; tile: Tile }[]) {
    for (const kind of kinds)
      for (const { place, tile } of tiles) {
        const { left, top, wide } = cornerOf(place);
        const scale = wide / EXTENT;
        context.save();
        context.translate(left, top);
        context.scale(scale, scale);
        const line = (path: Path2D, color: string, thick: number, dash: number[] = []) => {
          context.strokeStyle = color;
          context.lineWidth = (thick * larger) / scale;
          context.setLineDash(dash.map((part) => (part * larger) / scale));
          context.stroke(path);
        };
        for (const shape of tile.shapes) {
          if (shape.kind !== kind || shape.from > zoom) continue;
          if (kind === "land" || kind === "lake") {
            context.fillStyle = kind === "land" ? style.land : style.sea;
            context.fill(shape.path);
            line(shape.shore!, style.shore, kind === "land" ? 1.6 : 0.8);
          } else if (kind === "river") line(shape.path, style.sea, zoom < 5 ? 0.8 : 1.3);
          else if (kind === "region") line(shape.path, style.region, 1);
          // The smaller roads are thinner.
          else if (kind === "road") line(shape.path, style.road, shape.from < 5.5 ? 1.8 : 1.1);
          else if (kind === "rail") line(shape.path, style.rail, 1, zoom > 7 ? [4, 3] : []);
          else line(shape.path, style.border, 1.1, kind === "border" ? [] : [4, 4]);
        }
        context.restore();
      }
  }

  function routeLines() {
    context.save();
    context.lineCap = "round";
    context.setLineDash([0, (still ? 6 : 9) * larger]);
    for (const line of route) {
      const first = onMap(line[0]!, view);
      // It may come in from the side, on its way round the world.
      for (const side of [-world, 0, world]) {
        const xs = line.map(({ x }) => first.x + (x - line[0]!.x) * world + side);
        if (Math.max(...xs) < -width / 2 || Math.min(...xs) > width / 2) continue;
        context.beginPath();
        line.forEach(({ y }, i) => context.lineTo(xs[i]!, (y - view.y) * world));
        // An edge of land sets it off from the sea.
        context.strokeStyle = style.land;
        context.lineWidth = (still ? 4.4 : 6.5) * larger;
        context.stroke();
        context.strokeStyle = style.route;
        context.lineWidth = (still ? 3 : 4.5) * larger;
        context.stroke();
      }
    }
    context.restore();
  }

  function names(tiles: { place: Place; tile: Tile }[]) {
    const text = 0.8 * style.rem;
    context.save();
    context.font = `500 ${text}px ${style.font}`;
    context.textBaseline = "middle";
    const towns: (MapTown & { left: number; top: number })[] = [];
    for (const { place, tile } of tiles) {
      const { left, top, wide } = cornerOf(place);
      for (const town of tile.towns)
        if (town.from <= zoom)
          towns.push({ ...town, left: left + (town.x / EXTENT) * wide, top: top + (town.y / EXTENT) * wide });
    }
    towns.sort((a, b) => a.from - b.from);
    const full = [...taken];
    for (const { name, left, top } of towns) {
      if (Math.abs(left) > width / 2 || Math.abs(top) > height / 2) continue;
      const dot = { left: left - 6, right: left + 6, top: top - 6, bottom: top + 6 };
      if (full.some((box) => meet(box, dot))) continue;
      const box = {
        left: left - 6,
        right: left + 14 + context.measureText(name).width,
        top: top - text * 0.9,
        bottom: top + text * 0.9,
      };
      if (full.some((other) => meet(other, box))) continue;
      full.push(box);
      context.fillStyle = style.name;
      context.beginPath();
      context.arc(left, top, 2, 0, 7);
      context.fill();
      context.strokeStyle = style.land;
      context.lineWidth = 3;
      context.strokeText(name, left + 6, top);
      context.fillText(name, left + 6, top);
    }
    context.restore();
  }
}
