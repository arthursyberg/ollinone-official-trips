import { randomUUID } from "node:crypto";
import { listen } from "./harness/events.ts";
import { expect, test, type Person } from "./harness/index.ts";
import { Maine } from "./harness/journal.ts";
import { AFTER, coast, postcards, sendCard, writeCard, type Postcard } from "./harness/postcards.ts";
import { towns } from "./harness/route.ts";

const names = (cards: Postcard[]) => cards.map(({ town }) => town.name);
const change = async (maine: Maine, person: Person, card: string, data: unknown) =>
  (await person.api.patch(`${maine.at}/postcards/${card}`, { data })).status();
const remove = async (maine: Maine, person: Person, card: string) =>
  (await person.api.delete(`${maine.at}/postcards/${card}`)).status();
const all = async (person: Person): Promise<{ name: string; postcards: Postcard[] }[]> => {
  const response = await person.api.get("/api/postcards");
  expect(response.status()).toBe(200);
  return response.json();
};

test("each Town has a Postcard from the first Day there, without anyone making it", async ({ signIn, clock }) => {
  const nora = await signIn("nora");
  const maine = await coast(nora);
  expect(await postcards(maine, nora)).toEqual([]);
  expect(await all(nora)).toEqual([]);
  // A minute before midnight in Portland, and midnight.
  await clock.set("2026-09-12T03:59:00Z");
  expect(await postcards(maine, nora)).toEqual([]);
  await clock.set("2026-09-12T04:00:00Z");
  expect(names(await postcards(maine, nora))).toEqual(["Portland"]);
  await clock.set("2026-09-14T12:00:00Z");
  expect(await postcards(maine, nora)).toMatchObject([
    { town: { name: "Portland" }, days: [1], date: "2026-09-12" },
    { town: { name: "Bristol" }, days: [2], date: "2026-09-13" },
    {
      ...{ id: null, town: { name: "Camden" }, days: [3, 4], date: "2026-09-14", photos: [], message: "", to: "" },
      ...{ author: null, left: null, mine: false },
    },
  ]);
  await clock.set(AFTER);
  expect(names(await postcards(maine, nora))).toEqual(["Portland", "Bristol", "Camden"]);
});

test("a Town visited twice has one Postcard, with the first date and all its Days", async ({ signIn, clock }) => {
  const nora = await signIn("nora");
  const maine = await coast(nora);
  await maine.stop(maine.days[3]!, "Lobster roll", { town: towns.portland });
  await clock.set(AFTER);
  const [portland, ...others] = await postcards(maine, nora);
  expect(portland).toMatchObject({ town: { name: "Portland" }, days: [1, 4], date: "2026-09-12" });
  expect(names(others)).toEqual(["Bristol", "Camden"]);
});

test("an untouched card takes the photos that the Journal has of its Town", async ({ signIn, clock }) => {
  const nora = await signIn("nora");
  const maine = await coast(nora);
  await clock.set(AFTER);
  const [one, two, three] = maine.days as [string, string, string];
  const pie = await maine.stop(three, "Pie", { town: towns.camden });
  await maine.stop(three, "Ferry", { town: towns.stonington });
  // By its own Town, by that of its Stop, and by the only one of its Day.
  const first = await maine.photo(nora, one, { town: towns.camden });
  const second = await maine.photo(nora, three, { stop: pie });
  const third = await maine.photo(nora, two);
  // Day 3 had two Towns, so nobody can tell.
  await maine.photo(nora, three);
  const photos = Object.fromEntries((await postcards(maine, nora)).map((card) => [card.town.name, card.photos]));
  expect(photos).toEqual({ Portland: [], Bristol: [third], Camden: [first, second], Stonington: [] });
  // The Journal says it of each, and nothing of a note.
  await maine.note(nora, two, "Fog");
  expect((await maine.journal(nora)).map(({ takenIn }) => takenIn?.name)).toEqual([
    ...["Camden", "Bristol", undefined, "Camden", undefined],
  ]);
  // No more than the name has letters.
  for (let i = 0; i < 6; i++) await maine.photo(nora, one, { town: towns.camden });
  expect((await postcards(maine, nora)).find(({ town }) => town.name === "Camden")!.photos).toHaveLength(6);
});

