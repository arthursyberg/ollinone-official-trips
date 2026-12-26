import { creditOf, photoAt } from "./journal.ts";
import type { Look } from "./look.ts";
import type { Town } from "./town.ts";

/** A card from one of a Trip's Towns. An untouched one is nobody's, and becomes its author's with the first change. */
export interface Postcard {
  /** `null` for an untouched one. */
  id: string | null;
  town: Town;
  /** The numbers of the Days spent there. None if the Trip no longer goes there. */
  days: number[];
  /** Of the first of those Days, if the Trip has dates. */
  date: string | null;
  /** The username of whoever it is from, or `null` if it is untouched or they `left`. */
  author: string | null;
  /** They can't see the Trip any more, or were deleted from the Hub. */
  left: "trip" | "hub" | null;
  /** Whether the User who is signed in wrote it, so that they can change it. */
  mine: boolean;
  message: string;
  /** Whom it is to, in words. */
  to: string;
  /** The ids of their entries in the Journal, in order. */
  photos: string[];
  /** What those photos show, as far as someone described them. */
  shows: string[];
}

/** What a card has from its Trip. */
export interface FromTrip {
  id: string;
  name: string;
  look: Look;
}

/** A Trip in the list of all Postcards. */
export interface TripWithPostcards extends FromTrip {
  startsOn: string | null;
  postcards: Postcard[];
}

/** A card with its Trip, for where cards are shown. */
export interface ShownPostcard extends Postcard {
  /** Tells it from every other card. */
  key: string;
  trip: FromTrip;
}

export const shownFrom = (trip: FromTrip, postcards: Postcard[]): ShownPostcard[] =>
  postcards.map((card) => ({ ...card, key: card.id ?? `${trip.id}-${card.town.id}`, trip }));

/** Such as `from Theo` or `from removed user`, or nothing for an untouched one. */
export function fromWhom(card: Postcard): string {
  if (!card.id) return "";
  return `from ${card.author ?? creditOf(card).toLowerCase()}`;
}

/** What parts/Greetings.svelte draws on the front: one photo fills the card, and several fill the letters. */
export function frontOf(
  { trip, town, photos }: Pick<ShownPostcard, "trip" | "town" | "photos">,
  size: "small" | "large" = "small",
) {
  const [only, another] = photos;
  const front = { look: trip.look, name: town.name };
  if (only && !another) return { ...front, cover: photoAt(trip.id, only, size === "small" ? size : undefined) };
  return { ...front, photos: photos.map((photo) => photoAt(trip.id, photo, "small")) };
}
