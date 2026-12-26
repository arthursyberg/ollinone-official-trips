import { randomUUID } from "node:crypto";
import type { APIResponse } from "@playwright/test";
import { expect, test, type Person } from "./harness/index.ts";

interface Stop {
  id: string;
  name: string;
  time: string | null;
  note: string;
  skipped: boolean;
}
/** What a Stop without an address or Town has. */
const nowhere = { address: "", town: null, townPicked: false };
interface Trip {
  days: { id: string; items: Stop[] }[];
  ideas: Stop[];
}

/** A Trip with some Days, as someone who plans it. */
class Plan {
  person: Person;
  address: string;
  /** The ids of its Days. */
  days: string[];

  constructor(person: Person, address: string, days: string[]) {
    [this.person, this.address, this.days] = [person, address, days];
  }

  static async start(person: Person, days = 2) {
    const response = await person.api.post("/api/trips", { data: { name: "Maine", days } });
    const address = `/api/trips/${(await response.json()).id}`;
    const trip: Trip = await (await person.api.get(address)).json();
    return new Plan(
      person,
      address,
      trip.days.map(({ id }) => id),
    );
  }

  async read(): Promise<Trip> {
    const response = await this.person.api.get(this.address);
    expect(response.status()).toBe(200);
    return response.json();
  }

  /** The names on one Day, or of the Ideas, in order and with their times. */
  async names(day: string | null) {
    const trip = await this.read();
    const items = day === null ? trip.ideas : trip.days.find(({ id }) => id === day)!.items;
    return items.map(({ name, time }) => (time ? `${time} ${name}` : name));
  }

  ask = (method: string, path: string, data?: unknown): Promise<APIResponse> =>
    this.person.api.fetch(this.address + path, { method, data });

  /** Adds a Stop written as `name` or `09:30 name`, and gives its id. */
  async add(day: string | null, stop: string): Promise<string> {
    const [, time, name] = /^(?:(\d\d:\d\d) )?(.*)$/.exec(stop)!;
    const response = await this.ask("POST", "/stops", { day, name, time });
    expect(response.status(), stop).toBe(201);
    return (await response.json()).id;
  }

  /** Puts a Stop on a Day or among the Ideas, in front of another or at the end. */
  async put(stop: string, day: string | null, before: string | null = null) {
    expect((await this.ask("PUT", `/stops/${stop}/place`, { day, before })).status()).toBe(204);
  }

  /** Changes a Stop. For a text, it says what the text was, as pages do. */
  async change(stop: string, { name, note, ...what }: Partial<Stop>) {
    const trip = await this.read();
    const was = [...trip.days.flatMap(({ items }) => items), ...trip.ideas].find(({ id }) => id === stop)!;
    const texts = {
      name: name === undefined ? undefined : { was: was.name, now: name },
      note: note === undefined ? undefined : { was: was.note, now: note },
    };
    expect((await this.ask("PATCH", `/stops/${stop}`, { ...what, ...texts })).status()).toBe(204);
  }
}

test("a Stop needs only a name, and goes on a Day or among the Ideas", async ({ signIn }) => {
  const plan = await Plan.start(await signIn("ana"));
  const [first, second] = plan.days as [string, string];
  expect(await plan.read()).toMatchObject({ days: [{ items: [] }, { items: [] }], ideas: [] });

  const id = await plan.add(second, "  Look for sea glass ");
  const idea = await plan.add(null, "Stargazing");
  const trip = await plan.read();
  const bare = { time: null, ...nowhere, note: "", skipped: false };
  expect(trip.days.map(({ items }) => items)).toEqual([[], [{ id, name: "Look for sea glass", ...bare }]]);
  expect(trip.ideas).toEqual([{ id: idea, name: "Stargazing", ...bare }]);

  const full = { name: "Lighthouse", time: "09:30", note: "Bring:\n- water\n- a coat" };
  expect((await plan.ask("POST", "/stops", { day: first, ...full })).status()).toBe(201);
  expect((await plan.read()).days[0]!.items).toMatchObject([full]);
});

