import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import type { Person } from "./index.ts";
import { Maine } from "./journal.ts";
import { towns } from "./route.ts";

export interface Postcard {
  /** None for an untouched one. */
  id: string | null;
  town: { name: string };
  /** The numbers of the Days spent there. */
  days: number[];
  /** Of the first of them. */
  date: string | null;
  author: string | null;
  left: "trip" | "hub" | null;
  mine: boolean;
  message: string;
  to: string;
  photos: string[];
}

/** The Trip's Postcards, as this person sees them. */
export async function postcards(maine: Maine, person: Person): Promise<Postcard[]> {
  const response = await person.api.get(maine.at);
  expect(response.status()).toBe(200);
  return (await response.json()).postcards;
}

/** Sends a new card, from Camden unless it says otherwise. */
export const sendCard = (maine: Maine, person: Person, card: Record<string, unknown> = {}, key = randomUUID()) =>
  person.api.post(`${maine.at}/postcards`, {
    data: { town: towns.camden, message: "", to: "", photos: [], ...card },
    headers: { "idempotency-key": key },
  });

/** Writes one and gives its id. */
export async function writeCard(maine: Maine, person: Person, card: Record<string, unknown> = {}): Promise<string> {
  const response = await sendCard(maine, person, card);
  expect(response.status()).toBe(201);
  return (await response.json()).id;
}

/** Portland on Day 1, Bristol on Day 2 and Camden on Days 3 and 4, from 12 September 2026. */
export async function coast(nora: Person, trip: Record<string, unknown> = {}): Promise<Maine> {
  const maine = await Maine.start(nora, trip);
  const [one, two, three, four] = maine.days as [string, string, string, string];
  await maine.stop(one, "Portland Head Light", { town: towns.portland });
  await maine.stop(two, "Pemaquid Point", { town: towns.bristol });
  await maine.stop(three, "Schooner sail", { town: towns.camden });
  await maine.stop(four, "Blueberry pie", { town: towns.camden });
  return maine;
}

/** After that Trip. */
export const AFTER = "2026-10-01T12:00:00Z";
