import { api, Refused, upload } from "./api.ts";
import { Once, type Added } from "./once.svelte.ts";
import { shrink, Unreadable } from "./shrink.ts";
import { takenOf } from "./taken.ts";
import { at } from "./today.ts";
import type { Town } from "./town.ts";
import { stopsOn, type OpenTrip } from "./trip.svelte.ts";

/** Where photos go. */
export interface Where {
  /** The id of a Day, and of a Stop on it if there is one. */
  day: string;
  stop: string | null;
  town: Town | null;
}

/** A photo that someone picked, until it is in the Journal. */
export interface NewPhoto {
  id: string;
  /** The id of its entry, once it is added. */
  entry: string;
  /** What the file is called, which stays in this browser. */
  name: string;
  file: File;
  state: "waiting" | "unreadable" | "ready" | "sending" | "added" | "failed";
  /** Why it failed, by the codes of `Refused`. */
  why: string;
  /** How much of it is sent, from 0 to 1. */
  done: number;
  /** As Trips keeps it, and the address of a preview. */
  photo?: Blob;
  preview: string;
  /** The date it was taken, there. */
  date: string | null;
  time: string;
  where: Where;
  /** Someone chose where it goes, so that isn't a suggestion any more. */
  chosen: boolean;
  once: Once<Sent>;
  /** Its entry is somewhere else still. */
  moves: boolean;
}

/** Where a photo goes, as the server gets it. */
interface Sent {
  day: string;
  stop: string | null;
  town: number | null;
}

/** Photos that go to the same place for the same reason. */
export interface Group {
  key: string;
  photos: NewPhoto[];
  where: Where;
  /** What the suggestion is made from. `null` if they don't say when, or someone chose. */
  date: string | null;
  chosen: boolean;
  /** The date is one of the Trip's, so the Day comes from it. */
  fits: boolean;
}

/**
 * The photos being added to a Trip's Journal. They are made ready one after
 * the other, and sent one after the other, so that neither this browser nor
 * the Hub has to hold many at once.
 */
export class AddingPhotos {
  photos = $state<NewPhoto[]>([]);
  sending = $state(false);
  #open: OpenTrip;
  #path: string;
  #preparing = false;
  /** Towns by where a photo was taken, as many are taken in one place. */
  #near = new Map<string, Town | null>();

  constructor(open: OpenTrip, path: string) {
    this.#open = open;
    this.#path = path;
  }

  /** Whether any would be lost with the page. */
  get any(): boolean {
    return this.photos.some(({ state }) => state !== "unreadable" && state !== "added");
  }

  get waiting(): number {
    return this.photos.filter(({ state }) => state === "waiting").length;
  }

  get unreadable(): NewPhoto[] {
    return this.photos.filter(({ state }) => state === "unreadable");
  }

  get failed(): NewPhoto[] {
    return this.photos.filter(({ state }) => state === "failed");
  }

  /** Those that can be added, in the order they will be, by where they go. */
  get groups(): Group[] {
    const groups = new Map<string, Group>();
    const known = this.photos.filter(({ state }) => state !== "waiting" && state !== "unreadable");
    for (const photo of known.toSorted((a, b) => whenOf(a).localeCompare(whenOf(b)))) {
      const where = this.#now(photo.where);
      const date = photo.chosen ? null : photo.date;
      const key = [where.day, where.stop, where.town?.id, date, photo.chosen].join();
      const group = groups.get(key);
      if (group) group.photos.push(photo);
      else {
        const fits = !!date && this.#dayOf(date) === where.day;
        groups.set(key, { key, photos: [photo], where, date, chosen: photo.chosen, fits });
      }
    }
    return [...groups.values()];
  }

