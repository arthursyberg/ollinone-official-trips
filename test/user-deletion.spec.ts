import { expect, test, type Person } from "./harness/index.ts";
import { expectNoMetadata, Maine, photo } from "./harness/journal.ts";

async function share(owner: Person, trip: string, user: Person, role: "editor" | "viewer") {
  expect((await owner.api.put(`${trip}/people/${user.id}`, { data: { role } })).status()).toBe(204);
}
async function shareWithEveryone(owner: Person, trip: string) {
  expect((await owner.api.put(`${trip}/everyone`, { data: { everyone: true } })).status()).toBe(204);
}
async function travels(owner: Person, trip: string, user: Person) {
  expect((await owner.api.put(`${trip}/travelers/${user.id}`, { data: { traveling: true } })).status()).toBe(204);
}

/** A User's Trips with their role in each, such as `Maine: owner`. */
const listed = async (person: Person): Promise<string[]> =>
  (await (await person.api.get("/api/trips")).json()).map(
    ({ name, role }: Record<string, string>) => `${name}: ${role}`,
  );
/** Who can see the Trip and who of them is going, such as `ana: owner, going`. */
const people = async (person: Person, trip: string): Promise<string[]> =>
  (await (await person.api.get(`${trip}/people`)).json()).people.map(
    ({ username, role, traveling }: Record<string, unknown>) => `${username}: ${role}${traveling ? ", going" : ""}`,
  );

test("User Deletion erases a User's private and recently deleted Trips with their files, and keeps the shared ones", async ({
  signIn,
  fullTrip,
  hub,
  files,
}) => {
  const [ana, ben] = [await signIn("ana"), await signIn("ben")];
  await fullTrip(ana, "Surprise");
  const [once, shared, deleted] = [
    await fullTrip(ana, "No longer shared"),
    await fullTrip(ana, "Maine"),
    await fullTrip(ana, "Deleted"),
  ];
  await fullTrip(ben, "Tokyo");
  for (const trip of [once, shared, deleted]) await share(ana, trip, ben, "editor");
  await shareWithEveryone(ana, deleted);
  const all = await files.count();
  expect((await ana.api.delete(`${once}/people/${ben.id}`)).status()).toBe(204);
  expect((await ana.api.delete(deleted)).status()).toBe(204);

  expect(await hub.sendNotice({ subject: ana.id })).toBe(204);
  // At once, as the Hub now tells the Admin that they are erased.
  expect(await files.count()).toBe((all / 5) * 2);
  expect(await listed(ben)).toEqual(["Tokyo: owner", "Maine: owner"]);
  expect((await (await ben.api.get(shared)).json()).days[1].items).toMatchObject([
    { name: "Lighthouse" },
    { moment: "night" },
  ]);
  // What isn't theirs any more stays gone, also from Recently deleted.
  expect(await (await ben.api.get("/api/recently-deleted")).json()).toEqual([]);

  // The same User again would find nothing of what they had.
  const again = await signIn(ana);
  expect(await listed(again)).toEqual([]);
  expect(await (await again.api.get("/api/recently-deleted")).json()).toEqual([]);
});

test("a shared Trip passes to whoever has been its Editor the longest", async ({ signIn, fullTrip, clock, hub }) => {
  const [ana, ben, cleo, dan] = [await signIn("ana"), await signIn("ben"), await signIn("cleo"), await signIn("dan")];
  const trip = await fullTrip(ana);
  await share(ana, trip, ben, "viewer");
  await clock.pass(1);
  await share(ana, trip, dan, "editor");
  await clock.pass(1);
  await share(ana, trip, cleo, "editor");
  await clock.pass(1);
  // Has been able to see it the longest, but only now became an Editor.
  await share(ana, trip, ben, "editor");
  await shareWithEveryone(ana, trip);
  for (const person of [ana, dan]) await travels(ana, trip, person);

  expect(await hub.sendNotice({ subject: ana.id })).toBe(204);
  // Nothing else about who sees it and who is going changes.
  expect(await people(dan, trip)).toEqual(["dan: owner, going", "ben: editor", "cleo: editor"]);
  expect((await (await dan.api.get(`${trip}/people`)).json()).sharing.everyone).toBe(true);
  // It is dan's like any other.
  expect((await dan.api.delete(`${trip}/people/${cleo.id}`)).status()).toBe(204);
  await share(dan, trip, cleo, "viewer");

  // And passes on again, whatever ben's role was before.
  expect(await hub.sendNotice({ subject: dan.id })).toBe(204);
  expect(await people(ben, trip)).toEqual(["ben: owner", "cleo: viewer"]);
});

