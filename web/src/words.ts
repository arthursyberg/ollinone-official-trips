const small = "No One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve".split(" ");

/** How many there are, to start a title: `Four towns`, or `13 towns`. */
export const count = (number: number, one: string, more = `${one}s`) =>
  `${small[number] ?? number} ${number === 1 ? one : more}`;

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
  return `${days.length === 1 ? "Day" : "Days"} ${new Intl.ListFormat("en-GB").format(parts.map(String))}`;
}
