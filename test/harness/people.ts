import { expect } from "@playwright/test";
import type { Person } from "./index.ts";

/** The address of a Trip for requests, also from the one of its page. */
const at = (trip: string) => (trip.startsWith("/api") ? trip : `/api${trip}`);

/** Shares a Trip with someone, or changes their role. */
export async function share(owner: Person, trip: string, user: Person, role: "editor" | "viewer" = "viewer") {
  expect((await owner.api.put(`${at(trip)}/people/${user.id}`, { data: { role } })).status()).toBe(204);
}

/** Makes someone a Traveler, or no longer one. */
export async function travels(owner: Person, trip: string, user: Person, traveling = true) {
  expect((await owner.api.put(`${at(trip)}/travelers/${user.id}`, { data: { traveling } })).status()).toBe(204);
}