test("the first change makes a card its author's, and removing it brings the untouched one back", async ({
  signIn,
  clock,
}) => {
  const [nora, theo, vera] = [await signIn("nora"), await signIn("theo"), await signIn("vera")];
  const maine = await coast(nora);
  await maine.share(theo, "editor");
  await maine.share(vera, "viewer");
  await clock.set(AFTER);
  const [sails, harbor] = [await maine.photo(nora, maine.days[2]!), await maine.photo(nora, maine.days[2]!)];
  const card = await writeCard(maine, theo, {
    ...{ message: "  Eleven sails came round.\n\nTheo\n", to: "Nora\nThe kitchen fridge\nHome" },
    photos: [harbor, sails, harbor],
  });
  const camden = async (person: Person) => (await postcards(maine, person)).slice(2);
  expect(await camden(theo)).toMatchObject([
    {
      ...{ id: card, author: "theo", left: null, mine: true, days: [3, 4] },
      ...{ message: "Eleven sails came round.\n\nTheo", to: "Nora\nThe kitchen fridge\nHome" },
      photos: [harbor, sails],
    },
  ]);
  expect(await camden(vera)).toMatchObject([{ id: card, author: "theo", mine: false }]);

  // Only its author changes it, and not even the Owner.
  const words = { message: { was: "Eleven sails came round.\n\nTheo", now: "Twelve" } };
  expect(await change(maine, nora, card, words)).toBe(403);
  expect(await change(maine, nora, card, { photos: [] })).toBe(403);
  expect(await change(maine, vera, card, words)).toBe(403);
  expect(await change(maine, theo, card, { ...words, photos: [sails] })).toBe(204);
  expect(await camden(nora)).toMatchObject([{ message: "Twelve", to: /kitchen/, photos: [sails] }]);
  // An author who may only look any more doesn't either.
  await maine.share(theo, "viewer");
  expect(await change(maine, theo, card, { photos: [] })).toBe(403);
  expect(await remove(maine, theo, card)).toBe(403);
  await maine.share(theo, "editor");

  expect(await remove(maine, theo, card)).toBe(204);
  expect(await camden(theo)).toMatchObject([{ id: null, author: null, message: "", to: "", photos: [sails, harbor] }]);
  expect(await change(maine, theo, card, words)).toBe(404);
  // An Editor removes nobody else's, and the Owner anyone's.
  const [mine, theirs] = [await writeCard(maine, nora), await writeCard(maine, theo)];
  expect(await remove(maine, theo, mine)).toBe(403);
  expect(await remove(maine, nora, theirs)).toBe(204);
});

test("everyone can write their own, and two who change the untouched card at once each get one", async ({
  signIn,
  clock,
}) => {
  const [nora, theo] = [await signIn("nora"), await signIn("theo")];
  const maine = await coast(nora);
  await maine.share(theo, "editor");
  await clock.set(AFTER);
  await Promise.all([writeCard(maine, nora, { message: "Sails" }), writeCard(maine, theo, { message: "Pie" })]);
  const camden = (await postcards(maine, nora)).slice(2);
  expect(camden.map(({ message, author }) => `${message} ${author}`).sort()).toEqual(["Pie theo", "Sails nora"]);
  expect(camden.map(({ days }) => days)).toEqual([
    [3, 4],
    [3, 4],
  ]);
});

test("sending a card again because the answer was lost makes one", async ({ signIn, clock }) => {
  const [nora, theo] = [await signIn("nora"), await signIn("theo")];
  const maine = await coast(nora);
  await maine.share(theo, "editor");
  await clock.set(AFTER);
  const key = randomUUID();
  const send = async (person: Person, message: string) =>
    (await (await sendCard(maine, person, { message }, key)).json()).id;
  const id = await send(nora, "Sails");
  expect(await send(nora, "Sails")).toBe(id);
  expect((await postcards(maine, nora)).slice(2)).toMatchObject([{ id, message: "Sails" }]);
  // Nobody else's becomes theirs that way.
  expect(await send(theo, "Mine")).not.toBe(id);
  const [first] = (await postcards(maine, nora)).slice(2);
  expect(first).toMatchObject({ id, message: "Sails", author: "nora" });
});

test("nobody's words are overwritten: a save that started from older ones is refused", async ({ signIn, clock }) => {
  const nora = await signIn("nora");
  const maine = await coast(nora);
  await clock.set(AFTER);
  const card = await writeCard(maine, nora, { message: "Sails", to: "Theo" });
  const save = async (data: unknown) => {
    const response = await nora.api.patch(`${maine.at}/postcards/${card}`, { data });
    return response.status() === 204 ? 204 : (await response.json()).error;
  };
  expect(await save({ message: { was: "Sails", now: "Eleven sails" } })).toBe(204);
  expect(await save({ message: { was: "Sails", now: "Pie" } })).toBe("text_changed");
  expect(await save({ to: { was: "Theo", now: "Grandma" } })).toBe(204);
  expect(await save({ to: { was: "Theo", now: "Ben" }, message: { was: "Eleven sails", now: "Pie" } })).toBe(
    "text_changed",
  );
  expect((await postcards(maine, nora))[2]).toMatchObject({ message: "Eleven sails", to: "Grandma" });
});