const nonsense: Record<string, unknown>[] = [
  { name: "" },
  { name: " " },
  { name: "two\nlines" },
  { name: "x".repeat(121) },
  { time: "9.30" },
  { time: "24:00" },
  { time: "" },
  { note: "x".repeat(5001) },
  { note: "\u0000" },
];

test("a Stop that makes no sense is refused", async ({ signIn }) => {
  const plan = await Plan.start(await signIn("ana"));
  for (const wrong of [...nonsense, { day: "1" }, { name: undefined }]) {
    const response = await plan.ask("POST", "/stops", { day: plan.days[0], name: "Lighthouse", ...wrong });
    expect(response.status(), JSON.stringify(wrong)).toBe(400);
  }
  expect(await plan.names(plan.days[0]!)).toEqual([]);
});

test("giving a Stop a time moves only that Stop, to the nearest place that keeps times in order", async ({
  signIn,
}) => {
  const plan = await Plan.start(await signIn("ana"));
  const [day] = plan.days as [string];
  await plan.add(day, "Walk");
  await plan.add(day, "09:30 Lighthouse");
  await plan.add(day, "Sea glass");
  const roll = await plan.add(day, "Lobster roll");
  await plan.add(day, "18:00 Dinner");
  await plan.add(day, "Stars");

  const steps: [string | null, string[]][] = [
    // It is between 09:30 and 18:00 already, so it stays.
    ["12:00", ["Walk", "09:30 Lighthouse", "Sea glass", "12:00 Lobster roll", "18:00 Dinner", "Stars"]],
    // Just in front of 09:30, and not in front of the walk.
    ["09:00", ["Walk", "09:00 Lobster roll", "09:30 Lighthouse", "Sea glass", "18:00 Dinner", "Stars"]],
    // Just behind 18:00, and not behind the stars.
    ["21:00", ["Walk", "09:30 Lighthouse", "Sea glass", "18:00 Dinner", "21:00 Lobster roll", "Stars"]],
    // Just in front of 18:00, as there is no need to go any nearer to the other 09:30.
    ["09:30", ["Walk", "09:30 Lighthouse", "Sea glass", "09:30 Lobster roll", "18:00 Dinner", "Stars"]],
    [null, ["Walk", "09:30 Lighthouse", "Sea glass", "Lobster roll", "18:00 Dinner", "Stars"]],
  ];
  for (const [time, order] of steps) {
    await plan.change(roll, { time });
    expect(await plan.names(day), `${time}`).toEqual(order);
  }
});

test("a Stop added with a time goes where that time belongs", async ({ signIn }) => {
  const plan = await Plan.start(await signIn("ana"));
  const [day] = plan.days as [string];
  for (const stop of ["18:00 Dinner", "Stars", "09:30 Lighthouse", "12:00 Lunch", "20:00 Ice cream"])
    await plan.add(day, stop);
  expect(await plan.names(day)).toEqual([
    "09:30 Lighthouse",
    "12:00 Lunch",
    "18:00 Dinner",
    "Stars",
    "20:00 Ice cream",
  ]);
});

test("a Stop moves up and down, to another Day, to the Ideas and back", async ({ signIn }) => {
  const plan = await Plan.start(await signIn("ana"));
  const [first, second] = plan.days as [string, string];
  const [a, b, c] = [await plan.add(first, "A"), await plan.add(first, "B"), await plan.add(first, "C")];
  const other = await plan.add(second, "Other");

  await plan.put(c, first, a);
  expect(await plan.names(first)).toEqual(["C", "A", "B"]);
  await plan.put(c, first, b);
  expect(await plan.names(first)).toEqual(["A", "C", "B"]);
  await plan.put(a, first);
  expect(await plan.names(first)).toEqual(["C", "B", "A"]);

  await plan.put(b, second, other);
  expect(await plan.names(first)).toEqual(["C", "A"]);
  expect(await plan.names(second)).toEqual(["B", "Other"]);

  await plan.change(b, { note: "Nora knows where", time: "10:00" });
  await plan.put(b, null);
  expect(await plan.names(second)).toEqual(["Other"]);
  // Whatever it says comes along.
  expect((await plan.read()).ideas).toMatchObject([{ id: b, name: "B", time: "10:00", note: "Nora knows where" }]);
  await plan.put(b, first, c);
  expect(await plan.names(first)).toEqual(["10:00 B", "C", "A"]);
  expect(await plan.names(null)).toEqual([]);
});

