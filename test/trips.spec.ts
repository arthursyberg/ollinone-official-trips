import { randomUUID } from "node:crypto";
import { expect, test, type Person } from "./harness/index.ts";
import { backgrounds, colorSets } from "../web/src/look.ts";

interface Trip {
  id: string;
  name: string;
  look: { colors: string; background: string };
  startsOn: string | null;
  days: { id: string; number: number; date: string | null }[];
  ideas: unknown[];
  bookings: unknown[];
  travelers: unknown[] | null;
  route: unknown;
  postcards: unknown[];
}
type Listed = Omit<Trip, "days" | "ideas" | "bookings" | "travelers" | "route" | "postcards"> & { days: number };

/** Makes a Trip and gives its address. */
async function make(person: Person, trip: Record<string, unknown> = {}): Promise<string> {
  const response = await person.api.post("/api/trips", { data: { name: "Maine", ...trip } });
  expect(response.status()).toBe(201);
  return `/api/trips/${(await response.json()).id}`;
}

async function look(person: Person, trip: string): Promise<Trip> {
  const response = await person.api.get(trip);
  expect(response.status()).toBe(200);
  return response.json();
}

const list = async (person: Person): Promise<Listed[]> => (await person.api.get("/api/trips")).json();

test("a new Trip needs only a name", async ({ signIn }) => {
  const ana = await signIn("ana");
  expect(await list(ana)).toEqual([]);
  const trip = await look(ana, await make(ana, { name: "  Japan, some day " }));
  expect(trip).toMatchObject({ name: "Japan, some day", startsOn: null, days: [{ number: 1, date: null }] });
  const { ideas, bookings, travelers, route, postcards, ...listed } = trip;
  expect([ideas, bookings, travelers, postcards]).toEqual([[], [], [], []]);
  expect(route).toEqual({ towns: [], legs: [] });
  expect(await list(ana)).toEqual([{ ...listed, days: 1 }]);
});

test("a name says something, on one line that isn't too long", async ({ signIn }) => {
  const ana = await signIn("ana");
  for (const name of ["", "   ", "Maine\nand more", "Maine\u0000", "x".repeat(81)]) {
    const response = await ana.api.post("/api/trips", { data: { name } });
    expect(response.status(), JSON.stringify(name)).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid" });
  }
  expect(await list(ana)).toEqual([]);
  await make(ana, { name: "é".repeat(80) });
});

test("a Trip is renamed, and a name that someone else changed meanwhile is not overwritten", async ({ signIn }) => {
  const ana = await signIn("ana");
  const [trip, other] = [await make(ana, { name: "Main", days: 2 }), await make(ana, { name: "Main" })];
  const before = await look(ana, trip);
  const rename = async (was: string, now: string) => {
    const response = await ana.api.patch(trip, { data: { name: { was, now } } });
    return response.status() === 204 ? 204 : [response.status(), (await response.json()).error];
  };
  expect(await rename("Main", " Maine ")).toBe(204);
  // The same once more is one save whose answer got lost.
  expect(await rename("Main", "Maine")).toBe(204);
  expect(await rename("Main", "Spain")).toEqual([409, "text_changed"]);
  for (const name of ["", "   ", "Maine\nand more", "x".repeat(81)]) {
    expect(await rename("Maine", name), JSON.stringify(name)).toEqual([400, "invalid"]);
  }
  for (const data of [{}, { name: "Spain" }]) expect((await ana.api.patch(trip, { data })).status()).toBe(400);
  expect(await look(ana, trip)).toEqual({ ...before, name: "Maine" });
  expect((await list(ana)).map(({ name }) => name).sort()).toEqual(["Main", "Maine"]);
  expect((await look(ana, other)).name).toBe("Main");
});

test("of two names saved at the same time, one is refused", async ({ signIn }) => {
  const ana = await signIn("ana");
  const trip = await make(ana);
  const answers = await Promise.all(
    ["A", "B", "C", "D"].map((now) => ana.api.patch(trip, { data: { name: { was: "Maine", now } } })),
  );
  expect(answers.map((answer) => answer.status()).sort()).toEqual([204, 409, 409, 409]);
});

test("only its Owner can see a Trip, and to anyone else it doesn't exist", async ({ signIn }) => {
  const [ana, ben] = [await signIn("ana"), await signIn("ben")];
  const trip = await make(ana);
  expect(await list(ben)).toEqual([]);
  for (const path of [trip, `/api/trips/${randomUUID()}`, "/api/trips/1", "/api/trips/%00"]) {
    const response = await ben.api.get(path);
    expect(response.status(), path).toBe(404);
    expect(await response.json(), path).toEqual({ error: "not_found" });
  }
});

