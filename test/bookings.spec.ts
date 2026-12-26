import type { APIResponse } from "@playwright/test";
import { expect, test, type Person } from "./harness/index.ts";

/** Ids of Towns in the list that ships with Trips. */
const towns = { Chicago: 4887398, "Portland, Maine": 4975802, Stonington: 4979975 };

interface Moment {
  id: string;
  booking: string;
  moment: "start" | "night" | "end";
  time: string | null;
  town: { id: number; name: string; zone: string } | null;
}
interface Booking {
  id: string;
  kind: string;
  name: string;
  startsOn: string;
  startTime: string | null;
  endsOn: string | null;
  endTime: string | null;
  address: string;
  town: { name: string } | null;
  endAddress: string;
  endTown: { name: string } | null;
  check: { moved: number; outside: boolean } | null;
  private: { confirmation: string; files: unknown[]; travelers: string[] } | null;
}
type Item = Moment | { id: string; name: string; time: string | null };
interface Trip {
  startsOn: string | null;
  days: { id: string; date: string | null; items: Item[] }[];
  ideas: Item[];
  bookings: Booking[];
}

const flight = {
  kind: "flight",
  name: "Chicago to Portland",
  startsOn: "2026-09-12",
  startTime: "08:05",
  town: towns.Chicago,
  endsOn: "2026-09-12",
  endTime: "11:32",
  endTown: towns["Portland, Maine"],
};
const stay = {
  kind: "stay",
  name: "Room in Bristol",
  startsOn: "2026-09-12",
  startTime: "18:00",
  endsOn: "2026-09-15",
  endTime: "10:00",
};
const dinner = { kind: "restaurant", name: "Dinner", startsOn: "2026-09-13", startTime: "19:00" };

/** A Trip from 12 September, as someone who plans it. */
class Plan {
  person: Person;
  address: string;
  /** The ids of its Days. */
  days: string[];

  constructor(person: Person, address: string, days: string[]) {
    [this.person, this.address, this.days] = [person, address, days];
  }

  static async start(person: Person, days = 4, startsOn: string | null = "2026-09-12") {
    const response = await person.api.post("/api/trips", { data: { name: "Maine", days, startsOn } });
    const address = `/api/trips/${(await response.json()).id}`;
    const trip: Trip = await (await person.api.get(address)).json();
    return new Plan(
      person,
      address,
      trip.days.map(({ id }) => id),
    );
  }

  ask = (method: string, path: string, data?: unknown): Promise<APIResponse> =>
    this.person.api.fetch(this.address + path, { method, data });

  /** Asks for something that has to work. */
  async do(method: string, path: string, data?: unknown) {
    const response = await this.ask(method, path, data);
    expect(response.ok(), `${method} ${path}: ${response.status()}`).toBe(true);
    return response.status() === 204 ? undefined : response.json();
  }

  read = (): Promise<Trip> => this.do("GET", "");
  book = async (booking: object): Promise<string> => (await this.do("POST", "/bookings", booking)).id;
  /** Adds a Stop written as `name` or `09:30 name`, and gives its id. */
  async stop(day: string | null, stop: string): Promise<string> {
    const [, time, name] = /^(?:(\d\d:\d\d) )?(.*)$/.exec(stop)!;
    return (await this.do("POST", "/stops", { day, name, time })).id;
  }
  start = (startsOn: string | null) => this.do("PUT", "/start", { startsOn });

  /** What each Day has, in order, such as `10:00 Room in Bristol, end`. */
  async reads() {
    const { days, bookings } = await this.read();
    return days.map(({ items }) =>
      items.map((item) => {
        const time = item.time ? `${item.time} ` : "";
        if ("name" in item) return time + item.name;
        return `${time}${bookings.find(({ id }) => id === item.booking)!.name}, ${item.moment}`;
      }),
    );
  }

  /** Every Booking with why it is flagged. */
  async checks() {
    return Object.fromEntries((await this.read()).bookings.map(({ name, check }) => [name, check]));
  }
}

test("a stay shows at check-in, at check-out and on the nights between", async ({ signIn }) => {
  const plan = await Plan.start(await signIn("ana"), 5);
  const id = await plan.book({ ...stay, address: "45 Main St, Stonington, ME 04681" });
  expect(await plan.reads()).toEqual([
    ["18:00 Room in Bristol, start"],
    ["Room in Bristol, night"],
    ["Room in Bristol, night"],
    ["10:00 Room in Bristol, end"],
    [],
  ]);
  const { bookings, days } = await plan.read();
  // It is one Booking, whose Town was worked out from the address, on every Day.
  expect(bookings).toMatchObject([{ id, ...stay, address: "45 Main St, Stonington, ME 04681", check: null }]);
  for (const { items } of days.slice(0, 4))
    expect(items).toMatchObject([{ booking: id, town: { name: "Stonington" } }]);
});

