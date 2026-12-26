import { readFileSync } from "node:fs";
import type { APIResponse } from "@playwright/test";
import { expect, test, type Person } from "./harness/index.ts";

interface Town {
  id: number;
  name: string;
  region: string | null;
  country: string;
  zone: string;
}

async function newTrip(person: Person) {
  const { id } = await (await person.api.post("/api/trips", { data: { name: "Maine" } })).json();
  const at = `/api/trips/${id}`;
  const post = (path: string, data: unknown): Promise<APIResponse> => person.api.post(at + path, { data });
  return {
    at,
    post,
    guess: async (address: string): Promise<{ town: Town | null; others: Town[] }> =>
      (await post("/towns/guess", { address })).json(),
    search: async (name: string): Promise<Town[]> => (await post("/towns/search", { name })).json(),
    add: async (stop: object): Promise<string> => {
      const response = await post("/stops", { day: null, name: "Inn", ...stop });
      expect(response.status()).toBe(201);
      return (await response.json()).id;
    },
    ideas: async () => (await (await person.api.get(at)).json()).ideas,
  };
}
const called = ({ name, region, country }: Town) => [name, region, country].filter(Boolean).join(", ");

test("an address gives its Town, with its time zone and others it could be", async ({ signIn }) => {
  const trip = await newTrip(await signIn("ana"));
  const { town, others } = await trip.guess("45 Main St, Stonington, ME 04681");
  expect(town).toEqual({
    id: 4979975,
    name: "Stonington",
    local: null,
    county: "Hancock County",
    region: "Maine",
    country: "United States",
    lat: 44.1562,
    lon: -68.6667,
    zone: "America/New_York",
  });
  expect(others.map(called)).toContain("Stonington, Connecticut, United States");

  // Pasted from a map, on several lines or as coordinates.
  expect((await trip.guess("Inn on the Harbor\n45 Main St\nStonington, ME 04681")).town).toEqual(town);
  expect((await trip.guess("44.1562° N, 68.6667° W")).town).toEqual(town);
  expect((await trip.guess("44.1562, -68.6667")).town).toEqual(town);
  expect((await trip.guess("0.0, -30.0")).town).toBeNull();
});

test("a Town has its name in English and there", async ({ signIn }) => {
  const trip = await newTrip(await signIn("ana"));
  expect((await trip.guess("Piazzale degli Uffizi 6, 50122 Firenze FI")).town).toMatchObject({
    name: "Florence",
    local: "Firenze",
    zone: "Europe/Rome",
  });
});

test("nothing is guessed from what names no Town", async ({ signIn }) => {
  const trip = await newTrip(await signIn("ana"));
  for (const address of ["", "Meet at the big tree by the river", "Gate B22, Terminal 2", "Main Street 5"])
    expect((await trip.guess(address)).town, address).toBeNull();
});

test("a guess prefers what is near the Trip's other Towns", async ({ signIn }) => {
  const trip = await newTrip(await signIn("ana"));
  const portland = async () => called((await trip.guess("12 Congress Street, Portland")).town!);
  expect(await portland()).toBe("Portland, Oregon, United States");
  await trip.add({ address: "45 Main St, Stonington, ME 04681" });
  expect(await portland()).toBe("Portland, Maine, United States");
});

test("a guess prefers what is near a Postcard's Town too, though the Trip no longer goes there", async ({ signIn }) => {
  const trip = await newTrip(await signIn("ana"));
  const [bath] = await trip.search("Bath, Maine");
  expect((await trip.post("/postcards", { town: bath!.id, message: "Pie", to: "", photos: [] })).status()).toBe(201);
  expect(called((await trip.guess("12 Congress Street, Portland")).town!)).toBe("Portland, Maine, United States");
});

