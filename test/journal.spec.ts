import { randomUUID } from "node:crypto";
import { expect, test } from "./harness/index.ts";
import { Maine, type Entry } from "./harness/journal.ts";

const texts = (entries: Entry[]) => entries.map(({ text }) => text);

test("notes are on their Day or Stop, in the order of the Days, credited to whoever added them", async ({ signIn }) => {
  const [nora, theo] = [await signIn("nora"), await signIn("theo")];
  const maine = await Maine.start(nora);
  await maine.share(theo, "editor");
  const stop = await maine.stop(maine.days[0]!);
  expect(await maine.journal(nora)).toEqual([]);
  await maine.note(nora, maine.days[2]!, "The gift shop sells a lighthouse shaped like a pepper mill.");
  await maine.note(theo, maine.days[0]!, "  First lighthouse\nbefore lunch.\n", stop);
  await maine.note(nora, maine.days[0]!, "And then lunch.");

  expect(await maine.journal(nora)).toMatchObject([
    {
      ...{ day: maine.days[0], stop, text: "First lighthouse\nbefore lunch.", photo: null, town: null },
      ...{ author: "theo", left: null, mine: false },
    },
    { day: maine.days[0], stop: null, text: "And then lunch.", author: "nora", mine: true },
    { day: maine.days[2], stop: null, author: "nora", mine: true },
  ]);
  expect((await maine.journal(theo)).map(({ mine }) => mine)).toEqual([true, false, false]);
});

test("a note needs words and a Day of its own Trip", async ({ signIn }) => {
  const nora = await signIn("nora");
  const [maine, tokyo] = [await Maine.start(nora), await Maine.start(nora)];
  const add = async (data: unknown) => (await nora.api.post(`${maine.at}/journal`, { data })).status();
  const day = maine.days[0];
  for (const wrong of [
    { day, text: " \n " },
    { day, text: "a".repeat(5001) },
    { day, text: "\u0000" },
    { text: "No day" },
    { day: null, text: "No day" },
    { day: "monday", text: "No day" },
  ]) {
    expect(await add(wrong), JSON.stringify(wrong).slice(0, 50)).toBe(400);
  }
  expect(await add({ day: tokyo.days[0], text: "Elsewhere" })).toBe(404);
  expect(await add({ day: randomUUID(), text: "Nowhere" })).toBe(404);
  expect(await maine.journal(nora)).toEqual([]);
  expect(await add({ day, text: "a".repeat(5000) })).toBe(201);
});

test("only the author changes an entry, and the author or the Owner removes it", async ({ signIn }) => {
  const [nora, theo, june] = [await signIn("nora"), await signIn("theo"), await signIn("june")];
  const maine = await Maine.start(nora);
  await maine.share(theo, "editor");
  await maine.share(june, "editor");
  const [first, second] = [
    await maine.note(theo, maine.days[0]!, "Frist"),
    await maine.note(theo, maine.days[0]!, "Second"),
  ];
  const rewrite = { text: { was: "Frist", now: "First" } };
  for (const other of [nora, june]) expect(await maine.change(other, first, rewrite), other.username).toBe(403);
  expect(await maine.remove(june, first)).toBe(403);
  expect(await maine.change(theo, first, rewrite)).toBe(204);
  expect(texts(await maine.journal(june))).toEqual(["First", "Second"]);

  expect(await maine.remove(theo, first)).toBe(204);
  expect(await maine.remove(nora, second)).toBe(204);
  expect(await maine.journal(nora)).toEqual([]);
  expect(await maine.remove(nora, second)).toBe(404);
  expect(await maine.change(theo, second, { text: { was: "Second", now: "Third" } })).toBe(404);
  const elsewhere = await Maine.start(theo);
  const theirs = await elsewhere.note(theo, elsewhere.days[0]!, "Elsewhere");
  expect(await maine.change(theo, theirs, { text: { was: "Elsewhere", now: "Here" } })).toBe(404);
  expect(await maine.remove(nora, theirs)).toBe(404);
});