test("without an Editor, a shared Trip passes to its longest-standing Viewer", async ({
  signIn,
  fullTrip,
  clock,
  hub,
}) => {
  const [ana, ben, cleo, dan] = [await signIn("ana"), await signIn("ben"), await signIn("cleo"), await signIn("dan")];
  const trip = await fullTrip(ana);
  await shareWithEveryone(ana, trip);
  await share(ana, trip, dan, "viewer");
  await clock.pass(1);
  await share(ana, trip, cleo, "viewer");
  expect(await hub.sendNotice({ subject: ana.id })).toBe(204);
  // Someone the Owner named comes before those who see it because everyone does.
  expect(await listed(ben)).toEqual(["Maine: viewer"]);
  expect(await people(dan, trip)).toEqual(["dan: owner", "cleo: viewer", "ben: viewer"]);
});

test("a Trip shared only with everyone passes to who first opened Trips, and without anyone is erased", async ({
  signIn,
  fullTrip,
  clock,
  hub,
  files,
}) => {
  const cleo = await signIn("cleo");
  await clock.pass(1);
  const ana = await signIn("ana");
  await clock.pass(1);
  const ben = await signIn("ben");
  const trip = await fullTrip(ana);
  const count = await files.count();
  expect(count).toBeGreaterThan(0);
  await shareWithEveryone(ana, trip);
  expect(await hub.sendNotice({ subject: ana.id })).toBe(204);
  expect(await people(cleo, trip)).toEqual(["cleo: owner", "ben: viewer"]);
  expect(await hub.sendNotice({ subject: cleo.id })).toBe(204);
  expect(await listed(ben)).toEqual(["Maine: owner"]);
  expect(await files.count()).toBe(count);
  expect(await hub.sendNotice({ subject: ben.id })).toBe(204);
  expect(await files.count()).toBe(0);
});

test("nothing Trips tells anyone names a deleted User any more", async ({ signIn, fullTrip, hub }) => {
  const [ana, ben] = [await signIn("ana-of-the-hub"), await signIn("ben")];
  const [anas, bens] = [await fullTrip(ana, "Maine"), await fullTrip(ben, "Tokyo")];
  await share(ana, anas, ben, "editor");
  await share(ben, bens, ana, "editor");
  await travels(ben, bens, ana);
  const [{ id: booking }] = (await (await ben.api.get(bens)).json()).bookings;
  const isFor = await ben.api.patch(`${bens}/bookings/${booking}`, { data: { travelers: [ana.id, ben.id] } });
  expect(isFor.status()).toBe(204);
  const told = async () => {
    const paths = [
      "/api/me",
      "/api/trips",
      "/api/postcards",
      "/api/recently-deleted",
      ...[anas, bens].flatMap((at) => [at, `${at}/people`, `${at}/journal`]),
    ];
    return (await Promise.all(paths.map(async (path) => (await ben.api.get(path)).text()))).join("\n");
  };
  expect(await told()).toContain(ana.username);
  expect(await hub.sendNotice({ subject: ana.id })).toBe(204);
  expect(await told()).not.toContain(ana.username);
  expect(await told()).not.toContain(ana.id);
  expect(await people(ben, bens)).toEqual(["ben: owner, going"]);
});