test("a Stop with a time goes as near as its time allows, and the others stay", async ({ signIn }) => {
  const plan = await Plan.start(await signIn("ana"));
  const [first, second] = plan.days as [string, string];
  await plan.add(first, "09:00 Breakfast");
  const walk = await plan.add(first, "Walk");
  const lunch = await plan.add(first, "12:00 Lunch");
  const nap = await plan.add(first, "Nap");
  await plan.add(first, "18:00 Dinner");

  await plan.put(lunch, first, walk);
  expect(await plan.names(first)).toEqual(["09:00 Breakfast", "12:00 Lunch", "Walk", "Nap", "18:00 Dinner"]);
  await plan.put(lunch, first);
  expect(await plan.names(first)).toEqual(["09:00 Breakfast", "Walk", "Nap", "12:00 Lunch", "18:00 Dinner"]);
  // One without a time goes anywhere.
  await plan.put(nap, first);
  expect(await plan.names(first)).toEqual(["09:00 Breakfast", "Walk", "12:00 Lunch", "18:00 Dinner", "Nap"]);

  await plan.add(second, "10:00 Museum");
  const tea = await plan.add(second, "16:00 Tea");
  await plan.put(lunch, second);
  expect(await plan.names(second)).toEqual(["10:00 Museum", "12:00 Lunch", "16:00 Tea"]);
  // The Ideas are in no order of time.
  await plan.put(tea, null);
  await plan.put(lunch, null);
  expect(await plan.names(null)).toEqual(["16:00 Tea", "12:00 Lunch"]);
});

test("a Stop's name, time and note change separately, and it can be skipped", async ({ signIn }) => {
  const plan = await Plan.start(await signIn("ana"));
  const [day] = plan.days as [string];
  const id = await plan.add(day, "09:30 Lighthose");
  await plan.add(day, "10:00 Beach");
  const stop = async () => (await plan.read()).days[0]!.items.find((item) => item.id === id);

  await plan.change(id, { name: " Lighthouse " });
  expect(await stop()).toEqual({ id, name: "Lighthouse", time: "09:30", ...nowhere, note: "", skipped: false });
  await plan.change(id, { note: "Bring a coat" });
  await plan.change(id, { skipped: true });
  expect(await stop()).toEqual({
    id,
    name: "Lighthouse",
    time: "09:30",
    ...nowhere,
    note: "Bring a coat",
    skipped: true,
  });
  await plan.change(id, { note: "", time: null, skipped: false });
  expect(await stop()).toEqual({ id, name: "Lighthouse", time: null, ...nowhere, note: "", skipped: false });
  expect(await plan.names(day)).toEqual(["Lighthouse", "10:00 Beach"]);

  const texts = { name: "Lighthouse", note: "" };
  const rewritten = nonsense.map((wrong) =>
    Object.fromEntries(
      Object.entries(wrong).map(([what, now]) => [what, what === "time" ? now : { was: texts[what as "name"], now }]),
    ),
  );
  // What doesn't say what the text was might overwrite someone's words.
  const blind = [{ name: "Beach" }, { note: "Bring a hat" }, { name: { now: "Beach" } }];
  for (const wrong of [...rewritten, ...blind, { name: null }, { note: null }, { skipped: null }]) {
    expect((await plan.ask("PATCH", `/stops/${id}`, wrong)).status(), JSON.stringify(wrong)).toBe(400);
  }
  expect(await plan.names(day)).toEqual(["Lighthouse", "10:00 Beach"]);
});

