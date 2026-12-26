import { api, Refused } from "./api.ts";
import { daysBetween, today } from "./dates.svelte.ts";
import type { Look } from "./look.ts";
import type { Town } from "./town.ts";

/** Something planned or done on a Day. Without a Day it is an Idea. */
export interface Stop {
  id: string;
  name: string;
  /** As the clocks there show it, such as `09:30`. */
  time: string | null;
  /** As someone wrote it, or empty. */
  address: string;
  town: Town | null;
  note: string;
  skipped: boolean;
}

export interface Day {
  id: string;
  /** From 1. It changes when Days before it are added or removed, and so does the date. */
  number: number;
  date: string | null;
  /** Everything on it, in one order. What has a time is in order of time. */
  items: Stop[];
}

/** What a User is to a Trip. */
export type Role = "owner" | "editor" | "viewer";

export interface Trip {
  id: string;
  name: string;
  look: Look;
  /** The date of Day 1. */
  startsOn: string | null;
  days: Day[];
  ideas: Stop[];
  /** What the User who is signed in is to it. */
  role: Role;
}

/** Whether the signed-in User may change the Trip. Leave out every control that they can't use. */
export const mayChange = ({ role }: Pick<Trip, "role">) => role !== "viewer";

/** A Trip as the list of them has it, with only the number of Days. */
export type ListedTrip = Omit<Trip, "days" | "ideas"> & { days: number };

/** The most Days a Trip can have. */
export const MOST_DAYS = 366;

/** The most Stops and Ideas a Trip can have. */
export const MOST_STOPS = 2000;

export type Phase = "now" | "before" | "after";

/** Whether a Trip is over, happening today, or still to come, as one without dates always is. */
export function phase({ startsOn, days }: ListedTrip): Phase {
  if (!startsOn) return "before";
  const day = daysBetween(startsOn, today.date);
  return day < 0 ? "before" : day < days ? "now" : "after";
}

/** The Trip whose page is open, for every tab of it. */
export class OpenTrip {
  /** None until the server has answered. */
  trip = $state<Trip>();
  /** It doesn't exist, or this User may not see it, or no longer. */
  gone = $state(false);
  /** The server gave no answer, so what is here may be old. */
  unanswered = $state(false);
  /** The last change was refused, because the User's role is another one now. */
  refused = $state(false);
  #path: string;
  #asked = 0;

  constructor(id: string) {
    this.#path = `/api/trips/${id}`;
    void this.load();
  }

  /** Asks the server for the Trip as it is now. It never throws: a failure is in `unanswered`. */
  load = async () => {
    // Only the answer to the latest question counts, whichever comes first.
    const asked = ++this.#asked;
    try {
      const trip = await api<Trip>("GET", this.#path);
      if (asked === this.#asked) Object.assign(this, { trip, unanswered: false });
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      if (asked !== this.#asked) return;
      if (error.code === "not_found") this.gone = true;
      else this.unanswered = true;
    }
  };

  /**
   * Changes something under the Trip's address, such as `/days`, and shows the
   * Trip as it is then. Call it in an `Attempt`: it throws if nothing changed.
   * It doesn't if the User lost the Trip or their role, which the page says.
   */
  change = async <Answer = void>(method: string, path: string, body?: unknown): Promise<Answer | undefined> => {
    this.refused = false;
    try {
      return await api<Answer>(method, this.#path + path, body);
    } catch (error) {
      if (error instanceof Refused && error.code === "forbidden") this.refused = true;
      // Someone removed what this was about, which the page is about to show.
      else if (!(error instanceof Refused && error.code === "not_found")) throw error;
    } finally {
      await this.load();
    }
  };
}
