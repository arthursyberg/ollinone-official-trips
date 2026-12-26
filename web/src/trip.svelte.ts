import { AddingPhotos } from "./adding.svelte.ts";
import { api, Refused, upload } from "./api.ts";
import { latest } from "./latest.ts";
import { follow } from "./live.ts";
import type { Look } from "./look.ts";
import type { Postcard } from "./postcards.ts";
import type { Turn } from "./today.ts";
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
  /** Someone picked it, or that there is none, so the address doesn't change it. */
  townPicked: boolean;
  note: string;
  skipped: boolean;
}

export type Kind = "flight" | "train" | "stay" | "car" | "restaurant" | "ticket";

/** Something booked, on its real dates. What of it is on a Day is a `Moment`. */
export interface Booking {
  id: string;
  kind: Kind;
  name: string;
  startsOn: string;
  /** As the clocks there show it, as is `endTime`. */
  startTime: string | null;
  /** None for what has no end, such as a table in a restaurant. */
  endsOn: string | null;
  endTime: string | null;
  address: string;
  town: Town | null;
  /** Someone picked it, or that there is none, so the address doesn't change it. */
  townPicked: boolean;
  /** Where it arrives or is returned, if someone said so. */
  endAddress: string;
  endTown: Town | null;
  endTownPicked: boolean;
  /** Why someone should look whether it is still right. */
  check: { moved: number; outside: boolean } | null;
  /** Not there for a Viewer who isn't a Traveler. */
  private: {
    confirmation: string;
    /** The ids of the Travelers it is for. */
    travelers: string[];
    files: BookingFile[];
  } | null;
}

export interface BookingFile {
  id: string;
  name: string;
  /** Its media type, by what is in it. */
  type: string;
  /** In bytes. */
  size: number;
}

/** What of a Booking happens on a Day. */
export interface Moment {
  /** For a night, that of the Booking. */
  id: string;
  /** The Booking's id. */
  booking: string;
  moment: "start" | "night" | "end";
  time: string | null;
  /** What it is sorted by: its time, unless it lands earlier by the clock than it left. */
  sortedBy: string | null;
  address: string;
  town: Town | null;
}

export type Item = Stop | Moment;

export const isMoment = (item: Item): item is Moment => "booking" in item;

/** The Stops on a Day, without its Bookings. */
export const stopsOn = ({ items }: Day): Stop[] => items.filter((item): item is Stop => !isMoment(item));

/** Everything on a Day but for skipped Stops. */
export const doneOn = ({ items }: Day): Item[] => items.filter((item) => isMoment(item) || !item.skipped);

export interface Day {
  id: string;
  /** From 1. It changes when Days before it are added or removed, and so does the date. */
  number: number;
  date: string | null;
  /** Everything on it, in one order. What has a time is in order of time, and the nights come last. */
  items: Item[];
}

/** The Towns of a Trip in the order it first comes to them, and the line that joins them. */
export interface Route {
  towns: {
    town: Town;
    /** The numbers of the Days on which something happens there. There is at least one. */
    days: number[];
  }[];
  /** From one of `towns` to another, by their place in it, in the order they are traveled. */
  legs: Leg[];
}

export interface Leg {
  from: number;
  to: number;
  flight: boolean;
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
  /** When which Day is today. Ask `at` in today.ts. */
  today: Turn[];
  /** What the User who is signed in is to it. */
  role: Role;
  /** Whether that User is a Traveler. */
  traveling: boolean;
  /** In order of time, on a Day or not. */
  bookings: Booking[];
  /** Through everything that is on a Day, but for skipped Stops. */
  route: Route;
  /** What fills the letters of its name. */
  letters: {
    /** The ids of their entries in the Journal, one after another. */
    photos: string[];
    /** Whether someone chose them. If not, Trips took some from the whole Journal. */
    chosen: boolean;
  };
  /** One for each Town from the first Day there, or at once without dates, and those from Towns it no longer goes to last. */
  postcards: Postcard[];
  /** Who is going, for those who may see whom a Booking is for. */
  travelers: { id: string; username: string }[] | null;
}

/** Whether the signed-in User may change the Trip. Leave out every control that they can't use. */
export const mayChange = ({ role }: Pick<Trip, "role">) => role !== "viewer";

/** A Trip as the list of them has it, with only the number of Days. */
export type ListedTrip = Omit<Trip, "days" | "ideas" | "bookings" | "route" | "postcards" | "travelers"> & {
  days: number;
};

/** The most Days a Trip can have. */
export const MOST_DAYS = 366;

/** The most Stops and Ideas a Trip can have. */
export const MOST_STOPS = 2000;

/** The most Bookings a Trip can have. */
export const MOST_BOOKINGS = 500;

/** The most files a Booking can have. */
export const MOST_FILES = 20;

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
  /** How often the Trip was loaded. Whatever loads more about it does that again when this changes. */
  loaded = $state(0);
  /** The photos on their way into its Journal. They go on whichever tab is open. */
  adding: AddingPhotos;
  #path: string;

  constructor(id: string) {
    this.#path = `/api/trips/${id}`;
    this.adding = new AddingPhotos(this, this.#path);
  }

  /** Loads the Trip, now and whenever someone changes it, until what this gives is called. */
  follow = () => follow(`${this.#path}/events`, this.load);

  /** Asks the server for the Trip as it is now. It never throws: a failure is in `unanswered`. */
  load = latest(async () => {
    try {
      const trip = await api<Trip>("GET", this.#path);
      Object.assign(this, { trip, unanswered: false, gone: false, loaded: this.loaded + 1 });
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      if (error.code === "not_found") this.gone = true;
      else this.unanswered = true;
    }
  });

  /**
   * Changes something under the Trip's address, such as `/days`, and shows the
   * Trip as it is then. Call it in an `Attempt`: it throws if nothing changed.
   * It doesn't if the User lost the Trip or their role, which the page says.
   */
  change = async (method: string, path: string, body?: unknown, key?: string): Promise<void> => {
    this.refused = false;
    try {
      await this.write(method, path, body, key);
    } catch (error) {
      if (error instanceof Refused && error.code === "forbidden") this.refused = true;
      // Someone removed what this was about, which the page is about to show.
      else if (!(error instanceof Refused && error.code === "not_found")) throw error;
    }
  };

  /**
   * The same for what someone typed: it throws whatever the reason, so that the
   * form can stay and say it with a pages/trip/NotSaved.svelte. Something new
   * needs a `key`, which a `Once` or a `Draft` from once.svelte.ts has.
   */
  write = <Answer = void>(method: string, path: string, body?: unknown, key?: string): Promise<Answer> =>
    this.#andLoad(api<Answer>(method, this.#path + path, body, { key }));

  /** The same for a file. */
  send = <Answer>(path: string, file: Blob, key: string): Promise<Answer> =>
    this.#andLoad(upload<Answer>(this.#path + path, file, key));

  async #andLoad<Answer>(asked: Promise<Answer>): Promise<Answer> {
    try {
      const answer = await asked;
      await this.load();
      return answer;
    } catch (error) {
      const loaded = this.load();
      // If nothing comes back now, that wouldn't either, and someone waits to hear so.
      if (!(error instanceof Refused && error.code === "offline")) await loaded;
      throw error;
    }
  }
}