test("a text that someone else rewrote meanwhile is not overwritten", async ({ signIn }) => {
  const plan = await Plan.start(await signIn("ana"));
  const id = await plan.add(null, "Lighthouse");
  const idea = async () => (await plan.read()).ideas[0];
  const rewrite = (what: Record<string, unknown>) => plan.ask("PATCH", `/stops/${id}`, what);

  expect((await rewrite({ note: { was: "", now: "Bring a coat" } })).status()).toBe(204);
  const refused = await rewrite({
    note: { was: "", now: "Closed on Mondays" },
    name: { was: "Lighthouse", now: "Beach" },
    time: "09:30",
  });
  expect(refused.status()).toBe(409);
  expect(await refused.json()).toEqual({ error: "text_changed" });
  // Nothing of it was saved.
  expect(await idea()).toMatchObject({ name: "Lighthouse", time: null, note: "Bring a coat" });

  // Someone who only changed the name is in nobody's way.
  expect((await rewrite({ name: { was: "Lighthouse", now: "Pemaquid" } })).status()).toBe(204);
  // Saving the same again is fine: the first answer may have got lost.
  expect((await rewrite({ note: { was: "", now: " Bring a coat\r\n" } })).status()).toBe(204);
  expect((await rewrite({ note: { was: "Bring a coat", now: "Closed on Mondays" } })).status()).toBe(204);
  expect(await idea()).toMatchObject({ name: "Pemaquid", note: "Closed on Mondays" });
});

test("of two texts saved at the same time, one is refused", async ({ signIn }) => {
  const plan = await Plan.start(await signIn("ana"));
  const id = await plan.add(null, "Lighthouse");
  const answers = await Promise.all(
    ["A", "B", "C", "D"].map((now) => plan.ask("PATCH", `/stops/${id}`, { note: { was: "", now } })),
  );
  expect(answers.map((answer) => answer.status()).sort()).toEqual([204, 409, 409, 409]);
});

test("only a Stop on a Day can be skipped, and one that becomes an Idea is open again", async ({ signIn }) => {
  const plan = await Plan.start(await signIn("ana"));
  const idea = await plan.add(null, "Stargazing");
  const refused = await plan.ask("PATCH", `/stops/${idea}`, { skipped: true });
  expect(refused.status()).toBe(409);
  expect(await refused.json()).toEqual({ error: "no_day" });

  const [first, second] = plan.days as [string, string];
  await plan.put(idea, first);
  await plan.change(idea, { skipped: true });
  await plan.put(idea, second);
  expect((await plan.read()).days[1]!.items).toMatchObject([{ skipped: true }]);
  await plan.put(idea, null);
  expect((await plan.read()).ideas).toMatchObject([{ skipped: false }]);
});

test("removing a Day sends its Stops to the Ideas, in order and as they were", async ({ signIn }) => {
  const plan = await Plan.start(await signIn("ana"));
  const [first, second] = plan.days as [string, string];
  await plan.add(null, "Stargazing");
  await plan.add(first, "Stays");
  await plan.add(second, "18:00 Dinner");
  await plan.add(second, "Ice cream");
  const lighthouse = await plan.add(second, "09:30 Lighthouse");
  await plan.change(lighthouse, { note: "Bring a coat", skipped: true });

  expect((await plan.ask("DELETE", `/days/${second}`)).status()).toBe(204);
  expect(await plan.names(null)).toEqual(["Stargazing", "09:30 Lighthouse", "18:00 Dinner", "Ice cream"]);
  expect((await plan.read()).ideas[1]).toMatchObject({ id: lighthouse, note: "Bring a coat", skipped: false });
  expect(await plan.names(first)).toEqual(["Stays"]);
});