test("an author who becomes a Viewer keeps the credit and can't change or remove an entry any more", async ({
  signIn,
}) => {
  const [nora, theo] = [await signIn("nora"), await signIn("theo")];
  const maine = await Maine.start(nora);
  await maine.share(theo, "editor");
  const entry = await maine.note(theo, maine.days[0]!, "Mine");
  await maine.share(theo, "viewer");
  expect(await maine.journal(theo)).toMatchObject([{ author: "theo", left: null, mine: true }]);
  expect(await maine.change(theo, entry, { text: { was: "Mine", now: "Yours" } })).toBe(403);
  expect(await maine.remove(theo, entry)).toBe(403);
  expect((await theo.api.post(`${maine.at}/journal`, { data: { day: maine.days[0], text: "More" } })).status()).toBe(
    403,
  );
  expect(texts(await maine.journal(nora))).toEqual(["Mine"]);
});

test("someone who lost access is credited as removed, and gets their name back with it", async ({ signIn }) => {
  const [nora, theo] = [await signIn("nora"), await signIn("theo")];
  const maine = await Maine.start(nora);
  await maine.share(theo, "editor");
  const entry = await maine.note(theo, maine.days[0]!, "Pepper mill");
  await maine.unshare(theo);
  expect(await maine.journal(nora)).toMatchObject([{ text: "Pepper mill", author: null, left: "trip", mine: false }]);
  const told = await (await nora.api.get(`${maine.at}/journal`)).text();
  for (const secret of [theo.username, theo.id]) expect(told).not.toContain(secret);
  expect(await maine.change(theo, entry, { text: { was: "Pepper mill", now: "Salt mill" } })).toBe(404);
  expect(await maine.remove(theo, entry)).toBe(404);

  await maine.share(theo, "editor");
  expect(await maine.journal(nora)).toMatchObject([{ author: "theo", left: null }]);
  expect(await maine.change(theo, entry, { text: { was: "Pepper mill", now: "Salt mill" } })).toBe(204);
});

test("nobody's words are overwritten by a page that is behind", async ({ signIn }) => {
  const nora = await signIn("nora");
  const maine = await Maine.start(nora);
  const entry = await maine.note(nora, maine.days[0]!, "One");
  expect(await maine.change(nora, entry, { text: { was: "One", now: "Two" } })).toBe(204);
  const late = await nora.api.patch(`${maine.at}/journal/${entry}`, { data: { text: { was: "One", now: "Three" } } });
  expect([late.status(), await late.json()]).toEqual([409, { error: "text_changed" }]);
  expect(await maine.change(nora, entry, { text: { was: "Two", now: "  " } })).toBe(400);
  expect(texts(await maine.journal(nora))).toEqual(["Two"]);
});

test("the author moves an entry to another Day, Stop and Town", async ({ signIn }) => {
  const nora = await signIn("nora");
  const maine = await Maine.start(nora);
  const [one, two] = maine.days as [string, string];
  const stop = await maine.stop(two);
  const entry = await maine.note(nora, one, "Lunch");
  const now = async () => (await maine.journal(nora))[0]!;

  expect(await maine.change(nora, entry, { place: { day: two, stop }, town: 4979975 })).toBe(204);
  expect(await now()).toMatchObject({ day: two, stop, text: "Lunch", town: { id: 4979975 } });
  expect(await maine.change(nora, entry, { place: { day: one, stop: null } })).toBe(204);
  expect(await now()).toMatchObject({ day: one, stop: null, town: { id: 4979975 } });
  expect(await maine.change(nora, entry, { town: null })).toBe(204);
  expect(await now()).toMatchObject({ day: one, town: null });
  expect(await maine.change(nora, entry, { place: { day: randomUUID(), stop: null } })).toBe(404);
  expect(await maine.change(nora, entry, { town: 1 })).toBe(400);
  expect(await now()).toMatchObject({ day: one, town: null });
});

