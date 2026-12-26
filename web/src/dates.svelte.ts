/** Dates without a time, written as the server does: `2026-09-12`. */

/** The date it is at that moment, where the browser is. */
export function dateOf(moment: Date) {
  const two = (number: number) => `${number}`.padStart(2, "0");
  return `${moment.getFullYear()}-${two(moment.getMonth() + 1)}-${two(moment.getDate())}`;
}

const read = () => ({ minute: Math.floor(Date.now() / 60_000) * 60_000, date: dateOf(new Date()) });

/**
 * The time, for a page that stays open: the minute, in milliseconds, and the
 * date where the browser is. Which Day of a Trip is today isn't for this to
 * say, but for today.ts.
 */
export const clock = $state(read());
// It looks often, as a phone in a pocket stops counting, but changes only with the minute.
setInterval(() => Object.assign(clock, read()), 1000);

/** How many days `to` is after `from`. */
export const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;

function write(date: string, ...parts: Intl.DateTimeFormatOptions[]) {
  return parts
    .map((part) => new Intl.DateTimeFormat("en-US", { ...part, timeZone: "UTC" }).format(new Date(date)))
    .join(" ");
}

/** The year, if it isn't this one. */
const otherYear = (date: string): Intl.DateTimeFormatOptions[] =>
  date.slice(0, 4) === clock.date.slice(0, 4) ? [] : [{ year: "numeric" }];

/** `Sat 12 Sep` */
export const short = (date: string) => write(date, { weekday: "short" }, { day: "numeric" }, { month: "short" });
/** `Saturday 12 September` */
export const long = (date: string) => `${write(date, { weekday: "long" })} ${dayAndMonth(date)}`;
/** `12 September` */
export const dayAndMonth = (date: string) => write(date, { day: "numeric" }, { month: "long" }, ...otherYear(date));
/** `September 2026` */
export const month = (date: string) => write(date, { month: "long" }, { year: "numeric" });

/** The first and last date Trips takes, for the `min` and `max` of a field. */
export const reach = { min: "1900-01-01", max: "2199-12-31" };
