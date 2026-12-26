import { randomUUID } from "node:crypto";
import { expect, test, type Person } from "./harness/index.ts";

interface People {
  people: { id: string; username: string; role: "owner" | "editor" | "viewer"; named: boolean; traveling: boolean }[];
  sharing: { everyone: boolean; others: { id: string; username: string }[] } | null;
}

/** Makes a Trip and gives its address. */
async function make(person: Person, name = "Maine"): Promise<string> {
  const response = await person.api.post("/api/trips", { data: { name } });
  expect(response.status()).toBe(201);
  return `/api/trips/${(await response.json()).id}`;
}

async function share(owner: Person, trip: string, user: Person, role: "editor" | "viewer") {
  expect((await owner.api.put(`${trip}/people/${user.id}`, { data: { role } })).status()).toBe(204);
}
async function unshare(owner: Person, trip: string, user: Person) {
  expect((await owner.api.delete(`${trip}/people/${user.id}`)).status()).toBe(204);
}

async function people(person: Person, trip: string): Promise<People> {
  const response = await person.api.get(`${trip}/people`);
  expect(response.status()).toBe(200);
  return response.json();
}
/** Who can see the Trip, such as `ana: owner`. */
const roles = async (person: Person, trip: string) =>
  (await people(person, trip)).people.map(({ username, role }) => `${username}: ${role}`);

const sees = async (person: Person, trip: string) => (await person.api.get(trip)).status() === 200;
const listed = async (person: Person): Promise<string[]> =>
  (await (await person.api.get("/api/trips")).json()).map(
    ({ name, role }: Record<string, string>) => `${name}: ${role}`,
  );
/** Whether they may change the plan. */
const changes = async (person: Person, trip: string) => (await person.api.post(`${trip}/days`, { data: {} })).status();

test("an Owner shares a Trip with Users they name, and nobody else sees it", async ({ signIn, clock }) => {
  const [ana, ben, cleo, dan] = [await signIn("ana"), await signIn("ben"), await signIn("cleo"), await signIn("dan")];
  const trip = await make(ana);
  await share(ana, trip, cleo, "viewer");
  await clock.pass(60);
  await share(ana, trip, ben, "editor");
  expect(await listed(ana)).toEqual(["Maine: owner"]);
  expect(await listed(ben)).toEqual(["Maine: editor"]);
  expect(await listed(cleo)).toEqual(["Maine: viewer"]);
  expect(await listed(dan)).toEqual([]);
  expect(await sees(dan, trip)).toBe(false);
  expect(await changes(ben, trip)).toBe(201);
  expect(await changes(cleo, trip)).toBe(403);
  expect((await (await cleo.api.get(trip)).json()).role).toBe("viewer");
  expect(await roles(ana, trip)).toEqual(["ana: owner", "cleo: viewer", "ben: editor"]);

  // Someone who opens Trips later doesn't see it either.
  const eva = await signIn("eva");
  expect(await listed(eva)).toEqual([]);
  expect(await sees(eva, trip)).toBe(false);
});

test("a role changes and access ends at once", async ({ signIn }) => {
  const [ana, ben] = [await signIn("ana"), await signIn("ben")];
  const trip = await make(ana);
  await share(ana, trip, ben, "viewer");
  expect(await changes(ben, trip)).toBe(403);
  await share(ana, trip, ben, "editor");
  expect(await changes(ben, trip)).toBe(201);
  await share(ana, trip, ben, "viewer");
  expect(await changes(ben, trip)).toBe(403);
  await unshare(ana, trip, ben);
  expect(await changes(ben, trip)).toBe(404);
  expect(await sees(ben, trip)).toBe(false);
  expect(await listed(ben)).toEqual([]);
  expect(await roles(ana, trip)).toEqual(["ana: owner"]);
  // A mistake can be undone.
  await share(ana, trip, ben, "editor");
  expect(await sees(ben, trip)).toBe(true);
});