test("a Stop or an Idea is deleted for good, and the others stay as they were", async ({ signIn }) => {
  const plan = await Plan.start(await signIn("ana"));
  const day = plan.days[0]!;
  await plan.add(day, "Walk");
  const lunch = await plan.add(day, "12:00 Lunch");
  const dinner = await plan.add(day, "18:00 Dinner");
  const idea = await plan.add(null, "Stargazing");
  await plan.add(null, "Sea glass");
  for (const id of [lunch, idea]) expect((await plan.ask("DELETE", `/stops/${id}`)).status()).toBe(204);
  expect(await plan.names(day)).toEqual(["Walk", "18:00 Dinner"]);
  expect(await plan.names(null)).toEqual(["Sea glass"]);

  // Nothing about it can be changed any more, nor anything put in front of it.
  const again = [
    await plan.ask("DELETE", `/stops/${lunch}`),
    await plan.ask("PATCH", `/stops/${lunch}`, { name: { was: "Lunch", now: "Brunch" } }),
    await plan.ask("PUT", `/stops/${lunch}/place`, { day, before: null }),
    await plan.ask("PUT", `/stops/${dinner}/place`, { day, before: lunch }),
  ];
  expect(again.map((answer) => answer.status())).toEqual([404, 404, 404, 404]);
  await plan.add(day, "Ice cream");
  await plan.add(day, "09:30 Lighthouse");
  expect(await plan.names(day)).toEqual(["Walk", "09:30 Lighthouse", "18:00 Dinner", "Ice cream"]);
});

test("a Stop, or a Day, of another Trip is none of this one", async ({ signIn }) => {
  const ana = await signIn("ana");
  const [plan, other] = [await Plan.start(ana), await Plan.start(ana)];
  const [day, theirDay] = [plan.days[0]!, other.days[0]!];
  const [mine, theirs] = [await plan.add(day, "Mine"), await other.add(theirDay, "Theirs")];

  for (const id of [theirs, randomUUID(), "1"]) {
    expect((await plan.ask("PATCH", `/stops/${id}`, { name: { was: "Theirs", now: "Taken" } })).status(), id).toBe(404);
    expect((await plan.ask("PUT", `/stops/${id}/place`, { day, before: null })).status(), id).toBe(404);
    expect((await plan.ask("DELETE", `/stops/${id}`)).status(), id).toBe(404);
  }
  // Nor is one on another Day in front of anything here.
  const elsewhere = await plan.add(plan.days[1]!, "Elsewhere");
  for (const place of [{ day: theirDay, before: null }, ...[theirs, elsewhere].map((before) => ({ day, before }))]) {
    expect((await plan.ask("PUT", `/stops/${mine}/place`, place)).status()).toBe(404);
  }
  expect((await plan.ask("POST", "/stops", { day: theirDay, name: "Mine" })).status()).toBe(404);
  expect((await plan.ask("PUT", `/stops/${mine}/place`, {})).status()).toBe(400);
  expect(await plan.names(day)).toEqual(["Mine"]);
  expect(await other.names(theirDay)).toEqual(["Theirs"]);
});

test("Stops moved while their Day is removed are all kept", async ({ signIn }) => {
  const plan = await Plan.start(await signIn("ana"));
  const [first, second] = plan.days as [string, string];
  const stops = [];
  for (const name of ["A", "B", "C", "D", "E", "F"]) stops.push(await plan.add(first, name));
  const moves = stops.map((stop) => plan.ask("PUT", `/stops/${stop}/place`, { day: second, before: null }));
  await Promise.all([...moves, plan.ask("DELETE", `/days/${second}`)]);
  const trip = await plan.read();
  const all = [...trip.days.flatMap(({ items }) => items), ...trip.ideas];
  expect(all.map(({ name }) => name).sort()).toEqual(["A", "B", "C", "D", "E", "F"]);
});

test("a Trip holds 2,000 Stops at most", async ({ signIn }) => {
  // Each takes a request.
  test.slow();
  const plan = await Plan.start(await signIn("ana"));
  for (let i = 0; i < 40; i++) await Promise.all(Array.from({ length: 50 }, () => plan.add(null, "Idea")));
  const refused = await plan.ask("POST", "/stops", { day: null, name: "One more" });
  expect(refused.status()).toBe(409);
  expect(await refused.json()).toEqual({ error: "too_many_stops" });
});

test("User Deletion erases a Trip with its Stops and Ideas", async ({ signIn, hub }) => {
  const ana = await signIn("ana");
  const plan = await Plan.start(ana);
  await plan.add(plan.days[0]!, "Lighthouse");
  await plan.add(null, "Stargazing");
  expect(await hub.sendNotice({ subject: ana.id })).toBe(204);
  expect((await (await signIn(ana)).api.get(plan.address)).status()).toBe(404);
});
