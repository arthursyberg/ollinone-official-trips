import { readFileSync } from "node:fs";
import { expect, type APIResponse } from "@playwright/test";
import type { Person } from "./index.ts";

export interface Entry {
  id: string;
  day: string;
  stop: string | null;
  /** The username of whoever added it, or `null` if they left. */
  author: string | null;
  left: "trip" | "hub" | null;
  mine: boolean;
  town: { name: string } | null;
  text: string;
  photo: { width: number; height: number } | null;
}

/** A photo from test/photos, whose README says what is in each. */
export const photo = (name: string) => readFileSync(new URL(`../photos/${name}`, import.meta.url));

/** The form a page sends a photo in. */
export const upload = (entry: Record<string, unknown>, jpeg: Buffer = photo("plain.jpg")) => ({
  entry: { name: "entry", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(entry)) },
  photo: { name: "blob", mimeType: "image/jpeg", buffer: jpeg },
});

/** A Trip to Maine from 12 to 15 September and its Journal, over HTTP. */
export class Maine {
  /** `/trips/...`, as its page has it. */
  readonly page: string;
  readonly at: string;
  /** The ids of its Days. */
  readonly days: string[];
  readonly #owner: Person;

  private constructor(owner: Person, id: string, days: string[]) {
    [this.#owner, this.page, this.at, this.days] = [owner, `/trips/${id}`, `/api/trips/${id}`, days];
  }

  static async start(owner: Person, trip: Record<string, unknown> = {}): Promise<Maine> {
    const data = { name: "Maine", days: 4, startsOn: "2026-09-12", ...trip };
    const { id } = await (await owner.api.post("/api/trips", { data })).json();
    const { days } = await (await owner.api.get(`/api/trips/${id}`)).json();
    return new Maine(
      owner,
      id,
      days.map(({ id }: Entry) => id),
    );
  }

  async share(person: Person, role: "editor" | "viewer") {
    expect((await this.#owner.api.put(`${this.at}/people/${person.id}`, { data: { role } })).status()).toBe(204);
  }

  async unshare(person: Person) {
    expect((await this.#owner.api.delete(`${this.at}/people/${person.id}`)).status()).toBe(204);
  }

  /** Adds a Stop to a Day, or an Idea, and gives its id. */
  async stop(day: string | null, name = "Lighthouse", more: Record<string, unknown> = {}): Promise<string> {
    const response = await this.#owner.api.post(`${this.at}/stops`, { data: { day, name, ...more } });
    expect(response.status()).toBe(201);
    return (await response.json()).id;
  }

  /** Adds a note and gives its id. */
  async note(person: Person, day: string, text: string, stop: string | null = null): Promise<string> {
    const response = await person.api.post(`${this.at}/journal`, { data: { day, stop, text } });
    expect(response.status()).toBe(201);
    return (await response.json()).id;
  }

  sendPhoto = (person: Person, entry: Record<string, unknown>, jpeg?: Buffer): Promise<APIResponse> =>
    person.api.post(`${this.at}/photos`, { multipart: upload(entry, jpeg) });

  /** Adds a photo and gives its id. */
  async photo(person: Person, day: string, more: Record<string, unknown> = {}, jpeg?: Buffer): Promise<string> {
    const response = await this.sendPhoto(person, { day, ...more }, jpeg);
    expect(response.status()).toBe(201);
    return (await response.json()).id;
  }

  async journal(person: Person): Promise<Entry[]> {
    const response = await person.api.get(`${this.at}/journal`);
    expect(response.status()).toBe(200);
    return response.json();
  }

  change = async (person: Person, entry: string, data: unknown) =>
    (await person.api.patch(`${this.at}/journal/${entry}`, { data })).status();

  remove = async (person: Person, entry: string) => (await person.api.delete(`${this.at}/journal/${entry}`)).status();
}