test("the Owner can pick any User who has opened Trips, and only they see who else there is", async ({
  signIn,
  hub,
}) => {
  const ana = await signIn("ana");
  const trip = await make(ana);
  hub.addUser("dan"); // Never opened Trips.
  const others = async () => (await people(ana, trip)).sharing!.others.map(({ username }) => username);
  expect(await others()).toEqual([]);
  const [cleo, ben] = [await signIn("cleo"), await signIn("ben")];
  expect(await others()).toEqual(["ben", "cleo"]);
  await share(ana, trip, ben, "editor");
  expect(await others()).toEqual(["cleo"]);
  // Who else is on the Hub is the Owner's to see only.
  expect((await people(ben, trip)).sharing).toBeNull();
  expect(await roles(ben, trip)).toEqual(["ana: owner", "ben: editor"]);
  expect((await cleo.api.get(`${trip}/people`)).status()).toBe(404);
});

test("only a User who has opened Trips can get a role, and the Owner keeps theirs", async ({ signIn, hub }) => {
  const [ana, ben] = [await signIn("ana"), await signIn("ben")];
  const trip = await make(ana);
  for (const nobody of [hub.addUser("dan"), randomUUID(), "%00", "%FF"]) {
    const address = `${trip}/people/${nobody}`;
    expect((await ana.api.put(address, { data: { role: "viewer" } })).status(), nobody).toBe(404);
    expect((await ana.api.delete(address)).status(), nobody).toBe(404);
  }
  expect((await ana.api.delete(`${trip}/people/${ben.id}`)).status()).toBe(404);
  for (const role of ["owner", "traveler", "", null]) {
    const response = await ana.api.put(`${trip}/people/${ben.id}`, { data: { role } });
    expect(response.status(), String(role)).toBe(400);
  }
  const own = `${trip}/people/${ana.id}`;
  for (const response of [await ana.api.put(own, { data: { role: "viewer" } }), await ana.api.delete(own)]) {
    expect(response.status()).toBe(409);
    expect(await response.json()).toEqual({ error: "is_owner" });
  }
  expect(await roles(ana, trip)).toEqual(["ana: owner"]);
});

async function shareWithEveryone(owner: Person, trip: string, everyone: boolean) {
  expect((await owner.api.put(`${trip}/everyone`, { data: { everyone } })).status()).toBe(204);
}

test("sharing with everyone lets them look, those who join later too, until it stops", async ({ signIn }) => {
  const [ana, ben, cleo] = [await signIn("ana"), await signIn("ben"), await signIn("cleo")];
  const [trip, secret] = [await make(ana), await make(ana, "Surprise")];
  await share(ana, trip, cleo, "editor");
  await shareWithEveryone(ana, trip, true);
  const dan = await signIn("dan");
  expect(await listed(ben)).toEqual(["Maine: viewer"]);
  expect(await listed(dan)).toEqual(["Maine: viewer"]);
  expect(await sees(dan, secret)).toBe(false);
  expect(await changes(ben, trip)).toBe(403);
  // Whoever was named keeps their role.
  expect(await changes(cleo, trip)).toBe(201);
  expect(await roles(ana, trip)).toEqual(["ana: owner", "cleo: editor", "ben: viewer", "dan: viewer"]);
  expect((await people(ana, trip)).people.filter(({ named }) => named)).toMatchObject([{ username: "cleo" }]);
  expect((await people(ana, trip)).sharing).toEqual({ everyone: true, others: [] });

  // Taking a role away leaves what everyone has.
  await share(ana, trip, ben, "editor");
  await unshare(ana, trip, ben);
  expect(await roles(ana, trip)).toContain("ben: viewer");

  await shareWithEveryone(ana, trip, false);
  expect(await roles(ana, trip)).toEqual(["ana: owner", "cleo: editor"]);
  expect(await sees(ben, trip)).toBe(false);
  expect(await listed(dan)).toEqual([]);
  expect((await people(ana, trip)).sharing).toMatchObject({ everyone: false });
});

test("sharing with everyone has to be asked for in so many words", async ({ signIn }) => {
  const ana = await signIn("ana");
  const trip = await make(ana);
  for (const data of [{}, { everyone: null }, { everyone: "yes" }]) {
    expect((await ana.api.put(`${trip}/everyone`, { data })).status()).toBe(400);
  }
  expect((await people(ana, trip)).sharing).toMatchObject({ everyone: false });
});