const dates = async (person: Person, trip: string) => (await look(person, trip)).days.map(({ date }) => date);

test("a Trip can start with several Days and a date", async ({ signIn }) => {
  const ana = await signIn("ana");
  const trip = await make(ana, { days: 4, startsOn: "2028-02-28" });
  expect((await look(ana, trip)).days.map(({ number }) => number)).toEqual([1, 2, 3, 4]);
  expect(await dates(ana, trip)).toEqual(["2028-02-28", "2028-02-29", "2028-03-01", "2028-03-02"]);
  for (const wrong of [
    { days: 0 },
    { days: 367 },
    { days: 1.5 },
    { startsOn: "2026-02-30" },
    { startsOn: "0026-02-03" },
  ]) {
    const response = await ana.api.post("/api/trips", { data: { name: "Maine", ...wrong } });
    expect(response.status(), JSON.stringify(wrong)).toBe(400);
  }
});

test("setting, moving and dropping the start date moves every Day, and each stays the same Day", async ({ signIn }) => {
  const ana = await signIn("ana");
  const trip = await make(ana, { days: 3 });
  const { days } = await look(ana, trip);
  expect(await dates(ana, trip)).toEqual([null, null, null]);

  const start = async (startsOn: unknown) => (await ana.api.put(`${trip}/start`, { data: { startsOn } })).status();
  expect(await start("2026-12-30")).toBe(204);
  expect(await dates(ana, trip)).toEqual(["2026-12-30", "2026-12-31", "2027-01-01"]);
  expect(await start("2026-09-12")).toBe(204);
  expect(await dates(ana, trip)).toEqual(["2026-09-12", "2026-09-13", "2026-09-14"]);
  expect((await look(ana, trip)).days.map(({ id }) => id)).toEqual(days.map(({ id }) => id));
  expect(await list(ana)).toMatchObject([{ startsOn: "2026-09-12", days: 3 }]);

  expect(await start("soon")).toBe(400);
  expect((await ana.api.put(`${trip}/start`, { data: {} })).status()).toBe(400);
  expect((await look(ana, trip)).startsOn).toBe("2026-09-12");
  expect(await start(null)).toBe(204);
  expect(await dates(ana, trip)).toEqual([null, null, null]);
});

test("Days can be added at either end and in the middle, and removed", async ({ signIn }) => {
  const ana = await signIn("ana");
  const trip = await make(ana, { days: 2, startsOn: "2026-09-12" });
  const add = async (before: string | null) => {
    const response = await ana.api.post(`${trip}/days`, { data: { before } });
    expect(response.status()).toBe(201);
    return (await response.json()).id as string;
  };
  const ids = async () => (await look(ana, trip)).days.map(({ id }) => id);

  const [one, two] = (await ids()) as [string, string];
  const last = await add(null);
  const first = await add(one);
  const middle = await add(two);
  expect(await ids()).toEqual([first, one, middle, two, last]);
  // Trips still starts on its start date, and the later Days moved on.
  expect((await look(ana, trip)).days).toMatchObject([
    { number: 1, date: "2026-09-12" },
    { number: 2, date: "2026-09-13" },
    { number: 3, date: "2026-09-14" },
    { number: 4, date: "2026-09-15" },
    { number: 5, date: "2026-09-16" },
  ]);

  for (const day of [middle, first]) expect((await ana.api.delete(`${trip}/days/${day}`)).status()).toBe(204);
  expect(await ids()).toEqual([one, two, last]);
  expect(await dates(ana, trip)).toEqual(["2026-09-12", "2026-09-13", "2026-09-14"]);
  // The gap that `middle` left is no reason to end up anywhere else.
  const again = await add(two);
  expect(await ids()).toEqual([one, again, two, last]);
});

test("a Trip keeps at least one Day, and has at most 366", async ({ signIn }) => {
  const ana = await signIn("ana");
  const short = await make(ana);
  const only = (await look(ana, short)).days[0]!.id;
  const response = await ana.api.delete(`${short}/days/${only}`);
  expect(response.status()).toBe(409);
  expect(await response.json()).toEqual({ error: "last_day" });
  expect((await look(ana, short)).days).toHaveLength(1);

  const long = await make(ana, { days: 366 });
  const refused = await ana.api.post(`${long}/days`, { data: { before: null } });
  expect(refused.status()).toBe(409);
  expect(await refused.json()).toEqual({ error: "too_many_days" });
});

