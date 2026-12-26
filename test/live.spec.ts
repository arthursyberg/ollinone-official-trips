import type { APIRequestContext } from "@playwright/test";
import { listen as hear, type Listening } from "./harness/events.ts";
import { ACCESS_TOKEN_LASTS, expect, test as base, type Person } from "./harness/index.ts";

const RUNS_OUT = ACCESS_TOKEN_LASTS / 60_000;
/** What "without a reload" means at the most. */
const SOON = { timeout: 2_000 };

const test = base.extend<{ listen: (person: Person, trip: string) => Promise<Listening> }>({
  listen: async ({ trips }, use) => {
    const open: Listening[] = [];
    await use(async (person, trip) => {
      const listening = await hear(person, `${trips.url}${trip}/events`);
      open.push(listening);
      return listening;
    });
    for (const listening of open) listening.close();
  },
});

/** Makes a Trip and gives its address. */
async function make({ api }: Person): Promise<string> {
  const response = await api.post("/api/trips", { data: { name: "Maine", days: 2 } });
  return `/api/trips/${(await response.json()).id}`;
}
async function share(owner: Person, trip: string, user: Person, role = "viewer") {
  expect((await owner.api.put(`${trip}/people/${user.id}`, { data: { role } })).status()).toBe(204);
}
const addStop = (api: APIRequestContext, trip: string, name = "Lighthouse") =>
  api.post(`${trip}/stops`, { data: { day: null, name } });
/** Long enough for an event to arrive that shouldn't. */
const wait = () => new Promise((resolve) => setTimeout(resolve, 300));

test("everyone who has a Trip open hears that it changed, and nothing of what", async ({ signIn, listen }) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const trip = await make(nora);
  await share(nora, trip, theo);
  const streams = [await listen(nora, trip), await listen(theo, trip)];
  // What changed before the stream was open may have been missed, so it starts with one.
  for (const stream of streams) await expect.poll(stream.changes, SOON).toBe(1);

  expect((await addStop(nora.api, trip)).status()).toBe(201);
  for (const stream of streams) {
    await expect.poll(stream.changes, SOON).toBe(2);
    expect(stream.heard()).toBe("data: changed\n\n".repeat(2));
  }
});

test("nothing is told of a Trip that didn't change, or of another", async ({ signIn, listen }) => {
  const [nora, june] = [await signIn("Nora"), await signIn("June")];
  const [trip, other] = [await make(nora), await make(nora)];
  await share(nora, trip, june);
  const stream = await listen(june, trip);
  await expect.poll(stream.changes, SOON).toBe(1);
  await addStop(nora.api, other);
  await nora.api.get(trip);
  expect((await addStop(nora.api, trip, "")).status()).toBe(400);
  expect((await addStop(june.api, trip)).status()).toBe(403);
  // Finding a Town only asks, though it is a POST.
  expect((await nora.api.post(`${trip}/towns/guess`, { data: { address: "Stonington, ME" } })).status()).toBe(200);
  expect((await nora.api.post(`${trip}/towns/search`, { data: { name: "Bath" } })).status()).toBe(200);
  await wait();
  expect(stream.changes()).toBe(1);
  expect(stream.ended).toBe(false);
});

test("someone who loses access hears nothing more", async ({ signIn, listen }) => {
  const [nora, theo, june] = [await signIn("Nora"), await signIn("Theo"), await signIn("June")];
  const trip = await make(nora);
  await share(nora, trip, theo);
  await nora.api.put(`${trip}/everyone`, { data: { everyone: true } });
  const [named, everyone] = [await listen(theo, trip), await listen(june, trip)];
  for (const stream of [named, everyone]) await expect.poll(stream.changes, SOON).toBe(1);

  await nora.api.put(`${trip}/everyone`, { data: { everyone: false } });
  await expect.poll(() => everyone.ended, SOON).toBe(true);
  expect(everyone.changes()).toBe(1);
  await expect.poll(named.changes, SOON).toBe(2);

  await nora.api.delete(`${trip}/people/${theo.id}`);
  await addStop(nora.api, trip);
  await expect.poll(() => named.ended, SOON).toBe(true);
  expect(named.changes()).toBe(2);
});