test("the Owner moves anyone's entry, also that of who left, and changes nothing else about it", async ({
  signIn,
  hub,
}) => {
  const [nora, theo, june, mia] = [
    await signIn("nora"),
    await signIn("theo"),
    await signIn("june"),
    await signIn("mia"),
  ];
  const maine = await Maine.start(nora);
  for (const person of [theo, june, mia]) await maine.share(person, "editor");
  const [one, two] = maine.days as [string, string];
  const stop = await maine.stop(two);
  const note = await maine.note(theo, one, "Pepper mill");
  const removed = await maine.note(june, one, "Salt mill");
  const deleted = await maine.photo(mia, one, { text: "Windmill", town: 4979975 });
  await maine.unshare(june);
  await hub.sendNotice({ subject: mia.id });
  const place = { day: two, stop };

  for (const entry of [note, removed, deleted]) {
    expect(await maine.change(theo, entry, { place: { day: two, stop: null } })).toBe(entry === note ? 204 : 403);
    // Not along with a move either.
    for (const more of [{ text: { was: "Pepper mill", now: "Mill" } }, { town: null }]) {
      expect(await maine.change(nora, entry, more)).toBe(403);
      expect(await maine.change(nora, entry, { place, ...more })).toBe(403);
    }
    expect(await maine.change(nora, entry, { place })).toBe(204);
  }
  expect(await maine.journal(nora)).toMatchObject([
    { ...place, id: note, text: "Pepper mill", author: "theo", left: null },
    { ...place, id: removed, text: "Salt mill", author: null, left: "trip" },
    { ...place, id: deleted, text: "Windmill", town: { id: 4979975 }, author: null, left: "hub" },
  ]);
  // So the Day can go, though two of them aren't there to move theirs.
  expect((await nora.api.delete(`${maine.at}/days/${one}`)).status()).toBe(204);
  expect(await maine.change(nora, randomUUID(), { place })).toBe(404);
});

test("an entry goes along with its Stop, and stays on its Day when the Stop goes", async ({ signIn }) => {
  const nora = await signIn("nora");
  const maine = await Maine.start(nora);
  const [one, two] = maine.days as [string, string];
  const [lighthouse, dinner] = [await maine.stop(one), await maine.stop(one, "Dinner")];
  await maine.note(nora, one, "At the lighthouse", lighthouse);
  await maine.note(nora, one, "At dinner", dinner);
  const where = async () => (await maine.journal(nora)).map(({ text, day, stop }) => [text, day, stop]);
  const place = async (stop: string, day: string | null) =>
    expect((await nora.api.put(`${maine.at}/stops/${stop}/place`, { data: { day, before: null } })).status()).toBe(204);

  await place(lighthouse, two);
  expect(await where()).toEqual([
    ["At dinner", one, dinner],
    ["At the lighthouse", two, lighthouse],
  ]);
  await place(lighthouse, null);
  expect((await nora.api.delete(`${maine.at}/stops/${dinner}`)).status()).toBe(204);
  const left = [
    ["At dinner", one, null],
    ["At the lighthouse", two, null],
  ];
  expect(await where()).toEqual(left);
  // It isn't there any more, whatever the Stop does next.
  await place(lighthouse, one);
  expect(await where()).toEqual(left);
});

test("an entry for a Stop that has just moved or gone is where it would be if it had been a moment earlier", async ({
  signIn,
}) => {
  const nora = await signIn("nora");
  const maine = await Maine.start(nora);
  const [one, two] = maine.days as [string, string];
  const [moved, idea] = [await maine.stop(two), await maine.stop(null, "Whale watching")];
  await maine.note(nora, one, "Moved", moved);
  await maine.note(nora, one, "Idea", idea);
  await maine.note(nora, one, "Deleted", randomUUID());
  expect((await maine.journal(nora)).map(({ text, day, stop }) => [text, day, stop])).toEqual([
    ["Idea", one, null],
    ["Deleted", one, null],
    ["Moved", two, moved],
  ]);
});

test("a Day with entries can't be removed until they are moved", async ({ signIn }) => {
  const nora = await signIn("nora");
  const maine = await Maine.start(nora);
  const [one, two] = maine.days as [string, string];
  await maine.stop(one);
  const entry = await maine.note(nora, one, "First");
  const refused = await nora.api.delete(`${maine.at}/days/${one}`);
  expect([refused.status(), await refused.json()]).toEqual([409, { error: "day_in_use" }]);
  // Its Stops didn't go to Ideas either.
  const trip = await (await nora.api.get(maine.at)).json();
  expect([trip.days[0].items.length, trip.ideas.length]).toEqual([1, 0]);

  expect(await maine.change(nora, entry, { place: { day: two, stop: null } })).toBe(204);
  expect((await nora.api.delete(`${maine.at}/days/${one}`)).status()).toBe(204);
  expect(texts(await maine.journal(nora))).toEqual(["First"]);
});