test("a flight shows each end in the time of its own Town", async ({ signIn }) => {
  const plan = await Plan.start(await signIn("ana"));
  await plan.book(flight);
  // West over time zones, it lands earlier by the clock than it left, and still after that.
  await plan.book({
    ...flight,
    name: "Hop",
    startsOn: "2026-09-13",
    startTime: "10:00",
    endsOn: "2026-09-13",
    endTime: "09:30",
  });
  await plan.book({ ...flight, name: "Red-eye", startsOn: "2026-09-14", startTime: "23:10", endsOn: "2026-09-15" });
  await plan.stop(plan.days[1]!, "09:45 Breakfast");
  expect(await plan.reads()).toEqual([
    ["08:05 Chicago to Portland, start", "11:32 Chicago to Portland, end"],
    ["09:45 Breakfast", "10:00 Hop, start", "09:30 Hop, end"],
    ["23:10 Red-eye, start"],
    ["11:32 Red-eye, end"],
  ]);
  const [{ items }] = (await plan.read()).days as [Trip["days"][0]];
  expect(items).toMatchObject([
    { town: { name: "Chicago", zone: "America/Chicago" } },
    { town: { name: "Portland", zone: "America/New_York" } },
  ]);
});

test("Bookings sort among the Stops by time, and Stops without one stay around them", async ({ signIn }) => {
  const plan = await Plan.start(await signIn("ana"));
  const [first, second] = plan.days as [string, string];
  await plan.stop(second, "09:30 Lighthouse");
  const glass = await plan.stop(second, "Sea glass");
  await plan.stop(second, "20:30 Stars");
  const id = await plan.book(dinner);
  const order = ["09:30 Lighthouse", "Sea glass", "19:00 Dinner, start", "20:30 Stars"];
  expect((await plan.reads())[1]).toEqual(order);

  // A Stop can go in front of a Booking and behind it.
  await plan.do("PUT", `/stops/${glass}/place`, { day: second, before: null });
  expect((await plan.reads())[1]).toEqual([order[0], order[2], order[3], "Sea glass"]);
  const { days } = await plan.read();
  const moment = days[1]!.items.find((item) => "booking" in item)!.id;
  await plan.do("PUT", `/stops/${glass}/place`, { day: second, before: moment });
  expect((await plan.reads())[1]).toEqual(order);
  const late = await plan.stop(second, "19:00 Concert");
  await plan.do("PUT", `/stops/${late}/place`, { day: second, before: moment });
  await plan.do("PATCH", `/stops/${late}`, { time: "19:30" });

  // Only a Booking whose time changes moves.
  await plan.do("PATCH", `/bookings/${id}`, { startTime: "08:00" });
  expect((await plan.reads())[1]).toEqual([
    "08:00 Dinner, start",
    "09:30 Lighthouse",
    "Sea glass",
    "19:30 Concert",
    "20:30 Stars",
  ]);
  // Without a time it stays where it is, and on another Day it comes last.
  await plan.do("PATCH", `/bookings/${id}`, { startTime: null });
  expect((await plan.reads())[1]![0]).toBe("Dinner, start");
  await plan.stop(first, "Pack");
  await plan.do("PATCH", `/bookings/${id}`, { startsOn: "2026-09-12" });
  expect((await plan.reads()).slice(0, 2)).toEqual([["Pack", "Dinner, start"], order.toSpliced(2, 1, "19:30 Concert")]);
  // It has no place among the Ideas.
  expect((await plan.ask("PUT", `/stops/${glass}/place`, { day: null, before: moment })).status()).toBe(404);
});

test("without times, someone checks out before anything else and checks in after it", async ({ signIn }) => {
  const plan = await Plan.start(await signIn("ana"), 3);
  for (const day of plan.days) await plan.stop(day, "Walk");
  await plan.book({ ...stay, name: "Inn", startTime: null, endsOn: "2026-09-13", endTime: null });
  await plan.book({
    ...stay,
    name: "Hotel",
    startsOn: "2026-09-13",
    startTime: null,
    endsOn: "2026-09-14",
    endTime: null,
  });
  expect(await plan.reads()).toEqual([
    ["Walk", "Inn, start"],
    ["Inn, end", "Walk", "Hotel, start"],
    ["Hotel, end", "Walk"],
  ]);
});