const going = async (person: Person, trip: string, user: Person, traveling = true) =>
  (await person.api.put(`${trip}/travelers/${user.id}`, { data: { traveling } })).status();
const travelers = async (person: Person, trip: string) =>
  (await people(person, trip)).people.filter(({ traveling }) => traveling).map(({ username }) => username);

test("the Owner and Editors pick the Travelers from those who can see the Trip", async ({ signIn }) => {
  const [ana, ben, cleo, dan] = [await signIn("ana"), await signIn("ben"), await signIn("cleo"), await signIn("dan")];
  const trip = await make(ana);
  await share(ana, trip, ben, "editor");
  await share(ana, trip, cleo, "viewer");
  // Planning a Trip doesn't mean going.
  expect(await travelers(ana, trip)).toEqual([]);
  expect(await going(ana, trip, ana)).toBe(204);
  expect(await going(ben, trip, cleo)).toBe(204);
  expect(await going(ben, trip, cleo)).toBe(204);
  expect(await travelers(ana, trip)).toEqual(["ana", "cleo"]);
  expect(await going(ana, trip, dan)).toBe(404);
  // Going doesn't mean planning.
  expect(await changes(cleo, trip)).toBe(403);
  expect(await going(ben, trip, ana, false)).toBe(204);
  expect(await travelers(ana, trip)).toEqual(["cleo"]);
  expect((await ana.api.put(`${trip}/travelers/${ben.id}`, { data: {} })).status()).toBe(400);
});

test("losing access ends being a Traveler, also for someone let back in", async ({ signIn }) => {
  const [ana, ben, cleo] = [await signIn("ana"), await signIn("ben"), await signIn("cleo")];
  const trip = await make(ana);
  await share(ana, trip, ben, "editor");
  for (const user of [ana, ben]) expect(await going(ana, trip, user)).toBe(204);
  await share(ana, trip, ben, "viewer"); // Another role, but still access.
  expect(await travelers(ana, trip)).toEqual(["ana", "ben"]);
  await unshare(ana, trip, ben);
  await share(ana, trip, ben, "editor");
  expect(await travelers(ana, trip)).toEqual(["ana"]);

  await shareWithEveryone(ana, trip, true);
  for (const user of [ben, cleo]) expect(await going(ana, trip, user)).toBe(204);
  await unshare(ana, trip, ben); // Everyone can still look.
  expect(await travelers(ana, trip)).toEqual(["ana", "ben", "cleo"]);
  await share(ana, trip, ben, "viewer");
  await shareWithEveryone(ana, trip, false);
  await shareWithEveryone(ana, trip, true);
  expect(await travelers(ana, trip)).toEqual(["ana", "ben"]);
});

test("a Traveler picked while they lose access isn't one afterwards", async ({ signIn }) => {
  const [ana, ben] = [await signIn("ana"), await signIn("ben")];
  const trip = await make(ana);
  for (let i = 0; i < 10; i++) {
    await share(ana, trip, ben, "viewer");
    await Promise.all([going(ana, trip, ben), unshare(ana, trip, ben)]);
    await share(ana, trip, ben, "viewer");
    expect(await travelers(ana, trip)).toEqual([]);
  }
});

test("User Deletion erases the User's roles and where they were going", async ({ signIn, hub }) => {
  const [ana, ben] = [await signIn("ana"), await signIn("ben")];
  const trip = await make(ana);
  await share(ana, trip, ben, "editor");
  expect(await going(ana, trip, ben)).toBe(204);
  expect(await hub.sendNotice({ subject: ben.id })).toBe(204);
  expect(await people(ana, trip)).toMatchObject({ people: [{ username: "ana" }], sharing: { others: [] } });
  const again = await signIn(ben);
  expect(await listed(again)).toEqual([]);
  await shareWithEveryone(ana, trip, true);
  expect(await listed(again)).toEqual(["Maine: viewer"]);
  expect(await travelers(ana, trip)).toEqual([]);
});
