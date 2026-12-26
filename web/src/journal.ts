import type { Town } from "./town.ts";
import { stopsOn, type Trip } from "./trip.svelte.ts";

/** A note or a photo in a Trip's Journal. */
export interface Entry {
  id: string;
  /** The id of its Day. */
  day: string;
  /** The id of the Stop it is about, which is on that Day. */
  stop: string | null;
  /** The username of whoever added it, or `null` if they `left`. */
  author: string | null;
  /** They can't see the Trip any more, or were deleted from the Hub. */
  left: "trip" | "hub" | null;
  /** Whether the User who is signed in added it, so that they can change it. */
  mine: boolean;
  /** What a note says. What a photo shows, which may be empty. */
  text: string;
  town: Town | null;
  /** The Town a photo was taken in, as far as anyone can tell: its own, or that of its Stop or Day. */
  takenIn: Town | null;
  /** Its pixels, or `null` for a note. */
  photo: { width: number; height: number } | null;
}

export type PhotoEntry = Entry & { photo: { width: number; height: number } };

export const isPhoto = (entry: Entry): entry is PhotoEntry => entry.photo !== null;

/** The address of a photo. The small one has 1024 pixels on its long side, for lists and lettering. */
export const photoAt = (trip: string, entry: string, size?: "small") =>
  `/api/trips/${trip}/photos/${entry}${size ? `/${size}` : ""}`;

/** The addresses of the photos in the letters of a Trip's name. */
export const inLettersOf = ({ id, letters }: Pick<Trip, "id" | "letters">) =>
  letters.photos.map((photo) => photoAt(id, photo, "small"));

/** Whom an entry is credited to. */
export const creditOf = ({ author, left }: Pick<Entry, "author" | "left">) =>
  author ?? (left === "hub" ? "Deleted user" : "Removed user");

/** The same with where it was, as in `Theo, at Pemaquid Point` or `Theo, in Camden`. */
export function captionOf(entry: Entry, trip: Trip): string {
  const stop = trip.days.flatMap(stopsOn).find(({ id }) => id === entry.stop);
  const where = stop ? `, at ${stop.name}` : entry.town ? `, in ${entry.town.name}` : "";
  return creditOf(entry) + where;
}

/** What a photo is for someone who can't see it: its description, or at least whose it is. */
export const altOf = (entry: Entry, trip: Trip) => entry.text || `Photo by ${captionOf(entry, trip)}`;