test("a card refuses what doesn't fit on it, and leaves out what isn't a photo of its Trip", async ({
  signIn,
  clock,
}) => {
  const nora = await signIn("nora");
  const [maine, other] = [await coast(nora), await Maine.start(nora)];
  await clock.set(AFTER);
  for (const wrong of [
    { message: "a".repeat(401) },
    { to: "a".repeat(121) },
    { message: "\u0000" },
    { town: 1 },
    { town: null },
    { photos: "all" },
    { photos: Array.from({ length: 101 }, () => randomUUID()) },
  ])
    expect((await sendCard(maine, nora, wrong)).status(), JSON.stringify(wrong).slice(0, 40)).toBe(400);
  const photo = await maine.photo(nora, maine.days[2]!);
  const note = await maine.note(nora, maine.days[2]!, "Pie");
  const foreign = await other.photo(nora, other.days[0]!);
  const card = await writeCard(maine, nora, { photos: [note, foreign, randomUUID(), photo] });
  expect((await postcards(maine, nora))[2]).toMatchObject({ id: card, photos: [photo] });
  // Nor is it to be reached through another Trip.
  expect(await change(other, nora, card, { photos: [] })).toBe(404);
  expect(await remove(other, nora, card)).toBe(404);
});

test("a photo that is removed from the Journal is gone from the card, and the card stays", async ({
  signIn,
  clock,
}) => {
  const nora = await signIn("nora");
  const maine = await coast(nora);
  await clock.set(AFTER);
  const photos = [];
  for (let i = 0; i < 3; i++) photos.push(await maine.photo(nora, maine.days[2]!));
  const card = await writeCard(maine, nora, { photos });
  expect(await maine.remove(nora, photos[1]!)).toBe(204);
  expect((await postcards(maine, nora))[2]).toMatchObject({ id: card, photos: [photos[0], photos[2]] });
  for (const photo of [photos[0]!, photos[2]!]) expect(await maine.remove(nora, photo)).toBe(204);
  expect((await postcards(maine, nora))[2]).toMatchObject({ id: card, author: "nora", photos: [] });
});

test("if its Town leaves the Trip, a card someone worked on is kept, and is as before when it comes back", async ({
  signIn,
  clock,
}) => {
  const nora = await signIn("nora");
  const maine = await coast(nora);
  const stop = await maine.stop(maine.days[1]!, "Sea glass", { town: towns.stonington });
  await clock.set(AFTER);
  const card = await writeCard(maine, nora, { town: towns.stonington, message: "Blue and green" });
  expect(names(await postcards(maine, nora))).toEqual(["Portland", "Bristol", "Stonington", "Camden"]);
  expect((await nora.api.patch(`${maine.at}/stops/${stop}`, { data: { skipped: true } })).status()).toBe(204);
  const [portland, bristol, camden, kept] = await postcards(maine, nora);
  expect(names([portland!, bristol!, camden!])).toEqual(["Portland", "Bristol", "Camden"]);
  expect(kept).toMatchObject({ id: card, message: "Blue and green", days: [], date: null });
  expect(await change(maine, nora, card, { message: { was: "Blue and green", now: "Blue" } })).toBe(204);
  await nora.api.patch(`${maine.at}/stops/${stop}`, { data: { skipped: false } });
  expect((await postcards(maine, nora))[2]).toMatchObject({ id: card, message: "Blue", days: [2], date: "2026-09-13" });
  // An untouched one goes with its Town.
  await nora.api.patch(`${maine.at}/stops/${stop}`, { data: { skipped: true } });
  expect(await remove(maine, nora, card)).toBe(204);
  expect(names(await postcards(maine, nora))).toEqual(["Portland", "Bristol", "Camden"]);
});

