import { clock, month } from "./dates.svelte.ts";

const small = "No One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve".split(" ");

/** How many there are, to start a title: `Four towns`, or `13 towns`. */
export const count = (number: number, one: string, more = `${one}s`) =>
  `${small[number] ?? number} ${number === 1 ? one : more}`;

/** How many there are, inside a sentence: `1 town` or `4 towns`. */
export const plural = (number: number, one: string) => `${number} ${one}${number === 1 ? "" : "s"}`;

/** Such as `Day 3`, `Days 1 and 2`, `Days 1 to 3 and 6`. */
export function daysInWords(days: number[]): string {
  const runs: [number, number][] = [];
  for (const day of days) {
    const last = runs.at(-1);
    if (last && day === last[1] + 1) last[1] = day;
    else runs.push([day, day]);
  }
  const parts = runs.flatMap(([from, to]): (string | number)[] =>
    to - from < 2 ? [...new Set([from, to])] : [`${from} to ${to}`],
  );
  return `${days.length === 1 ? "Day" : "Days"} ${inWords(parts.map(String))}`;
}

/** Such as `Portland, Bristol and Camden`. */
export const inWords = (names: string[]) => new Intl.ListFormat("en-GB").format(names);

/**
 * The months between two dates: `in September`, `in September and October`, or
 * `from June to September`, with the year if it isn't this one.
 */
export function monthsInWords(from: string, to: string): string {
  const [first, last] = [from, to].map((date) => ({ month: Number(date.slice(5, 7)), year: Number(date.slice(0, 4)) }));
  const apart = (last!.year - first!.year) * 12 + last!.month - first!.month;
  const start = first!.year === last!.year ? month(from).split(" ")[0]! : month(from);
  const end = last!.year === Number(clock.date.slice(0, 4)) ? month(to).split(" ")[0]! : month(to);
  if (!apart) return `in ${end}`;
  return apart === 1 ? `in ${start} and ${end}` : `from ${start} to ${end}`;
}
