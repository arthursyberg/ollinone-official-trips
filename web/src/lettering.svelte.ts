/** How parts/Lettering.svelte spells a name, and where each letter goes. */

const FONT = '"Bowlby One"';
/** What the browser has itself, for a name that Bowlby One can't draw. */
const HEAVY = '"Arial Black", system-ui, sans-serif';

/** Letters smaller than this, in pixels, are hard to read, so a word breaks before it shrinks further. */
const READABLE = 20;
/** On a card as small as a stamp they may be this part of its width, so that Portland isn’t two words. */
const READABLE_SHARE = 0.11;

/** Letters no accent can be taken off. Bowlby One has Æ, Ø, Þ, Ð, Œ and Ł. */
const PLAIN: Record<string, string> = { Đ: "D", Ħ: "H", Ŧ: "T", ẞ: "SS", ʻ: "’", ʼ: "’", "‐": "-", "‑": "-" };

/** What Bowlby One has, out of what is left without accents. */
const CAN_DRAW = /^[ -~¡-¬®-ÿŁŒ–—‘-‚“-„•…‹›⁄€™]*$/;

/** Scripts whose letters stand alone. In any other, they may join, so a word stays in one piece. */
const LETTER_BY_LETTER =
  /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Armenian}\p{Script=Georgian}\p{Script=Hebrew}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Common}\p{Script=Inherited}]*$/u;
const RIGHT_TO_LEFT = /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;

/** One font and how tall its letters are, all in parts of the font's size. */
interface Face {
  family: string;
  weight: number;
  /** From the baseline to the top of a letter, and to the lowest part of one. */
  above: number;
  below: number;
  /** From one baseline to the next. */
  line: number;
}
const LETTERED: Face = { family: FONT, weight: 400, above: 0.745, below: 0.02, line: 1 };
const BROWSERS: Face = { family: HEAVY, weight: 900, above: 0.95, below: 0.28, line: 1.35 };

/** The light edge around each letter and the deep block behind it, in parts of the font's size. */
export const EDGE = 0.024;
export const BLOCK = { x: 0.06, y: 0.075 };

export interface Letter {
  text: string;
  /** Counts the name's letters, from 0. */
  turn: number;
  x: number;
  width: number;
}
export interface Line {
  letters: Letter[];
  /** Its baseline. */
  y: number;
}
export interface Layout {
  face: Face;
  size: number;
  lines: Line[];
  height: number;
}

/** How long a page waits for its fonts, in milliseconds. */
const PATIENCE = 3000;

/**
 * Whether the fonts are here. App.svelte shows no page before, or everything on
 * it would move under someone's finger once they come. If they take too long,
 * pages are written in what the browser has, for as long as Trips is open.
 */
export const fonts = $state({ ready: false, lettered: true });
const asked = Promise.allSettled([
  // The letter Ł is in a file of its own.
  document.fonts.load(`1em ${FONT}`, "AŁ"),
  document.fonts.load("1em Yellowtail"),
  document.fonts.load("1em 'Figtree Variable'"),
]);
const late = new Promise<"late">((resolve) => setTimeout(resolve, PATIENCE, "late"));
Promise.race([asked, late]).then((came) => {
  // fonts.css then takes the browser's own for everything.
  if (came === "late") document.documentElement.dataset.fonts = "late";
  Object.assign(fonts, { ready: true, lettered: came !== "late" });
});

/** Capitals without accents, as the lettering spells a name. */
function spell(name: string): string {
  return (
    name
      .trim()
      .normalize("NFD")
      // Only here is a mark an accent. In other scripts, such as Japanese, it makes another letter.
      .replace(/([\p{Script=Latin}\p{Script=Greek}])[\u0300-\u036f]+/gu, "$1")
      .normalize("NFC")
      // Georgian capitals are newer than most fonts.
      .replace(/\P{Script=Georgian}+/gu, (text) => text.toUpperCase())
      .replace(/[ĐĦŦẞʻʼ‐‑]/g, (letter) => PLAIN[letter]!)
  );
}

/** How far a text takes the pen, and how far its ink reaches left and right of where it began, in parts of the font's size. */
interface Extent {
  pen: number;
  left: number;
  right: number;
}
const canvas = document.createElement("canvas").getContext("2d")!;
canvas.textAlign = "left";
function measure(face: Face, text: string): Extent {
  canvas.font = `${face.weight} 100px ${face.family}`;
  const { width, actualBoundingBoxLeft, actualBoundingBoxRight } = canvas.measureText(text);
  return { pen: width / 100, left: actualBoundingBoxLeft / 100, right: actualBoundingBoxRight / 100 };
}

/** How wide a text is, in parts of the font's size. */
export function widthOf(text: string, family: string): number {
  canvas.font = `100px ${family}`;
  return canvas.measureText(text).width / 100;
}

/** How many photos a name has room for, one in each letter. */
export const lettersIn = (name: string) => spell(name).split(/\s+/).flatMap(pieces).length;