test("a Day of another Trip is no Day of this one", async ({ signIn }) => {
  const ana = await signIn("ana");
  const [trip, other] = [await make(ana, { days: 2 }), await make(ana, { days: 2 })];
  const theirs = (await look(ana, other)).days[0]!.id;
  for (const day of [theirs, randomUUID(), "1"]) {
    expect((await ana.api.delete(`${trip}/days/${day}`)).status(), day).toBe(404);
  }
  for (const before of [theirs, randomUUID()]) {
    expect((await ana.api.post(`${trip}/days`, { data: { before } })).status(), before).toBe(404);
  }
  expect((await look(ana, other)).days).toHaveLength(2);
  expect((await look(ana, trip)).days).toHaveLength(2);
});

test("Days added and removed at the same moment are all counted", async ({ signIn }) => {
  const ana = await signIn("ana");
  const trip = await make(ana, { days: 2 });
  const [first, second] = (await look(ana, trip)).days;
  const add = (before: string | null) => ana.api.post(`${trip}/days`, { data: { before } });
  const added = await Promise.all([null, first!.id, second!.id, null, first!.id, second!.id].map(add));
  expect(added.map((response) => response.status())).toEqual(Array(6).fill(201));
  const { days } = await look(ana, trip);
  expect(days).toHaveLength(8);
  const removed = await Promise.all(days.map(({ id }) => ana.api.delete(`${trip}/days/${id}`)));
  expect(removed.map((response) => response.status()).sort()).toEqual([...Array(7).fill(204), 409]);
  expect((await look(ana, trip)).days).toHaveLength(1);
});

test("a new Trip's Look avoids those of the Owner's latest Trips", async ({ signIn }) => {
  const ana = await signIn("ana");
  for (let i = 0; i < 20; i++) await make(ana);
  const looks = (await list(ana)).map(({ look }) => look);
  for (const [i, { colors, background }] of looks.entries()) {
    const before = looks.slice(i + 1, i + 5);
    expect(before.map((look) => look.colors)).not.toContain(colors);
    expect(before.map((look) => look.background)).not.toContain(background);
  }
  // Nor do two Trips further apart look the same.
  expect(new Set(looks.map(({ colors, background }) => `${colors} ${background}`)).size).toBe(20);

  // It is by chance, so someone else's Trips look different.
  const ben = await signIn("ben");
  for (let i = 0; i < 20; i++) await make(ben);
  expect((await list(ben)).map(({ look }) => look)).not.toEqual(looks);
});

test("someone with a Trip in every Look still gets one for the next", async ({ signIn }) => {
  const ana = await signIn("ana");
  for (let i = 0; i < 85; i++) await make(ana);
  expect(await list(ana)).toHaveLength(85);
});

test("colors and background change separately, to any that Trips has", async ({ signIn }) => {
  const ana = await signIn("ana");
  const trip = await make(ana);
  const wear = async (data: unknown) => (await ana.api.patch(`${trip}/look`, { data })).status();
  expect(await wear({ colors: "plum", background: "steps" })).toBe(204);
  expect((await look(ana, trip)).look).toEqual({ colors: "plum", background: "steps" });
  expect(await wear({ colors: "mint" })).toBe(204);
  expect((await look(ana, trip)).look).toEqual({ colors: "mint", background: "steps" });
  expect(await wear({ background: "arches" })).toBe(204);
  expect((await look(ana, trip)).look).toEqual({ colors: "mint", background: "arches" });
  for (const wrong of [{ colors: "beige" }, { background: "eiffel-tower" }, { colors: "rose", background: "" }]) {
    expect(await wear(wrong), JSON.stringify(wrong)).toBe(400);
  }
  expect((await look(ana, trip)).look).toEqual({ colors: "mint", background: "arches" });

  // The names in web/src/look.ts, which the page offers.
  for (const colors of Object.keys(colorSets)) expect(await wear({ colors }), colors).toBe(204);
  for (const background of Object.keys(backgrounds)) expect(await wear({ background }), background).toBe(204);
});

test("User Deletion erases the User's Trips, and nobody else's", async ({ signIn, hub }) => {
  const [ana, ben] = [await signIn("ana"), await signIn("ben")];
  const [gone, kept] = [await make(ana, { days: 3 }), await make(ben)];
  expect(await hub.sendNotice({ subject: ana.id })).toBe(204);
  const again = await signIn(ana);
  expect(await list(again)).toEqual([]);
  expect((await again.api.get(gone)).status()).toBe(404);
  await look(ben, kept);
});
