import type { Page } from "@playwright/test";
import { expect, test, type Clock, type Person } from "./harness/index.ts";

// Which Day is today, by the clocks where that Day is spent. The pages say it,
// so that is where these tests look; test/open-on-today.spec.ts has the rest of them.

const losAngeles = 5368361; // 7 hours behind UTC in September.
const chicago = 4887398; // 5 behind.
const camden = 4959908; // 4 behind.
const lisbon = 2267057; // 1 ahead.
const tokyo = 1850147; // 9 ahead.
const auckland = 2193733; // 12 ahead.

/** A Trip from 12 September with these Towns on its Days. */
async function make({ api }: Person, towns: (number | null)[], trip: object = {}) {
  const made = await api.post("/api/trips", {
    data: { name: "Far away", days: towns.length, startsOn: "2026-09-12", ...trip },
  });
  const page = `/trips/${(await made.json()).id}`;
  const { days } = await (await api.get(`/api${page}`)).json();
  const stops: string[] = [];
  for (const [i, town] of towns.entries()) {
    const added = await api.post(`/api${page}/stops`, { data: { day: days[i].id, name: `Walk ${i + 1}`, town } });
    expect(added.status()).toBe(201);
    stops.push((await added.json()).id);
  }
  const book = async (kind: string, from: object, to: object, more: object = {}) => {
    const booked = await api.post(`/api${page}/bookings`, { data: { kind, name: "Booked", ...from, ...to, ...more } });
    expect(booked.status()).toBe(201);
  };
  return { page, days, stops, book };
}

const leaves = (startsOn: string, startTime: string, town: number) => ({ startsOn, startTime, town });
const lands = (endsOn: string, endTime: string, endTown: number) => ({ endsOn, endTime, endTown });

/** What the front page, which stays open, says about the only Trip as time passes. */
async function follow(page: Page, clock: Clock, times: Record<string, string | RegExp>) {
  for (const [time, says] of Object.entries(times)) {
    await clock.set(time);
    await expect(page.locator("main").getByRole("region").getByRole("listitem"), time).toHaveText(says);
  }
}
const before = /Starts 12 September/;
const after = /Far away\s*September 2026/;

test("a Trip is happening from its first Day to its last, by the clocks in its Towns", async ({
  signIn,
  open,
  clock,
}) => {
  const ana = await signIn("ana");
  await make(ana, [camden, camden]);
  // Two people in different places see the same.
  for (const timezoneId of ["Pacific/Auckland", "Pacific/Honolulu"]) {
    await clock.set("2026-09-10T00:00:00Z");
    await follow(await open(ana, "/", { timezoneId }), clock, {
      "2026-09-12T03:59:59Z": before,
      "2026-09-12T04:00:00Z": /Day 1 of 2, in Camden today$/,
      "2026-09-13T03:59:59Z": /Day 1 of 2/,
      "2026-09-13T04:00:00Z": /Day 2 of 2/,
      "2026-09-14T03:59:59Z": /Day 2 of 2/,
      "2026-09-14T04:00:00Z": after,
    });
  }
});

test("a flight brings today along, over the date line too", async ({ signIn, open, clock }) => {
  const ana = await signIn("ana");
  const page = await open(ana);
  const { page: east, book } = await make(ana, [losAngeles, tokyo, null]);
  await book("flight", leaves("2026-09-12", "10:00", losAngeles), lands("2026-09-13", "13:30", tokyo));
  await clock.set("2026-09-10T00:00:00Z");
  await page.reload();
  await follow(page, clock, {
    "2026-09-12T06:59:00Z": before,
    "2026-09-12T07:00:00Z": /Day 1 of 3, in Los Angeles today/,
    // It is 13 September in Tokyo, but they haven't left.
    "2026-09-12T16:00:00Z": /Day 1 of 3, in Los Angeles today/,
    "2026-09-13T04:29:00Z": /Day 1 of 3, in Los Angeles today/,
    // They land, while it is still 12 September where they come from.
    "2026-09-13T04:30:00Z": /Day 2 of 3, in Tokyo today/,
    "2026-09-13T14:59:00Z": /Day 2 of 3, in Tokyo today/,
    // Nobody said where Day 3 is, so they are still in Tokyo.
    "2026-09-13T15:00:00Z": /Day 3 of 3, in Tokyo today/,
    "2026-09-14T15:00:00Z": after,
  });
  await ana.api.delete(`/api${east}`);

  // Home from the other side of the line, they land the day before they left.
  const west = await make(ana, [auckland, losAngeles, losAngeles]);
  await west.book("flight", leaves("2026-09-13", "00:30", auckland), lands("2026-09-12", "17:30", losAngeles));
  await clock.set("2026-09-10T00:00:00Z");
  await page.reload();
  await follow(page, clock, {
    "2026-09-11T11:59:00Z": before,
    "2026-09-11T12:00:00Z": /Day 1 of 3/,
    // At the gate it is 13 September, and the flight is on Day 2.
    "2026-09-12T12:00:00Z": /Day 2 of 3, in Auckland today/,
    "2026-09-13T00:29:00Z": /Day 2 of 3, in Auckland today/,
    "2026-09-13T00:30:00Z": /Day 1 of 3, in Los Angeles today/,
    "2026-09-13T07:00:00Z": /Day 2 of 3, in Los Angeles today/,
    "2026-09-14T07:00:00Z": /Day 3 of 3, in Los Angeles today/,
    "2026-09-15T07:00:00Z": after,
  });
});