  /** Takes files that someone picked, and finds out where they go. Once that is done for all, it is over. */
  pick(files: Iterable<File>): Promise<void> {
    for (const file of files) {
      this.photos.push({
        ...{ id: crypto.randomUUID(), entry: "", name: file.name, file, state: "waiting", why: "", done: 0 },
        ...{ preview: "", date: null, time: "", where: { day: this.#likely(), stop: null, town: null }, chosen: false },
        ...{ once: new Once<Sent>(), moves: false },
      });
    }
    return this.#prepare();
  }

  leaveOut(photo: NewPhoto) {
    URL.revokeObjectURL(photo.preview);
    this.photos = this.photos.filter(({ id }) => id !== photo.id);
  }

  /** Sends some of them somewhere else than suggested. */
  choose(photos: NewPhoto[], where: Where) {
    for (const photo of photos) Object.assign(photo, { where, chosen: true });
  }

  /** Adds all that are ready or failed before. One that fails doesn't stop the rest. */
  async send() {
    if (this.sending) return;
    this.sending = true;
    try {
      for (const photo of this.groups.flatMap(({ photos }) => photos)) {
        if (photo.state === "ready" || photo.state === "failed") await this.#send(photo);
      }
    } finally {
      this.sending = false;
    }
    for (const photo of this.photos.filter(({ state }) => state === "added")) this.leaveOut(photo);
    await this.#open.load();
  }

  async #send(photo: NewPhoto) {
    const { day, stop, town } = this.#now(photo.where);
    const send = (sent: Sent, key: string) => {
      const form = new FormData();
      form.set("entry", JSON.stringify(sent));
      form.set("photo", photo.photo!);
      return upload<Added>(`${this.#path}/photos`, form, key, (done) => (photo.done = done));
    };
    Object.assign(photo, { state: "sending", why: "", done: 0 });
    try {
      const place = { day, stop, town: town?.id ?? null };
      if (!photo.entry) {
        const { id, as } = await photo.once.add(place, send);
        photo.entry = id;
        photo.moves = !!as;
      }
      // It was there since an earlier try, and someone chose another place for it after that.
      if (photo.moves) {
        await api("PATCH", `${this.#path}/journal/${photo.entry}`, { place: { day, stop }, town: place.town });
      }
      photo.state = "added";
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      Object.assign(photo, { state: "failed", why: error.code });
    }
  }

  async #prepare() {
    if (this.#preparing) return;
    this.#preparing = true;
    for (let photo; (photo = this.photos.find(({ state }) => state === "waiting"));) await this.#ready(photo);
    this.#preparing = false;
  }

  async #ready(photo: NewPhoto) {
    try {
      const taken = await takenOf(photo.file);
      const { photo: small, preview } = await shrink(photo.file);
      // This is all that becomes of the place.
      const town = taken.place && (await this.#townNear(taken.place));
      const day = (taken.date && this.#dayOf(taken.date)) || this.#likely();
      Object.assign(photo, {
        ...{ photo: small, preview: URL.createObjectURL(preview), date: taken.date, time: taken.time },
        ...{ where: { day, stop: null, town }, state: "ready" },
      });
    } catch (error) {
      if (!(error instanceof Unreadable) && !(error instanceof DOMException)) throw error;
      photo.state = "unreadable";
    }
  }

  /** The Town a photo was taken in, or `null` if it can't be told now. It can be picked by hand. */
  async #townNear({ lat, lon }: { lat: number; lon: number }): Promise<Town | null> {
    // To about 100 meters, which is close enough for a Town.
    const body = { lat: Number(lat.toFixed(3)), lon: Number(lon.toFixed(3)) };
    const key = `${body.lat},${body.lon}`;
    const known = this.#near.get(key);
    if (known !== undefined) return known;
    try {
      const town = await api<Town | null>("POST", `${this.#path}/towns/nearest`, body);
      this.#near.set(key, town);
      return town;
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return null;
    }
  }

  #dayOf(date: string): string | undefined {
    return this.#open.trip!.days.find((day) => day.date === date)?.id;
  }

  /** The Day for a photo that doesn't tell: today, or the first. */
  #likely(): string {
    const trip = this.#open.trip!;
    return (trip.days.find(({ number }) => number === at(trip).day) ?? trip.days[0]!).id;
  }

  /** The same place as the Trip is now: someone may have removed the Day, or the Stop. */
  #now(where: Where): Where {
    const day = this.#open.trip!.days.find(({ id }) => id === where.day);
    if (!day) return { ...where, day: this.#likely(), stop: null };
    return { ...where, stop: stopsOn(day).some(({ id }) => id === where.stop) ? where.stop : null };
  }
}

const whenOf = ({ date, time }: NewPhoto) => `${date ?? "9999"} ${time}`;