test("both ends of a Booking on one Day stay in order, whatever happens to their times", async ({ signIn }) => {
  const plan = await Plan.start(await signIn("ana"), 2);
  const [first] = plan.days as [string];
  await plan.stop(first, "12:00 Lunch");
  const id = await plan.book({ ...flight, startTime: "06:00", endTime: "07:00" });
  const reads = async () => (await plan.reads())[0];
  await plan.do("PATCH", `/bookings/${id}`, { startTime: "10:00", endTime: "14:00" });
  expect(await reads()).toEqual(["10:00 Chicago to Portland, start", "12:00 Lunch", "14:00 Chicago to Portland, end"]);
  await plan.do("PATCH", `/bookings/${id}`, { startTime: "13:00", endTime: "13:00" });
  expect(await reads()).toEqual(["12:00 Lunch", "13:00 Chicago to Portland, start", "13:00 Chicago to Portland, end"]);
  await plan.do("PATCH", `/bookings/${id}`, { startTime: null, endTime: "09:00" });
  expect(await reads()).toEqual(["Chicago to Portland, start", "09:00 Chicago to Portland, end", "12:00 Lunch"]);
  // Its start comes from another Day to the one its end is on.
  await plan.do("PATCH", `/bookings/${id}`, { endsOn: "2026-09-13", endTime: null });
  await plan.do("PATCH", `/bookings/${id}`, { startsOn: "2026-09-13" });
  expect(await plan.reads()).toEqual([["12:00 Lunch"], ["Chicago to Portland, start", "Chicago to Portland, end"]]);
  await plan.do("PATCH", `/bookings/${id}`, { endsOn: null });
  expect((await plan.reads())[1]).toEqual(["Chicago to Portland, start"]);
});

test("moving the Trip leaves Bookings on their dates and flags them until someone confirms", async ({ signIn }) => {
  const plan = await Plan.start(await signIn("ana"), 5);
  await plan.stop(plan.days[1]!, "Walk");
  const id = await plan.book(dinner);
  await plan.book({ ...stay, endsOn: "2026-09-14" });
  expect(await plan.checks()).toEqual({ Dinner: null, "Room in Bristol": null });

  await plan.start("2026-09-11");
  expect(await plan.reads()).toEqual([
    [],
    ["Walk", "18:00 Room in Bristol, start"],
    ["19:00 Dinner, start", "Room in Bristol, night"],
    ["10:00 Room in Bristol, end"],
    [],
  ]);
  const moved = { moved: -1, outside: false };
  expect(await plan.checks()).toEqual({ Dinner: moved, "Room in Bristol": moved });
  const right = (moved: unknown) => plan.ask("PUT", `/bookings/${id}/right`, { moved });
  expect((await right(-1)).status()).toBe(204);
  expect(await plan.checks()).toEqual({ Dinner: null, "Room in Bristol": moved });

  // Moved back, only the one confirmed since has something to look at.
  await plan.start("2026-09-12");
  expect(await plan.checks()).toEqual({ Dinner: { moved: 1, outside: false }, "Room in Bristol": null });
  await plan.start("2026-09-13");
  // Whoever says so was looking at the plan as it was before.
  const late = await right(1);
  expect([late.status(), await late.json()]).toEqual([409, { error: "moved_again" }]);
  expect((await right(undefined)).status()).toBe(400);
  // Without dates there is nothing to compare, but it isn't forgotten.
  await plan.start(null);
  expect(await plan.checks()).toEqual({ Dinner: null, "Room in Bristol": null });
  await plan.start("2026-09-13");
  expect((await plan.checks()).Dinner).toEqual({ moved: 2, outside: false });
  // Giving it another date is looking at it. Another name isn't.
  await plan.do("PATCH", `/bookings/${id}`, { name: { was: "Dinner", now: "Supper" } });
  expect((await plan.checks()).Supper).toEqual({ moved: 2, outside: false });
  await plan.do("PATCH", `/bookings/${id}`, { startsOn: "2026-09-15" });
  expect((await plan.checks()).Supper).toBe(null);
});

test("a Booking outside the Trip's dates is flagged until someone confirms it", async ({ signIn }) => {
  const plan = await Plan.start(await signIn("ana"), 2);
  const before = await plan.book({ ...dinner, name: "Airport hotel", startsOn: "2026-09-11" });
  await plan.book({ ...stay, endsOn: "2026-09-14" });
  await plan.book(dinner);
  const outside = { moved: 0, outside: true };
  expect(await plan.checks()).toEqual({ "Airport hotel": outside, "Room in Bristol": outside, Dinner: null });
  await plan.do("PUT", `/bookings/${before}/right`, { moved: 0 });
  expect(await plan.checks()).toEqual({ "Airport hotel": null, "Room in Bristol": outside, Dinner: null });
  // A Day for the check-out settles that one.
  await plan.do("POST", "/days", {});
  expect(await plan.checks()).toEqual({ "Airport hotel": null, "Room in Bristol": null, Dinner: null });
  expect((await plan.reads())[2]).toEqual(["10:00 Room in Bristol, end"]);
  // Moving the Trip asks again.
  await plan.start("2026-09-13");
  expect((await plan.checks())["Airport hotel"]).toEqual({ moved: 1, outside: true });
});

