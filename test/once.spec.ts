import { randomUUID } from "node:crypto";
import { expect, test, type Person } from "./harness/index.ts";
import { Maine, upload } from "./harness/journal.ts";
import { towns } from "./harness/route.ts";

/** Sends something new under this key, as a page does again when the answer was lost. */
const send = (person: Person, key: string, path: string, data: unknown) =>
  person.api.post(path, { data, headers: { "idempotency-key": key } });

/** Everything that can be added to a Trip, by its address under it, with what a page sends. */
const things = (day: string): Record<string, { data?: unknown; multipart?: ReturnType<typeof upload> }> => ({
  "/days": { data: { before: null } },
  "/stops": { data: { day, name: "Lighthouse" } },
  "/bookings": { data: { kind: "ticket", name: "Sail", startsOn: "2026-09-12" } },
  "/journal": { data: { day, text: "Fog" } },
  "/photos": { multipart: upload({ day }) },
  "/postcards": { data: { town: towns.camden, message: "Sails", to: "", photos: [] } },
});

/** How many of each there are in a Trip. */
async function counts(maine: Maine, person: Person) {
  const trip = await (await person.api.get(maine.at)).json();
  const journal = await maine.journal(person);
  return {
    "/days": trip.days.length,
    "/stops": trip.days.flatMap(({ items }: { items: object[] }) => items.filter((item) => "name" in item)).length,
    "/bookings": trip.bookings.length,
    "/journal": journal.filter(({ photo }) => !photo).length,
    "/photos": journal.filter(({ photo }) => photo).length,
    "/postcards": trip.postcards.filter(({ id }: { id: string | null }) => id).length,
  };
}

test("whatever is added again because the answer was lost is there once, even if both arrive together", async ({
  signIn,
  files,
}) => {
  const nora = await signIn("nora");
  const maine = await Maine.start(nora);
  for (const [path, body] of Object.entries(things(maine.days[0]!))) {
    const headers = { "idempotency-key": randomUUID() };
    const add = () => nora.api.post(maine.at + path, { ...body, headers });
    const answers = [...(await Promise.all([add(), add(), add()])), await add()];
    expect(
      answers.map((answer) => answer.status()),
      path,
    ).toEqual([201, 201, 201, 201]);
    const made = await Promise.all(answers.map((answer) => answer.json()));
    expect(new Set(made.map(({ id }) => id)).size, path).toBe(1);
  }
  const one = { "/stops": 1, "/bookings": 1, "/journal": 1, "/photos": 1, "/postcards": 1 };
  expect(await counts(maine, nora)).toEqual({ "/days": 5, ...one });
  expect(await files.count()).toBe(2);

  const { bookings } = await (await nora.api.get(maine.at)).json();
  const headers = { "idempotency-key": randomUUID() };
  const attach = () =>
    nora.api.post(`${maine.at}/bookings/${bookings[0].id}/files?name=Pass.pdf`, {
      ...{ data: Buffer.from("%PDF-1.7 a seat"), headers },
    });
  const [first, second] = [await attach(), await attach()];
  expect([first.status(), await first.json()]).toEqual([second.status(), await second.json()]);
  expect(await files.count()).toBe(3);
});

test("a Trip made again because the answer was lost is one, also once it is deleted", async ({ signIn }) => {
  const nora = await signIn("nora");
  const key = randomUUID();
  const make = async () => (await send(nora, key, "/api/trips", { name: "Maine" })).json();
  const [one, two] = await Promise.all([make(), make()]);
  expect(one).toEqual(two);
  expect(await (await nora.api.get("/api/trips")).json()).toHaveLength(1);
  await nora.api.delete(`/api/trips/${one.id}`);
  expect(await make()).toEqual(one);
  expect(await (await nora.api.get("/api/trips")).json()).toHaveLength(0);
});

test("a key counts only for who sends it, and only at that address", async ({ signIn }) => {
  const [nora, theo] = [await signIn("nora"), await signIn("theo")];
  const [maine, japan] = [await Maine.start(nora), await Maine.start(nora)];
  await maine.share(theo, "editor");
  const key = randomUUID();
  const ids: string[] = [];
  for (const [person, trip] of [
    [nora, maine],
    [theo, maine],
    [nora, japan],
  ] as const) {
    // Nobody learns from the answer that someone else's has this key too.
    const response = await send(person, key, `${trip.at}/journal`, { day: trip.days[0], text: person.username });
    expect(response.status()).toBe(201);
    ids.push((await response.json()).id);
  }
  expect((await send(nora, key, `${maine.at}/stops`, { day: null, name: "Pie" })).status()).toBe(201);
  expect(new Set(ids).size).toBe(3);
  expect((await maine.journal(nora)).map(({ text }) => text)).toEqual(["nora", "theo"]);
  expect(await japan.journal(nora)).toHaveLength(1);
  // It opens nothing for someone who lost access, and isn't an id.
  await maine.unshare(theo);
  expect((await send(theo, key, `${maine.at}/journal`, { day: maine.days[0], text: "Fog" })).status()).toBe(404);
  expect((await send(nora, "again", "/api/trips", { name: "Bath" })).status()).toBe(400);
  expect((await send(theo, "again", `${maine.at}/stops`, { day: null, name: "Pie" })).status()).toBe(404);
});

test("what was deleted meanwhile doesn't come back, and what it was for may be gone", async ({ signIn }) => {
  const nora = await signIn("nora");
  const maine = await Maine.start(nora);
  const [day] = maine.days as [string];
  const key = randomUUID();
  const add = async () => (await send(nora, key, `${maine.at}/stops`, { day, name: "Lighthouse" })).json();
  const { id } = await add();
  expect((await nora.api.delete(`${maine.at}/days/${day}`)).status()).toBe(204);
  expect(await add()).toEqual({ id });
  expect((await nora.api.delete(`${maine.at}/stops/${id}`)).status()).toBe(204);
  expect(await add()).toEqual({ id });
  const { days, ideas } = await (await nora.api.get(maine.at)).json();
  expect([days.flatMap(({ items }: { items: object[] }) => items), ideas]).toEqual([[], []]);
});

test("what was refused can be sent again with something else", async ({ signIn }) => {
  const nora = await signIn("nora");
  const maine = await Maine.start(nora);
  const key = randomUUID();
  const add = async (day: string | null, name: string) =>
    (await send(nora, key, `${maine.at}/stops`, { day, name })).status();
  expect(await add(null, " ")).toBe(400);
  expect(await add(randomUUID(), "Pie")).toBe(404);
  expect(await add(null, "Pie")).toBe(201);
});

test("after User Deletion nothing is left of what someone sent", async ({ signIn, hub }) => {
  const nora = await signIn("nora");
  const key = randomUUID();
  const { id } = await (await send(nora, key, "/api/trips", { name: "Maine" })).json();
  expect(await hub.sendNotice({ subject: nora.id })).toBe(204);
  const again = await signIn(nora);
  const made = await send(again, key, "/api/trips", { name: "Maine" });
  expect(made.status()).toBe(201);
  expect((await made.json()).id).not.toBe(id);
});

test("a key is remembered for 30 days", async ({ signIn, clock }) => {
  const nora = await signIn("nora");
  const key = randomUUID();
  const make = async () => (await (await send(nora, key, "/api/trips", { name: "Maine" })).json()).id;
  const id = await make();
  await clock.pass(29 * 24 * 60);
  expect(await make()).toBe(id);
  await clock.pass(2 * 24 * 60);
  await expect.poll(make).not.toBe(id);
});