test("the list is searched by the start of a name in English or there, and by region or country", async ({
  signIn,
}) => {
  const trip = await newTrip(await signIn("ana"));
  const finds = async (name: string) => (await trip.search(name)).map(called);
  expect((await finds("lisb"))[0]).toBe("Lisbon, Lisbon District, Portugal");
  expect((await finds("Firenze"))[0]).toBe("Florence, Tuscany, Italy");
  expect((await finds("東京"))[0]).toBe("Tokyo, Tokyo, Japan");
  expect(await finds("Portland, Maine")).toEqual(["Portland, Maine, United States"]);
  expect((await finds("paris texas"))[0]).toBe("Paris, Texas, United States");
  expect(await finds("xyzzyq")).toEqual([]);
  expect(await finds(" ")).toEqual([]);
});

test("a Stop keeps its address and the Town that was picked for it", async ({ signIn }) => {
  const trip = await newTrip(await signIn("ana"));
  const [bath] = await trip.search("Bath, Maine");
  const address = "Inn on the Harbor\n45 Main St, Stonington, ME 04681";

  // Without a word about the Town, Trips works it out.
  await trip.add({ address });
  // A User who knows better decides, also that there is none.
  await trip.add({ address, town: bath!.id });
  await trip.add({ address, town: null });
  await trip.add({ town: bath!.id });
  await trip.add({ address: "by the big tree" });
  expect((await trip.ideas()).map((stop: { address: string; town: Town }) => [stop.address, stop.town?.name])).toEqual([
    [address, "Stonington"],
    [address, "Bath"],
    [address, undefined],
    ["", "Bath"],
    ["by the big tree", undefined],
  ]);
});

test("changing an address works out its Town again, unless one is picked", async ({ signIn }) => {
  const ana = await signIn("ana");
  const trip = await newTrip(ana);
  const stop = await trip.add({ address: "45 Main St, Stonington, ME 04681" });
  const change = async (data: unknown) => {
    expect((await ana.api.patch(`${trip.at}/stops/${stop}`, { data })).status()).toBe(204);
    const [{ address, town }] = await trip.ideas();
    return [address, town?.name];
  };
  const [bath] = await trip.search("Bath, Maine");
  expect(await change({ note: { was: "", now: "Ask for a room at the back" } })).toEqual([
    "45 Main St, Stonington, ME 04681",
    "Stonington",
  ]);
  expect(
    await change({ address: { was: "45 Main St, Stonington, ME 04681", now: "Place d'Armes, 78000 Versailles" } }),
  ).toEqual(["Place d'Armes, 78000 Versailles", "Versailles"]);
  expect(
    await change({ address: { was: "Place d'Armes, 78000 Versailles", now: "1 Front St" }, town: bath!.id }),
  ).toEqual(["1 Front St", "Bath"]);
  expect(await change({ town: null })).toEqual(["1 Front St", undefined]);
  expect(await change({ address: { was: "1 Front St", now: "" }, town: bath!.id })).toEqual(["", "Bath"]);
  // Someone else changed it meanwhile, so neither it nor its Town is overwritten.
  const late = { address: { was: "1 Front St", now: "Place d'Armes, 78000 Versailles" } };
  expect((await ana.api.patch(`${trip.at}/stops/${stop}`, { data: late })).status()).toBe(409);
  expect(await change({})).toEqual(["", "Bath"]);
});

