import { daysBetween } from "./dates.svelte.ts";
import type { Booking, Kind, Moment, Trip } from "./trip.svelte.ts";

/** What each kind of Booking is called. */
export const kinds: Record<Kind, string> = {
  flight: "Flight",
  train: "Train",
  stay: "Stay",
  car: "Car",
  restaurant: "Restaurant",
  ticket: "Ticket",
};

/** What its start and its end are called. Those without an end are only what they are. */
export const ends: Record<Kind, { start: string; end: string } | undefined> = {
  flight: { start: "Departure", end: "Arrival" },
  train: { start: "Departure", end: "Arrival" },
  stay: { start: "Check in", end: "Check out" },
  car: { start: "Pick up", end: "Return" },
  restaurant: undefined,
  ticket: undefined,
};

/** Whether it ends in another place than it starts in. A car may. */
export const goesElsewhere = (kind: Kind) => kind === "flight" || kind === "train" || kind === "car";

/** Such as `1 night`. */
export const nights = (booking: Booking): string => {
  const count = booking.endsOn ? daysBetween(booking.startsOn, booking.endsOn) : 0;
  return count === 1 ? "1 night" : `${count} nights`;
};

/** Such as `Chicago time`, for what doesn't start and end by the same clock. */
export const clock = ({ kind }: Booking, town: Moment["town"]) =>
  town && (kind === "flight" || kind === "train") ? `${town.name} time` : undefined;

/** Such as `for Nora and Theo`, or nothing if it is for nobody in particular. */
export function whoFor(trip: Trip, booking: Booking): string | undefined {
  const names = (trip.travelers ?? [])
    .filter(({ id }) => booking.private?.travelers.includes(id))
    .map(({ username }) => username);
  return names.length ? `for ${new Intl.ListFormat("en-GB").format(names)}` : undefined;
}

/** What there is to say about a moment on a Day with this date, such as `Room in Bristol, check in`, and `2 nights`. */
export function describe(trip: Trip, moment: Moment, date: string | null) {
  const booking = trip.bookings.find(({ id }) => id === moment.booking)!;
  const zone = clock(booking, moment.town);
  if (moment.moment === "night") {
    const night = `Night ${daysBetween(booking.startsOn, date!) + 1} of ${nights(booking).split(" ")[0]}`;
    return { booking, zone, title: booking.name, details: night };
  }
  const starts = moment.moment === "start";
  const what = ends[booking.kind]?.[moment.moment].toLowerCase();
  const about = booking.kind === "stay" ? (starts ? nights(booking) : undefined) : kinds[booking.kind];
  const all = [about, zone, starts ? whoFor(trip, booking) : undefined].filter(Boolean).join(", ");
  const details = all && all[0]!.toUpperCase() + all.slice(1);
  return { booking, zone, title: booking.name + (what ? `, ${what}` : ""), details };
}

/** Why someone should look at a Booking that is flagged. */
export function question({ moved, outside }: NonNullable<Booking["check"]>): string {
  const by = Math.abs(moved) === 1 ? "a day" : `${Math.abs(moved)} days`;
  if (!moved) return "This booking is outside the trip’s dates. Is that right?";
  if (!outside) return `The plan moved by ${by}. Is this booking still right?`;
  return `The plan moved by ${by}, and this booking is outside the trip’s dates. Is it still right?`;
}
