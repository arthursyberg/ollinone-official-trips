/** When and where a photo was taken, as far as its file says. */
export interface Taken {
  /** The local date there, such as `2026-09-13`, or `null`. */
  date: string | null;
  /** The local time there, such as `10:12:30`, or empty. */
  time: string;
  place: { lat: number; lon: number } | null;
}

const unknown: Taken = { date: null, time: "", place: null };

/**
 * Reads the EXIF data of a photo. JPEG, PNG, WebP, HEIC and AVIF each keep it
 * somewhere else, but always as the same block with its name in front, so this
 * looks for that. It only makes a suggestion, so whatever is odd is unknown.
 */
export async function takenOf(file: Blob): Promise<Taken> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const start = startOfExif(bytes);
  if (start < 0) return unknown;
  try {
    return read(new DataView(bytes.buffer, start));
  } catch {
    // Something in it points outside the file.
    return unknown;
  }
}

/** Where the block starts, or -1. */
function startOfExif(bytes: Uint8Array): number {
  const named = (at: number, name: string) => at >= 0 && [...name].every((c, i) => bytes[at + i] === c.charCodeAt(0));
  for (let at = 0; at + 8 < bytes.length; at++) {
    const [a, b, c, d] = [bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]];
    // It begins with `II*` or `MM*`, which says how its numbers are written.
    const begins =
      (a === 0x49 && b === 0x49 && c === 0x2a && d === 0) || (a === 0x4d && b === a && c === 0 && d === 0x2a);
    if (begins && (named(at - 6, "Exif\0\0") || named(at - 4, "eXIf") || named(at - 8, "EXIF"))) return at;
  }
  return -1;
}

const GPS = 0x8825;
const DETAILS = 0x8769;
const TAKEN = 0x9003;
const DIGITIZED = 0x9004;

function read(data: DataView): Taken {
  const little = data.getUint16(0) === 0x4949;
  const short = (at: number) => data.getUint16(at, little);
  const long = (at: number) => data.getUint32(at, little);

  /** The values in a list of them, by what they are: how many there are, and where they start. */
  function list(at: number) {
    const found = new Map<number, { count: number; at: number }>();
    for (let i = 0; i < short(at); i++) {
      const row = at + 2 + i * 12;
      const [type, count] = [short(row + 2), long(row + 4)];
      const size = count * ([0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8][type] ?? 1);
      found.set(short(row), { count, at: size > 4 ? long(row + 8) : row + 8 });
    }
    return found;
  }
  type List = ReturnType<typeof list>;
  const inside = (outer: List, what: number): List => {
    const found = outer.get(what);
    return found ? list(long(found.at)) : new Map();
  };
  const text = (from: List, what: number) => {
    const { count, at } = from.get(what) ?? { count: 0, at: 0 };
    return Array.from({ length: Math.min(count, 40) }, (_, i) => String.fromCharCode(data.getUint8(at + i))).join("");
  };
  /** Degrees, minutes and seconds, each as a fraction. */
  const degrees = (what: number, ref: string) => {
    const found = gps.get(what);
    if (!found || found.count !== 3) return NaN;
    const [whole, minutes, seconds] = [0, 8, 16].map((i) => {
      const [over, under] = [long(found.at + i), long(found.at + i + 4)];
      return over ? over / under : 0;
    }) as [number, number, number];
    return (whole + minutes / 60 + seconds / 3600) * (/^[SW]/.test(ref) ? -1 : 1);
  };

  const main = list(long(4));
  const details = inside(main, DETAILS);
  const gps = inside(main, GPS);
  const [, year, month, day, time] =
    /^(\d{4}):(\d\d):(\d\d) (\d\d:\d\d:\d\d)/.exec(text(details, TAKEN) || text(details, DIGITIZED)) ?? [];
  const date = `${year}-${month}-${day}`;
  const [lat, lon] = [degrees(2, text(gps, 1)), degrees(4, text(gps, 3))];
  // A camera that doesn't know where it is may say 0, 0, which is in the sea.
  const known = Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat !== 0 || lon !== 0);
  return {
    ...(time && !Number.isNaN(Date.parse(date)) ? { date, time } : { date: null, time: "" }),
    place: known ? { lat, lon } : null,
  };
}