test("a Town that someone picked stays when the address changes, also on a Booking", async ({ signIn }) => {
  const ana = await signIn("ana");
  const trip = await newTrip(ana);
  const [bangor] = await trip.search("Bangor, Maine");
  const [here, next] = ["45 Main St, Stonington, ME 04681", "47 Main St, Stonington, ME 04681"];
  const change = async (path: string, data: unknown) =>
    expect((await ana.api.patch(trip.at + path, { data })).status()).toBe(204);
  const booking = async () => (await (await ana.api.get(trip.at)).json()).bookings[0];

  const picked = await trip.add({ address: here, town: bangor!.id });
  const none = await trip.add({ address: here, town: null });
  const guessed = await trip.add({ address: here });
  for (const stop of [picked, none, guessed]) await change(`/stops/${stop}`, { address: { was: here, now: next } });
  expect(await trip.ideas()).toMatchObject([
    { address: next, town: { name: "Bangor" }, townPicked: true },
    { address: next, town: null, townPicked: true },
    { address: next, town: { name: "Stonington" }, townPicked: false },
  ]);

  const drive = { kind: "car", name: "Red car", startsOn: "2026-09-12", address: here, endAddress: here };
  const { id } = await (await trip.post("/bookings", { ...drive, endTown: bangor!.id })).json();
  await change(`/bookings/${id}`, {
    address: { was: here, now: "Place d'Armes, 78000 Versailles" },
    endAddress: { was: here, now: next },
  });
  expect(await booking()).toMatchObject({ town: { name: "Versailles" }, townPicked: false });
  expect(await booking()).toMatchObject({ endTown: { name: "Bangor" }, endTownPicked: true });
  // Without an end somewhere else, there is no Town that was picked for it.
  await change(`/bookings/${id}`, { kind: "ticket" });
  expect(await booking()).toMatchObject({ endTown: null, endTownPicked: false });
});

test("what makes no sense as an address or Town is refused", async ({ signIn }) => {
  const trip = await newTrip(await signIn("ana"));
  for (const wrong of [{ town: 1 }, { town: -1 }, { town: "Bath" }, { address: "x".repeat(301) }, { address: null }])
    expect((await trip.post("/stops", { day: null, name: "Inn", ...wrong })).status(), JSON.stringify(wrong)).toBe(400);
  expect((await trip.post("/towns/guess", { address: "x".repeat(301) })).status()).toBe(400);
  expect((await trip.post("/towns/search", { name: "x".repeat(301) })).status()).toBe(400);
  expect(await trip.ideas()).toEqual([]);
});

/** The addresses in a table, how many get the right Town, and what is wrong with the others. */
async function findTowns(person: Person, file: string) {
  const table = readFileSync(new URL(file, import.meta.url), "utf8")
    .trimEnd()
    .split("\n")
    .filter((line) => !line.startsWith("#"))
    .map((line) => line.split("\t") as [address: string, names: string, country: string, last?: string]);
  const trip = await newTrip(person);
  const wrong: string[] = [];
  let offered = 0;
  for (const [address, names, country] of table) {
    const isRight = (town: Town & { local?: string }) =>
      town.country === country && names.split("|").some((name) => name === town.name || name === town.local);
    const { town, others } = await trip.guess(address);
    if (town && isRight(town)) continue;
    if (others.some(isRight)) offered++;
    wrong.push(`${address}: ${town ? called(town) : "none"} instead of ${names}, ${country}`);
  }
  const right = table.length - wrong.length;
  const share = `${right} of ${table.length} (${((right / table.length) * 100).toFixed(1)} %), and ${offered} more offered`;
  return { table, right, share, wrong: wrong.join("\n") };
}

test("the Town is found in real addresses from all over the world", async ({ signIn }, info) => {
  const { table, right, share, wrong } = await findTowns(await signIn("ana"), "addresses.tsv");
  expect(table.length).toBeGreaterThanOrEqual(120);
  expect(new Set(table.map(([, , country]) => country)).size).toBeGreaterThanOrEqual(30);
  for (const [address, , , source] of table) expect(source, address).toMatch(/^https?:\/\/\S+$/);

  info.annotations.push({ type: "found right", description: share });
  console.log(`Towns found right in addresses with a source: ${share}`);
  // The share, so that new addresses can't hide that it fell. When it gets better, raise this. Never lower it.
  expect(right / table.length, wrong).toBeGreaterThanOrEqual(140 / 153);
});

test("the Town is still found in the addresses that were never checked", async ({ signIn }) => {
  const { right, share, wrong } = await findTowns(await signIn("ana"), "addresses-unverified.tsv");
  console.log(`Towns found right in unverified addresses: ${share}`);
  // Never lower this.
  expect(right, wrong).toBeGreaterThanOrEqual(246);
});