test("what a deleted User added to others' Journals stays, credited to a deleted user", async ({
  signIn,
  hub,
  files,
}) => {
  const [ana, ben, cleo] = [await signIn("ana-of-the-hub"), await signIn("ben"), await signIn("cleo")];
  const maine = await Maine.start(ben);
  await maine.share(ana, "editor");
  await maine.share(cleo, "editor");
  const [day] = maine.days as [string];
  const note = await maine.note(ana, day, "A lighthouse shaped like a pepper mill");
  const id = await maine.photo(ana, day, { text: "The pepper mill" }, photo("first-day.jpg"));
  await maine.note(cleo, day, "And a salt mill");
  const count = await files.count();
  const letters = async () => (await (await ben.api.get(maine.at)).json()).letters;
  expect((await ana.api.put(`${maine.at}/letters`, { data: { photos: [id] } })).status()).toBe(204);
  // It is all the same whether they could still see it.
  await maine.unshare(ana);
  expect(await letters()).toEqual({ photos: [id], chosen: true });

  expect(await hub.sendNotice({ subject: ana.id })).toBe(204);
  expect(await maine.journal(ben)).toMatchObject([
    { text: "A lighthouse shaped like a pepper mill", author: null, left: "hub", mine: false },
    { id, text: "The pepper mill", author: null, left: "hub", mine: false },
    { text: "And a salt mill", author: "cleo", left: null },
  ]);
  const told = await (await ben.api.get(`${maine.at}/journal`)).text();
  for (const secret of [ana.username, ana.id]) expect(told).not.toContain(secret);
  const kept = await ben.api.get(`${maine.at}/photos/${id}`);
  expect(kept.status()).toBe(200);
  expectNoMetadata(await kept.body());
  expect(await files.count()).toBe(count);
  // The photo they chose for the letters stays there too.
  expect(await letters()).toEqual({ photos: [id], chosen: true });

  // Nobody can put words in their mouth, and the Owner can still remove them.
  const rewrite = { text: { was: "The pepper mill", now: "The salt mill" } };
  for (const person of [ben, cleo]) expect(await maine.change(person, id, rewrite)).toBe(403);
  expect(await maine.remove(cleo, note)).toBe(403);
  expect(await maine.remove(ben, note)).toBe(204);
  // A new account isn't the old one, not even with the same id.
  await maine.share(await signIn(ana), "editor");
  expect(await maine.journal(ben)).toMatchObject([{ author: null, left: "hub" }, { author: "cleo" }]);
});

test("a Trip that passes on keeps its Journal, with the new Owner able to remove what is in it", async ({
  signIn,
  hub,
}) => {
  const [ana, ben] = [await signIn("ana"), await signIn("ben")];
  const maine = await Maine.start(ana);
  await maine.share(ben, "editor");
  const id = await maine.photo(ana, maine.days[0]!);
  expect(await maine.remove(ben, id)).toBe(403);
  expect(await hub.sendNotice({ subject: ana.id })).toBe(204);
  expect(await maine.journal(ben)).toMatchObject([{ id, author: null, left: "hub" }]);
  expect(await maine.remove(ben, id)).toBe(204);
});

for (const after of [0, 3, 10, 30]) {
  test(`Trips killed ${after} ms into a User Deletion has done all of it or nothing, and the next notice does the rest`, async ({
    signIn,
    fullTrip,
    hub,
    trips,
    clock,
    files,
  }) => {
    const [ana, ben] = [await signIn("ana"), await signIn("ben")];
    await Promise.all(Array.from({ length: 40 }, () => fullTrip(ana, "Surprise")));
    const shared = await Promise.all(Array.from({ length: 40 }, () => fullTrip(ana)));
    await Promise.all(shared.map((trip) => share(ana, trip, ben, "editor")));
    const all = await files.count();

    const notice = hub.sendNotice({ subject: ana.id }).catch(() => "no answer");
    await new Promise((resolve) => setTimeout(resolve, after));
    await trips.kill();
    const confirmed = (await notice) === 204;
    await trips.start();
    await clock.set(clock.now);

    const erased = (await ana.api.get("/api/me")).status() === 401;
    if (confirmed) expect(erased).toBe(true);
    expect(await listed(ben)).toEqual(shared.map(() => (erased ? "Maine: owner" : "Maine: editor")));
    if (!erased) expect(await listed(ana)).toHaveLength(80);
    // The start erases the files that the crash left.
    await expect.poll(files.count).toBe(erased ? all / 2 : all);

    expect(await hub.sendNotice({ subject: ana.id })).toBe(204);
    expect(await listed(ben)).toEqual(shared.map(() => "Maine: owner"));
    expect(await files.count()).toBe(all / 2);
  });
}

test("a Trip outlives two Users deleted at the same time", async ({ signIn, fullTrip, hub }) => {
  const cleo = await signIn("cleo");
  for (let round = 0; round < 5; round++) {
    const [ana, ben] = [await signIn("ana"), await signIn("ben")];
    for (const [owner, other] of [
      [ana, ben],
      [ben, ana],
    ] as const) {
      const trip = await fullTrip(owner);
      await share(owner, trip, other, "editor");
      await share(owner, trip, cleo, "viewer");
    }
    const notices = [ana, ben].map(({ id }) => hub.sendNotice({ subject: id }));
    expect(await Promise.all(notices)).toEqual([204, 204]);
    expect(await listed(cleo)).toEqual(Array(2 * (round + 1)).fill("Maine: owner"));
  }
});