for (const everywhere of [false, true]) {
  test(`signing out ${everywhere ? "everywhere" : "in one browser"} ends ${
    everywhere ? "every stream of the User" : "its streams"
  }`, async ({ signIn, listen }) => {
    const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
    const trip = await make(nora);
    await share(nora, trip, theo);
    const [here, elsewhere, theirs] = [
      await listen(nora, trip),
      await listen(await signIn(nora), trip),
      await listen(theo, trip),
    ];
    for (const stream of [here, elsewhere, theirs]) await expect.poll(stream.changes, SOON).toBe(1);
    expect((await nora.api.post("/auth/sign-out", { data: { everywhere } })).status()).toBe(200);
    await expect.poll(() => here.ended, SOON).toBe(true);
    await wait();
    expect(elsewhere.ended).toBe(everywhere);
    expect(theirs.ended).toBe(false);
    // That someone signed out is nobody else's business.
    expect(theirs.changes()).toBe(1);
  });
}

test("a stream ends when its session is due for renewal, and the Hub is asked before the next", async ({
  signIn,
  listen,
  clock,
  hub,
}) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const trip = await make(nora);
  await share(nora, trip, theo);
  const stream = await listen(theo, trip);
  await clock.pass(RUNS_OUT - 1);
  await wait();
  expect(stream.ended).toBe(false);
  await clock.pass(1);
  await expect.poll(() => stream.ended, SOON).toBe(true);

  const next = await listen(theo, trip);
  await expect.poll(next.changes, SOON).toBe(1);
  hub.restrict(theo.id);
  await clock.pass(RUNS_OUT);
  await expect.poll(() => next.ended, SOON).toBe(true);
  expect((await listen(theo, trip)).status).toBe(401);
});

test("deleting a Trip ends its streams, and once it is back they can start again", async ({ signIn, listen }) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const trip = await make(nora);
  await share(nora, trip, theo);
  const streams = [await listen(nora, trip), await listen(theo, trip)];
  for (const stream of streams) await expect.poll(stream.changes, SOON).toBe(1);
  expect((await nora.api.delete(trip)).status()).toBe(204);
  for (const stream of streams) await expect.poll(() => stream.ended, SOON).toBe(true);
  expect(streams.map((stream) => stream.changes())).toEqual([1, 1]);
  expect((await listen(theo, trip)).status).toBe(404);

  const restore = trip.replace("trips", "recently-deleted") + "/restore";
  expect((await nora.api.post(restore)).status()).toBe(204);
  const back = await listen(theo, trip);
  await expect.poll(back.changes, SOON).toBe(1);
  await addStop(nora.api, trip);
  await expect.poll(back.changes, SOON).toBe(2);
});

test("User Deletion ends the User's streams, and says so to whoever saw their Trips", async ({
  signIn,
  listen,
  hub,
}) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const trip = await make(nora);
  const shared = await make(theo);
  await share(theo, shared, nora);
  const [own, theirs] = [await listen(nora, trip), await listen(theo, shared)];
  for (const stream of [own, theirs]) await expect.poll(stream.changes, SOON).toBe(1);
  expect(await hub.sendNotice({ subject: nora.id })).toBe(204);
  await expect.poll(() => own.ended, SOON).toBe(true);
  // The list of who sees the Trip is shorter.
  await expect.poll(theirs.changes, SOON).toBe(2);
});

test("open streams don't keep Trips from stopping, and it tells of changes again once it is back", async ({
  signIn,
  listen,
  trips,
}) => {
  const nora = await signIn("Nora");
  const trip = await make(nora);
  const streams = await Promise.all(Array.from({ length: 5 }, () => listen(nora, trip)));
  for (const stream of streams) await expect.poll(stream.changes, SOON).toBe(1);
  const asked = Date.now();
  expect(await trips.stop()).toBe(0);
  // The Hub waits 10 seconds before it kills Trips.
  expect(Date.now() - asked).toBeLessThan(3_000);
  for (const stream of streams) expect(stream.ended).toBe(true);

  await trips.start();
  const stream = await listen(nora, trip);
  await expect.poll(stream.changes, SOON).toBe(1);
  await addStop(nora.api, trip);
  await expect.poll(stream.changes, SOON).toBe(2);
});

test("many pages can stay open, and Trips answers as before", async ({ signIn, listen }) => {
  const nora = await signIn("Nora");
  const trip = await make(nora);
  const streams = await Promise.all(Array.from({ length: 100 }, () => listen(nora, trip)));
  for (const stream of streams) await expect.poll(stream.changes, SOON).toBe(1);
  for (let i = 0; i < 20; i++) expect((await addStop(nora.api, trip)).status()).toBe(201);
  await wait();
  for (const stream of streams) {
    expect(stream.changes()).toBeGreaterThan(1);
    expect(stream.ended).toBe(false);
  }
});