test("without a flight, a Day lasts until midnight in its last Town", async ({ signIn, open, clock }) => {
  const ana = await signIn("ana");
  const page = await open(ana);
  const { page: trip, days } = await make(ana, [tokyo, losAngeles, chicago, null]);
  const add = (day: number, stop: object) =>
    ana.api.post(`/api${trip}/stops`, { data: { day: days[day].id, name: "Dinner", ...stop } });
  expect((await add(2, { town: camden })).status()).toBe(201);
  const skipped = (await (await add(3, { town: tokyo })).json()).id;
  await ana.api.patch(`/api${trip}/stops/${skipped}`, { data: { skipped: true } });
  await clock.set("2026-09-10T00:00:00Z");
  await page.reload();
  await follow(page, clock, {
    "2026-09-11T15:00:00Z": /Day 1 of 4, in Tokyo today/,
    "2026-09-12T14:59:00Z": /Day 1 of 4, in Tokyo today/,
    // Day 1 is over there, though it is still 12 September in Los Angeles.
    "2026-09-12T15:00:00Z": /Day 2 of 4, in Los Angeles today/,
    "2026-09-14T06:59:00Z": /Day 2 of 4, in Los Angeles today/,
    // On Day 3 they go from Chicago to Camden.
    "2026-09-14T07:00:00Z": /Day 3 of 4, in Camden today/,
    "2026-09-15T03:59:00Z": /Day 3 of 4, in Camden today/,
    // What they skipped says nothing about where they are.
    "2026-09-15T04:00:00Z": /Day 4 of 4, in Camden today/,
    "2026-09-16T04:00:00Z": after,
  });
});

test("two Travelers who fly in from different places each have their own today", async ({ signIn, open, clock }) => {
  const [nora, theo, vera] = [await signIn("Nora"), await signIn("Theo"), await signIn("Vera")];
  const { page: trip, book } = await make(nora, [null, lisbon]);
  for (const person of [theo, vera])
    await nora.api.put(`/api${trip}/people/${person.id}`, { data: { role: "viewer" } });
  for (const person of [nora, theo])
    await nora.api.put(`/api${trip}/travelers/${person.id}`, { data: { traveling: true } });
  await book("flight", leaves("2026-09-12", "17:00", losAngeles), lands("2026-09-13", "13:00", lisbon), {
    travelers: [nora.id],
  });
  await book("flight", leaves("2026-09-13", "08:00", tokyo), lands("2026-09-13", "18:00", lisbon), {
    travelers: [theo.id],
  });
  // 01:00 on 13 September in Tokyo, and 09:00 on 12 September in Los Angeles.
  await clock.set("2026-09-12T16:00:00Z");
  const says = async (person: Person) => {
    const page = await open(person);
    return expect(page.locator("main").getByRole("region").getByRole("listitem"));
  };
  await (await says(nora)).toHaveText(/Day 1 of 2, in Los Angeles today/);
  await (await says(theo)).toHaveText(/Day 2 of 2, in Tokyo today/);
  // Whoever stays at home isn't told whose flight is whose, and gets an answer all the same.
  await (await says(vera)).toHaveText(/Day \d of 2, in /);
});

test("any time zone a browser may name is fine", async ({ signIn }) => {
  const ana = await signIn("ana");
  const { page } = await make(ana, [null]);
  const starts = async (zone?: string) => {
    const response = await ana.api.get(`/api${page}`, { headers: zone === undefined ? {} : { "time-zone": zone } });
    expect(response.status(), zone).toBe(200);
    return Date.parse((await response.json()).today[0].from);
  };
  expect(await starts("Pacific/Auckland")).toBe(Date.parse("2026-09-11T12:00:00Z"));
  // An old name that browsers still use.
  expect(await starts("Asia/Calcutta")).toBe(Date.parse("2026-09-11T18:30:00Z"));
  for (const none of [undefined, "", "Mars/Olympus", "x".repeat(4000)])
    expect(await starts(none)).toBe(Date.parse("2026-09-12T00:00:00Z"));
});
