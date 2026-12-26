import { randomUUID } from "node:crypto";
import { expect, test, type Person } from "./harness/index.ts";
import { Maine } from "./harness/journal.ts";

/** Which photos fill the letters, for whoever asks. */
const letters = async (maine: Maine, person: Person) => (await (await person.api.get(maine.at)).json()).letters;
const choose = async (maine: Maine, person: Person, photos: unknown) =>
  (await person.api.put(`${maine.at}/letters`, { data: { photos } })).status();

test("the letters fill themselves with photos from the whole Trip, one for each", async ({ signIn }) => {
  const nora = await signIn("nora");
  const maine = await Maine.start(nora, { days: 3 });
  const [one, two, three] = maine.days as [string, string, string];
  expect(await letters(maine, nora)).toEqual({ photos: [], chosen: false });
  await maine.note(nora, one, "No photo");
  const last = await maine.photo(nora, three);
  expect(await letters(maine, nora)).toEqual({ photos: [last], chosen: false });

  const burst: string[] = [];
  for (let i = 0; i < 8; i++) burst.push(await maine.photo(nora, one));
  const middle = await maine.photo(nora, two);
  // Five letters: what each Day began with, and two more from the Day that has many.
  const { photos } = await letters(maine, nora);
  expect(photos).toHaveLength(5);
  expect(photos).toEqual([burst[0], expect.any(String), expect.any(String), middle, last]);
  expect(burst.slice(1)).toEqual(expect.arrayContaining(photos.slice(1, 3)));
  expect(new Set(photos).size).toBe(5);
  // The list of Trips shows the same.
  expect((await (await nora.api.get("/api/trips")).json())[0].letters.photos).toEqual(photos);

  // A Trip with more Days than letters takes them from all over it.
  const long = await Maine.start(nora, { name: "Oz", days: 5 });
  const daily: string[] = [];
  for (const day of long.days) daily.push(await long.photo(nora, day));
  expect((await letters(long, nora)).photos).toEqual([daily[1], daily[3]]);
});

test("an Editor chooses other photos and their order, for everyone, or leaves it to Trips again", async ({
  signIn,
}) => {
  const [nora, theo, vera] = [await signIn("nora"), await signIn("theo"), await signIn("vera")];
  const maine = await Maine.start(nora);
  await maine.share(theo, "editor");
  await maine.share(vera, "viewer");
  const [a, b, c] = [
    await maine.photo(nora, maine.days[0]!),
    await maine.photo(theo, maine.days[1]!),
    await maine.photo(nora, maine.days[2]!),
  ];
  expect(await choose(maine, theo, [c, a])).toBe(204);
  for (const person of [nora, theo, vera]) {
    expect(await letters(maine, person)).toEqual({ photos: [c, a], chosen: true });
  }
  // New photos leave the choice alone.
  await maine.photo(nora, maine.days[0]!);
  expect((await letters(maine, vera)).photos).toEqual([c, a]);
  expect(await choose(maine, nora, [b])).toBe(204);
  expect(await letters(maine, vera)).toEqual({ photos: [b], chosen: true });
  expect(await choose(maine, nora, [])).toBe(204);
  const { photos, chosen } = await letters(maine, vera);
  expect([photos.length, chosen]).toEqual([4, false]);
});

test("a chosen photo that is removed leaves no hole", async ({ signIn }) => {
  const nora = await signIn("nora");
  const maine = await Maine.start(nora);
  const [day] = maine.days as [string];
  const [a, b, c] = [await maine.photo(nora, day), await maine.photo(nora, day), await maine.photo(nora, day)];
  expect(await choose(maine, nora, [c, b, a])).toBe(204);
  expect(await maine.remove(nora, b)).toBe(204);
  expect(await letters(maine, nora)).toEqual({ photos: [c, a], chosen: true });
  // Someone may be choosing one that was removed a moment ago.
  expect(await choose(maine, nora, [b, a])).toBe(204);
  expect(await letters(maine, nora)).toEqual({ photos: [a], chosen: true });
  // Without any that was chosen, they fill themselves again.
  expect(await maine.remove(nora, a)).toBe(204);
  expect(await letters(maine, nora)).toEqual({ photos: [c], chosen: false });
  expect(await maine.remove(nora, c)).toBe(204);
  expect(await letters(maine, nora)).toEqual({ photos: [], chosen: false });
});

test("only photos of the Trip itself can be in its letters", async ({ signIn }) => {
  const nora = await signIn("nora");
  const [maine, tokyo] = [await Maine.start(nora), await Maine.start(nora)];
  const [day] = maine.days as [string];
  const mine = await maine.photo(nora, day);
  const note = await maine.note(nora, day, "Not a photo");
  const elsewhere = await tokyo.photo(nora, tokyo.days[0]!);
  expect(await choose(maine, nora, [elsewhere, note, mine, randomUUID(), mine])).toBe(204);
  expect(await letters(maine, nora)).toEqual({ photos: [mine], chosen: true });
  expect(await letters(tokyo, nora)).toEqual({ photos: [elsewhere], chosen: false });
  for (const wrong of [null, "all", ["monday"], [1], Array.from({ length: 81 }, () => randomUUID())])
    expect(await choose(maine, nora, wrong), JSON.stringify(wrong).slice(0, 40)).toBe(400);
  expect((await letters(maine, nora)).photos).toEqual([mine]);
});