const graphemes = new Intl.Segmenter();
/** Splits a word into the pieces that take a color or photo each. */
function pieces(word: string): string[] {
  return LETTER_BY_LETTER.test(word) ? Array.from(graphemes.segment(word), ({ segment }) => segment) : [word];
}

/** What stays together on a line, and whether a space comes before it. */
interface Word {
  text: string;
  space: boolean;
}

/**
 * Lays a name out in letters of `size` pixels, in as many lines as `width`
 * asks for. It shrinks them only for a word wider than that, or for more lines
 * than fit in `height`.
 */
export function layOut(name: string, size: number, width: number, height: number, centered: boolean): Layout {
  const spelled = spell(name);
  const face = fonts.lettered && CAN_DRAW.test(spelled) ? LETTERED : BROWSERS;
  const words: Word[] = spelled
    .split(/\s+/)
    .flatMap((word) => word.split(/(?<=[^-]-)(?=[^-])/).map((text, i) => ({ text, space: i === 0 })));
  const extents = new Map<string, Extent>();
  const extentOf = (text: string) => {
    if (!extents.has(text)) extents.set(text, measure(face, text));
    return extents.get(text)!;
  };
  const widthOf = (text: string) => extentOf(text).left + extentOf(text).right;

  const room = (size: number) => width / size - 2 * EDGE - BLOCK.x;
  const heightOf = (lines: number) => (lines - 1) * face.line + face.above + face.below + 2 * EDGE + BLOCK.y;

  /** Fills lines of at most `room` with the words. A word wider than that gets a line of its own. */
  function wrap(words: Word[], room: number): string[] {
    const lines: string[] = [];
    for (const { text, space } of words) {
      const longer = lines.length ? lines.at(-1) + (space ? " " : "") + text : "";
      if (longer && widthOf(longer) <= room) lines[lines.length - 1] = longer;
      else lines.push(text);
    }
    return lines;
  }

  /** Breaks each word that is wider than `room`. */
  function broken(words: Word[], room: number): Word[] {
    return words.flatMap((word) => {
      const parts: Word[] = [];
      const hyphen = /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}/u.test(word.text) ? "" : "-";
      let rest = pieces(word.text);
      while (rest.length > 1 && widthOf(rest.join("")) > room) {
        let taken = rest.length - 1;
        while (taken > 1 && widthOf(rest.slice(0, taken).join("") + hyphen) > room) taken--;
        parts.push({ text: rest.slice(0, taken).join("") + hyphen, space: word.space && !parts.length });
        rest = rest.slice(taken);
      }
      return [...parts, { text: rest.join(""), space: word.space && !parts.length }];
    });
  }

  const fits = (lines: string[], size: number) =>
    lines.every((line) => widthOf(line) <= room(size)) && heightOf(lines.length) * size <= height;
  /** The largest size up to `most` at which it fits, or 0. */
  function largest(least: number, most: number, linesAt: (size: number) => string[]): number {
    if (fits(linesAt(most), most)) return most;
    if (!fits(linesAt(least), least)) return 0;
    for (let i = 0; i < 16; i++) {
      const middle = (least + most) / 2;
      if (fits(linesAt(middle), middle)) least = middle;
      else most = middle;
    }
    return least;
  }

  const whole = (size: number) => wrap(words, room(size));
  const inParts = (size: number) => wrap(broken(words, room(size)), room(size));
  const readable = Math.min(READABLE, size, READABLE_SHARE * width);
  let linesAt = whole;
  let fitting = largest(readable, size, whole);
  if (!fitting) {
    linesAt = inParts;
    fitting = largest(readable / 20, readable, inParts) || readable / 20;
  }

  // The same number of lines, but as even as they get.
  let lines = linesAt(fitting);
  if (linesAt === whole && lines.length > 1) {
    let [narrow, wide] = [Math.max(...words.map(({ text }) => widthOf(text))), room(fitting)];
    for (let i = 0; i < 12; i++) {
      const middle = (narrow + wide) / 2;
      if (wrap(words, middle).length === lines.length) wide = middle;
      else narrow = middle;
    }
    lines = wrap(words, wide);
  }

  let turn = 0;
  return {
    face,
    size: fitting,
    height: heightOf(lines.length) * fitting,
    lines: lines.map((line, i) => {
      const free = room(fitting) - widthOf(line);
      const start = EDGE + extentOf(line).left + (centered ? free / 2 : 0);
      const backwards = RIGHT_TO_LEFT.test(line);
      const letters: Letter[] = [];
      let before = "";
      for (const text of line.split(/(\s+)/).flatMap((part) => (part.trim() ? pieces(part) : [part]))) {
        before += text;
        const [end, width] = [extentOf(before).pen, extentOf(text).pen];
        if (!text.trim()) continue;
        const x = start + (backwards ? extentOf(line).pen - end : end - width);
        letters.push({ text, turn: turn++, x: x * fitting, width: width * fitting });
      }
      return { letters, y: (EDGE + face.above + i * face.line) * fitting };
    }),
  };
}