test("a Day added or removed in front of a Booking leaves it on its date and flags it", async ({ signIn }) => {
  const plan = await Plan.start(await signIn("ana"), 4);
  const [, second, third] = plan.days as [string, string, string];
  await plan.stop(second, "Walk");
  await plan.book({ ...dinner, name: "Lunch", startsOn: "2026-09-12" });
  await plan.book(dinner);
  await plan.do("POST", "/days", { before: second });
  expect(await plan.reads()).toEqual([["19:00 Lunch, start"], ["19:00 Dinner, start"], ["Walk"], [], []]);
  expect(await plan.checks()).toEqual({ Lunch: null, Dinner: { moved: 1, outside: false } });
  await plan.do("DELETE", `/days/${third}`);
  expect(await plan.checks()).toEqual({ Lunch: null, Dinner: { moved: 1, outside: false } });
  await plan.do("DELETE", `/days/${plan.days[3]!}`);
  await plan.do("DELETE", `/days/${second}`);
  expect(await plan.reads()).toEqual([["19:00 Lunch, start"], ["19:00 Dinner, start"]]);
});

test("on a Trip without dates, Bookings wait in their list until it has some", async ({ signIn }) => {
  const plan = await Plan.start(await signIn("ana"), 3, null);
  await plan.book(dinner);
  await plan.book(flight);
  const { bookings, days } = await plan.read();
  // In order of time.
  expect(bookings.map(({ name, check }) => [name, check])).toEqual([
    ["Chicago to Portland", null],
    ["Dinner", null],
  ]);
  expect(days.map(({ items }) => items)).toEqual([[], [], []]);
  await plan.do("DELETE", `/days/${plan.days[2]}`);

  await plan.start("2026-09-12");
  expect(await plan.reads()).toEqual([
    ["08:05 Chicago to Portland, start", "11:32 Chicago to Portland, end"],
    ["19:00 Dinner, start"],
  ]);
  // Its first date is no move.
  expect(await plan.checks()).toEqual({ Dinner: null, "Chicago to Portland": null });
  await plan.start(null);
  expect(await plan.reads()).toEqual([[], []]);
});

test("a Day with a Booking can't be removed, also between check-in and check-out", async ({ signIn }) => {
  const plan = await Plan.start(await signIn("ana"), 5);
  const id = await plan.book({ ...stay, endsOn: "2026-09-14" });
  await plan.stop(plan.days[1]!, "Walk");
  for (const day of plan.days.slice(0, 3)) {
    const response = await plan.ask("DELETE", `/days/${day}`);
    expect([response.status(), await response.json()]).toEqual([409, { error: "day_in_use" }]);
  }
  // Nothing happened to its Stops.
  expect((await plan.reads())[1]).toEqual(["Walk", "Room in Bristol, night"]);
  await plan.do("DELETE", `/days/${plan.days[3]}`);
  await plan.do("DELETE", `/bookings/${id}`);
  await plan.do("DELETE", `/days/${plan.days[1]}`);
  // A car is only on the Days it is picked up and returned.
  await plan.book({ ...stay, kind: "car", endsOn: "2026-09-14" });
  expect(await plan.reads()).toEqual(
    [["18:00 Room in Bristol, start"], [], ["10:00 Room in Bristol, end"]].slice(0, 3),
  );
});

const nonsense: object[] = [
  { name: "" },
  { name: "two\nlines" },
  { name: "x".repeat(121) },
  { kind: "bus" },
  { startsOn: null },
  { startsOn: "0026-09-12" },
  { startsOn: "2026-02-30" },
  { startTime: "25:00" },
  { endsOn: null },
  { endsOn: null, endTime: null },
  { endsOn: "2999-01-01" },
  { confirmation: "x".repeat(61) },
  { confirmation: "two\nlines" },
  { address: "x".repeat(301) },
  { town: 1 },
];