test("a Trip without dates has a card for each Town at once, and from its dates on the usual ones", async ({
  signIn,
  clock,
}) => {
  const nora = await signIn("nora");
  const maine = await coast(nora, { startsOn: null });
  const start = async (startsOn: string | null) =>
    expect((await nora.api.put(`${maine.at}/start`, { data: { startsOn } })).status()).toBe(204);
  await clock.set("2026-09-13T16:00:00Z");
  const photo = await maine.photo(nora, maine.days[2]!);
  const untouched = { id: null, author: null, date: null };
  const everyTown = [
    { ...untouched, town: { name: "Portland" }, days: [1] },
    { ...untouched, town: { name: "Bristol" }, days: [2] },
    { ...untouched, town: { name: "Camden" }, days: [3, 4], photos: [photo] },
  ];
  expect(await postcards(maine, nora)).toMatchObject(everyTown);
  expect(await all(nora)).toMatchObject([{ id: maine.at.split("/").at(-1), startsOn: null, postcards: everyTown }]);

  // Day 2 is today, so nobody has come to Camden yet. What someone worked on stays all the same.
  await start("2026-09-12");
  expect(names(await postcards(maine, nora))).toEqual(["Portland", "Bristol"]);
  await start(null);
  const card = await writeCard(maine, nora, { message: "Sails" });
  await start("2026-09-12");
  expect((await postcards(maine, nora))[2]).toMatchObject({ id: card, days: [3, 4], date: "2026-09-14" });
  await start("2027-09-12");
  expect(await postcards(maine, nora)).toMatchObject([{ id: card }]);
  await start(null);
  expect(await postcards(maine, nora)).toMatchObject([{ id: null }, { id: null }, { id: card, date: null }]);
});

test("cards are credited to `removed user` and `deleted user` as the Journal is", async ({ signIn, clock, hub }) => {
  const [nora, theo] = [await signIn("nora"), await signIn("theo")];
  const maine = await coast(nora);
  await maine.share(theo, "editor");
  await clock.set(AFTER);
  const card = await writeCard(maine, theo, { message: "Pie count: four" });
  const camden = async () => (await postcards(maine, nora))[2];
  await maine.unshare(theo);
  expect(await camden()).toMatchObject({ id: card, author: null, left: "trip", mine: false });
  await maine.share(theo, "editor");
  expect(await camden()).toMatchObject({ author: "theo", left: null });
  expect(await hub.sendNotice({ subject: theo.id })).toBe(204);
  expect(await camden()).toMatchObject({ id: card, author: null, left: "hub", message: "Pie count: four" });
  expect(await change(maine, nora, card, { photos: [] })).toBe(403);
  expect(await remove(maine, nora, card)).toBe(204);
});

test("the list of all Postcards has only Trips that this User can see, the latest first", async ({ signIn, clock }) => {
  const [nora, theo] = [await signIn("nora"), await signIn("theo")];
  const maine = await coast(nora);
  const older = await coast(nora, { name: "Older", startsOn: "2025-05-01" });
  const next = await coast(nora, { name: "Next", startsOn: "2027-05-01" });
  const someDay = await coast(nora, { name: "Some day", startsOn: null });
  await Maine.start(nora, { name: "Nowhere yet", startsOn: null });
  await coast(theo, { name: "Theo’s own" });
  await clock.set(AFTER);
  const seen = async (person: Person) => (await all(person)).map(({ name }) => name);
  expect(await seen(nora)).toEqual(["Maine", "Older", "Some day"]);
  expect((await all(nora))[0]).toMatchObject({ name: "Maine", postcards: [{}, {}, { days: [3, 4] }] });
  expect(await seen(theo)).toEqual(["Theo’s own"]);
  // A card in a Trip that is still to come is there because someone made it.
  await writeCard(next, nora);
  expect(await seen(nora)).toEqual(["Next", "Maine", "Older", "Some day"]);
  await older.share(theo, "viewer");
  expect(await seen(theo)).toEqual(["Theo’s own", "Older"]);
  await older.unshare(theo);
  expect(await seen(theo)).toEqual(["Theo’s own"]);
  expect((await nora.api.delete(maine.at)).status()).toBe(204);
  expect(await seen(nora)).toEqual(["Next", "Older", "Some day"]);
  expect((await nora.api.delete(someDay.at)).status()).toBe(204);
  expect(await seen(nora)).toEqual(["Next", "Older"]);
});

test("open pages hear of a card that is written, changed and removed", async ({ signIn, clock, trips }) => {
  const [nora, theo] = [await signIn("nora"), await signIn("theo")];
  const maine = await coast(nora);
  await maine.share(theo, "editor");
  await clock.set(AFTER);
  const stream = await listen(theo, `${trips.url}${maine.at}/events`);
  await expect.poll(stream.changes).toBe(1);
  const heard = (count: number) => expect.poll(stream.changes).toBe(count);
  const card = await writeCard(maine, nora);
  await heard(2);
  await change(maine, nora, card, { message: { was: "", now: "Sails" } });
  await heard(3);
  await remove(maine, nora, card);
  await heard(4);
  stream.close();
});
