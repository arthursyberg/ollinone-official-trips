import { randomUUID } from "node:crypto";
import { expect, test, type Person } from "./harness/index.ts";

async function share(owner: Person, trip: string, user: Person, role: "editor" | "viewer") {
  expect((await owner.api.put(`${trip}/people/${user.id}`, { data: { role } })).status()).toBe(204);
}
async function remove(owner: Person, trip: string) {
  expect((await owner.api.delete(trip)).status()).toBe(204);
}
const bringBack = async (person: Person, trip: string) =>
  (await person.api.post(`${trip.replace("trips", "recently-deleted")}/restore`)).status();

const names = async (person: Person, path: string): Promise<string[]> =>
  (await (await person.api.get(path)).json()).map(({ name }: { name: string }) => name);
const listed = (person: Person) => names(person, "/api/trips");
const deleted = (person: Person) => names(person, "/api/recently-deleted");

test("a deleted Trip disappears for everyone at once, and only its Owner sees it in Recently deleted", async ({
  signIn,
  fullTrip,
  clock,
}) => {
  const [ana, ben, cleo] = [await signIn("ana"), await signIn("ben"), await signIn("cleo")];
  const [maine, tokyo] = [await fullTrip(ana), await fullTrip(ana, "Tokyo")];
  await fullTrip(ana, "Kenya");
  await share(ana, maine, ben, "editor");
  expect((await ana.api.put(`${maine}/everyone`, { data: { everyone: true } })).status()).toBe(204);
  expect(await deleted(ana)).toEqual([]);

  await remove(ana, maine);
  for (const person of [ana, ben, cleo]) {
    expect((await person.api.get(maine)).status(), person.username).toBe(404);
    expect((await person.api.post(`${maine}/days`, { data: {} })).status(), person.username).toBe(404);
  }
  expect(await listed(ana)).toEqual(["Kenya", "Tokyo"]);
  expect(await listed(ben)).toEqual([]);
  await clock.pass(60);
  await remove(ana, tokyo);
  // The last one deleted first, each with when it will be gone.
  const found = await (await ana.api.get("/api/recently-deleted")).json();
  expect(found).toMatchObject([
    { name: "Tokyo", goneAt: "2026-07-15T10:00:00Z" },
    { name: "Maine", goneAt: "2026-07-15T09:00:00Z" },
  ]);
  for (const person of [ben, cleo]) expect(await deleted(person), person.username).toEqual([]);
  // It is deleted already.
  expect((await ana.api.delete(maine)).status()).toBe(404);
});

test("bringing a Trip back restores everything about it, its sharing too", async ({ signIn, fullTrip, clock }) => {
  const people = [await signIn("ana"), await signIn("ben"), await signIn("cleo"), await signIn("dan")] as const;
  const [ana, ben, cleo] = people;
  const trip = await fullTrip(ana);
  await share(ana, trip, ben, "editor");
  await share(ana, trip, cleo, "viewer");
  expect((await ana.api.put(`${trip}/everyone`, { data: { everyone: true } })).status()).toBe(204);
  for (const { id } of [ana, cleo])
    expect((await ana.api.put(`${trip}/travelers/${id}`, { data: { traveling: true } })).status()).toBe(204);
  const all = async () => ({
    trip: await (await ana.api.get(trip)).json(),
    people: await (await ana.api.get(`${trip}/people`)).json(),
    journal: await (await ana.api.get(`${trip}/journal`)).json(),
    seen: await Promise.all(people.map(async ({ api }) => (await (await api.get(trip)).json()).role)),
  });
  const before = await all();
  expect(before.seen).toEqual(["owner", "editor", "viewer", "viewer"]);
  expect(before.trip.letters).toEqual({ photos: [expect.any(String)], chosen: true });

  await remove(ana, trip);
  await clock.pass(29 * 24 * 60);
  expect(await bringBack(ben, trip)).toBe(404);
  expect(await bringBack(ana, trip)).toBe(204);
  expect(await all()).toEqual(before);
  expect(await deleted(ana)).toEqual([]);
  expect(await bringBack(ana, trip)).toBe(404);
});

const day = 24 * 60;

test("30 days after it was deleted, a Trip and its files are gone for good", async ({
  signIn,
  fullTrip,
  clock,
  files,
}) => {
  const [ana, ben] = [await signIn("ana"), await signIn("ben")];
  const maine = await fullTrip(ana);
  await fullTrip(ana, "Tokyo");
  await share(ana, maine, ben, "editor");
  const all = await files.count();
  expect(all).toBeGreaterThan(0);
  await remove(ana, maine);
  await clock.pass(30 * day - 1);
  expect(await deleted(ana)).toEqual(["Maine"]);
  expect(await files.count()).toBe(all);

  await clock.pass(1);
  expect(await deleted(ana)).toEqual([]);
  expect(await bringBack(ana, maine)).toBe(404);
  await expect.poll(files.count).toBe(all / 2);
  // It isn't only out of sight, or it would be back now.
  await clock.pass(-day);
  expect(await deleted(ana)).toEqual([]);
  expect(await bringBack(ana, maine)).toBe(404);
  // Nothing happened to the other one.
  expect(await listed(ana)).toEqual(["Tokyo"]);
});

test("files that a crash left without their Trip are gone after the next start", async ({
  signIn,
  fullTrip,
  trips,
  clock,
  files,
}) => {
  const ana = await signIn("ana");
  await fullTrip(ana);
  const count = await files.count();
  await files.add(`/api/trips/${randomUUID()}`);
  expect(await files.count()).toBe(count + 1);
  await trips.stop();
  await trips.start();
  await expect.poll(files.count).toBe(count);
  await clock.set(clock.now);
  expect(await listed(ana)).toEqual(["Maine"]);
});