test("a Booking that makes no sense is refused", async ({ signIn }) => {
  const plan = await Plan.start(await signIn("ana"));
  for (const wrong of nonsense) {
    const response = await plan.ask("POST", "/bookings", { ...stay, ...wrong });
    expect(response.status(), JSON.stringify(wrong)).toBe(400);
  }
  const backwards: object[] = [
    { ...stay, endsOn: "2026-09-11" },
    { ...stay, endsOn: "2026-09-12", endTime: "17:59" },
    { ...flight, endsOn: "2026-09-10" },
    // In one time zone, a flight can't land before it leaves.
    { ...flight, town: towns.Stonington, endTime: "08:00" },
  ];
  for (const wrong of backwards) {
    const response = await plan.ask("POST", "/bookings", wrong);
    expect([response.status(), await response.json()], JSON.stringify(wrong)).toEqual([
      409,
      { error: "ends_before_start" },
    ]);
  }
  expect((await plan.read()).bookings).toEqual([]);
  // Over the date line it lands the day before.
  await plan.book({ ...flight, endsOn: "2026-09-11" });
});

test("a Booking is changed a part at a time, and nobody's words are overwritten", async ({ signIn }) => {
  const plan = await Plan.start(await signIn("ana"));
  const id = await plan.book({ ...flight, confirmation: " QX71LM " });
  const change = (what: object) => plan.ask("PATCH", `/bookings/${id}`, what);
  const now = async () => (await plan.read()).bookings[0]!;
  expect((await now()).private).toMatchObject({ confirmation: "QX71LM" });

  await plan.do("PATCH", `/bookings/${id}`, { confirmation: { was: "QX71LM", now: "AB12CD" } });
  for (const text of ["name", "address", "endAddress", "confirmation"]) {
    const response = await change({ [text]: { was: "something else", now: "mine" }, startTime: "09:00" });
    expect([response.status(), await response.json()], text).toEqual([409, { error: "text_changed" }]);
  }
  expect(await now()).toMatchObject({ ...flight, town: {}, endTown: {}, private: { confirmation: "AB12CD" } });
  // Where it ends is worked out from that address, unless someone picked it.
  const inStonington = { endAddress: { was: "", now: "45 Main St, Stonington, ME 04681" } };
  await plan.do("PATCH", `/bookings/${id}`, inStonington);
  expect(await now()).toMatchObject({ town: { name: "Chicago" }, endTown: { name: "Portland" } });
  const other = await plan.book({ ...flight, startsOn: "2026-09-13", endsOn: "2026-09-13", endTown: undefined });
  await plan.do("PATCH", `/bookings/${other}`, inStonington);
  expect((await plan.read()).bookings[1]).toMatchObject({ town: { name: "Chicago" }, endTown: { name: "Stonington" } });
  await plan.do("DELETE", `/bookings/${other}`);
  // A ticket has no end, and only one place.
  await plan.do("PATCH", `/bookings/${id}`, { kind: "ticket" });
  expect(await now()).toMatchObject({ kind: "ticket", endsOn: null, endTime: null, endAddress: "", endTown: null });
  expect((await plan.reads())[0]).toEqual(["08:05 Chicago to Portland, start"]);
  // A stay needs a check-out.
  expect((await change({ kind: "stay" })).status()).toBe(400);
  expect((await change({ travelers: null })).status()).toBe(400);
});

test("a Booking of another Trip is none of this one", async ({ signIn }) => {
  const ana = await signIn("ana");
  const [plan, other] = [await Plan.start(ana), await Plan.start(ana)];
  const id = await other.book(dinner);
  expect((await plan.ask("PATCH", `/bookings/${id}`, { startTime: null })).status()).toBe(404);
  expect((await plan.ask("PUT", `/bookings/${id}/right`, { moved: 0 })).status()).toBe(404);
  expect((await plan.ask("DELETE", `/bookings/${id}`)).status()).toBe(404);
  const upload = `/bookings/${id}/files?name=a.pdf`;
  expect((await plan.person.api.post(plan.address + upload, { data: Buffer.from("%PDF-1.7 ticket") })).status()).toBe(
    404,
  );
  expect((await other.reads())[1]).toEqual(["19:00 Dinner, start"]);
});

test("a Trip holds 500 Bookings at most, and moves with all of them", async ({ signIn }) => {
  test.slow();
  const plan = await Plan.start(await signIn("ana"), 5);
  for (let i = 0; i < 500; i += 50) await Promise.all(Array.from({ length: 50 }, () => plan.book(stay)));
  const response = await plan.ask("POST", "/bookings", stay);
  expect([response.status(), await response.json()]).toEqual([409, { error: "too_many_bookings" }]);
  await plan.start("2026-09-11");
  expect((await plan.reads()).map(({ length }) => length)).toEqual([0, 500, 500, 500, 500]);
});
