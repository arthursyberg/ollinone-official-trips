import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import type { APIRequestContext, APIResponse } from "@playwright/test";
import { version } from "../web/src/map/version.ts";
import { listen } from "./harness/events.ts";
import { expect, test } from "./harness/index.ts";
import { upload } from "./harness/journal.ts";

type Role = "editor" | "viewer";
/** Every kind of person, by what the Owner did about them. `stranger` has no session, and `owner` is the Owner. */
const people = {
  stranger: undefined,
  "User without access": async () => {},
  "removed user": async (share) => {
    await share("editor", true);
    await share(null);
  },
  Viewer: (share) => share("viewer", false),
  "Viewer who is a Traveler": (share) => share("viewer", true),
  Editor: (share) => share("editor", false),
  owner: undefined,
} satisfies Record<
  string,
  ((share: (role: Role | null, traveling?: boolean) => Promise<void>) => Promise<void>) | undefined
>;
type Person = keyof typeof people;

/** What an address or a request names, besides the Trip, by names such as `{day}`. */
type Ids = Record<string, string>;
/** For a request that names something in it, or that isn't JSON. */
type Request = (ids: Ids) => { data?: unknown; multipart?: ReturnType<typeof upload> };

/** The status each of them gets, and what they send: JSON, or a `Request`. */
type Row = Record<Person, number> & { body?: unknown };
const all = (status: number, body?: unknown): Row => ({
  stranger: status,
  "User without access": status,
  "removed user": status,
  Viewer: status,
  "Viewer who is a Traveler": status,
  Editor: status,
  owner: status,
  body,
});
/** For everyone who is signed in, whatever they may do with a Trip. */
const signedIn = (status: number, body?: unknown): Row => ({ ...all(status, body), stranger: 401 });
/** For everyone who can see the Trip. To the rest, it doesn't exist. */
const toSee = (status: number, body?: unknown): Row => ({
  ...signedIn(status, body),
  "User without access": 404,
  "removed user": 404,
});
/** For everyone who can see the Trip, but for a Viewer who isn't a Traveler. */
const toSeePrivate = (status: number): Row => ({ ...toSee(status), Viewer: 403 });
/** For the Owner and Editors. */
const toChange = (status: number, body?: unknown): Row => ({
  ...toSee(status, body),
  Viewer: 403,
  "Viewer who is a Traveler": 403,
});
/** For the Owner only. */
const toShare = (status: number, body?: unknown): Row => ({ ...toChange(status, body), Editor: 403 });
/** For the Owner of a deleted Trip only. To the rest, it doesn't exist. */
const toBringBack = (status: number, body?: unknown): Row => ({
  ...all(404, body),
  stranger: 401,
  owner: status,
});

/**
 * Every route, by who gets what from it. A new one needs a line here: who it
 * is for, the status they get, and what they send. `{ ...toSee(200), Viewer: 403 }`
 * is for a rule of its own.
 */
const routes: Record<string, Row> = {
  "GET /api/me": signedIn(200),
  "GET /api/trips": signedIn(200),
  "POST /api/trips": signedIn(201, { name: "Bath" }),
  "GET /api/trips/{trip}": toSee(200),
  "GET /api/trips/{trip}/events": toSee(200),
  "GET /api/trips/{trip}/itinerary.pdf": toSee(200),
  "PATCH /api/trips/{trip}": toChange(204, { name: { was: "Maine", now: "Japan" } }),
  "DELETE /api/trips/{trip}": toShare(204),
  "GET /api/recently-deleted": signedIn(200),
  "GET /api/map/{version}/{level}/{x}/{y}": signedIn(200),
  "POST /api/recently-deleted/{trip}/restore": toBringBack(204),
  "PUT /api/trips/{trip}/start": toChange(204, { startsOn: "2026-09-12" }),
  "PATCH /api/trips/{trip}/look": toChange(204, { colors: "plum" }),
  "PUT /api/trips/{trip}/letters": toChange(204, (ids: Ids) => ({ data: { photos: [ids["{photo}"]] } })),
  "POST /api/trips/{trip}/days": toChange(201, { before: null }),
  "DELETE /api/trips/{trip}/days/{day}": toChange(204),
  "GET /api/trips/{trip}/people": toChange(200),
  "PUT /api/trips/{trip}/people/{user}": toShare(204, { role: "editor" }),
  "DELETE /api/trips/{trip}/people/{user}": toShare(204),
  "PUT /api/trips/{trip}/everyone": toShare(204, { everyone: true }),
  "PUT /api/trips/{trip}/travelers/{user}": toChange(204, { traveling: true }),
  "POST /api/trips/{trip}/stops": toChange(201, { day: null, name: "Lunch" }),
  "PATCH /api/trips/{trip}/stops/{stop}": toChange(204, { name: { was: "Lighthouse", now: "Lunch" } }),
  "DELETE /api/trips/{trip}/stops/{stop}": toChange(204),
  "PUT /api/trips/{trip}/stops/{stop}/place": toChange(204, { day: null, before: null }),
  "POST /api/trips/{trip}/bookings": toChange(201, { kind: "ticket", name: "Sail", startsOn: "2026-09-12" }),
  "PATCH /api/trips/{trip}/bookings/{booking}": toChange(204, { name: { was: "Harbor inn", now: "Inn" } }),
  "DELETE /api/trips/{trip}/bookings/{booking}": toChange(204),
  "PUT /api/trips/{trip}/bookings/{booking}/right": toChange(204, { moved: 0 }),
  "POST /api/trips/{trip}/bookings/{booking}/files": toChange(201, Buffer.from("%PDF-1.7 a room")),
  "GET /api/trips/{trip}/bookings/{booking}/files/{file}": toSeePrivate(200),
  "DELETE /api/trips/{trip}/bookings/{booking}/files/{file}": toChange(204),
  "GET /api/trips/{trip}/journal": toSee(200),
  "POST /api/trips/{trip}/journal": toChange(201, (ids: Ids) => ({ data: { day: ids["{day}"], text: "Lunch" } })),
  // The entry is the Owner's, who may move anyone's. test/journal.spec.ts has what its author may do.
  "PATCH /api/trips/{trip}/journal/{entry}": toShare(204, (ids: Ids) => ({
    data: { place: { day: ids["{day}"], stop: null } },
  })),
  "DELETE /api/trips/{trip}/journal/{entry}": toShare(204),
  "POST /api/trips/{trip}/photos": toChange(201, (ids: Ids) => ({ multipart: upload({ day: ids["{day}"] }) })),
  "GET /api/trips/{trip}/photos/{photo}": toSee(200),
  "GET /api/trips/{trip}/photos/{photo}/small": toSee(200),
  "GET /api/postcards": signedIn(200),
  "POST /api/trips/{trip}/postcards": toChange(201, () => ({
    data: { id: randomUUID(), town: STONINGTON, message: "Sails", to: "", photos: [] },
  })),
  // The card is the Owner's. test/postcards.spec.ts has what another author may do.
  "PATCH /api/trips/{trip}/postcards/{postcard}": toShare(204, { to: { was: "Theo", now: "Grandma" } }),
  "DELETE /api/trips/{trip}/postcards/{postcard}": toShare(204),
  "POST /api/trips/{trip}/towns/guess": toChange(200, { address: "45 Main St, Stonington, ME 04681" }),
  "POST /api/trips/{trip}/towns/nearest": toChange(200, { lat: 44.1562, lon: -68.6667 }),
  "POST /api/trips/{trip}/towns/search": toChange(200, { name: "Stonington" }),
};

/** Routes anyone on the internet reaches. The spec has the whole list. */
const open: Record<string, Row> = {
  "GET /healthz": all(200),
  "GET /signed-out": all(200),
  "GET /auth/sign-in": all(303),
  "GET /auth/callback": all(303),
  "POST /auth/sign-out": all(200, { everywhere: false }),
  "POST /ollinone/notices": all(401, {}),
};

const STONINGTON = 4979975;
/** Is in the confirmation number, the file and its name, of every Trip. */
const SECRET = "HB4419";

/** A Trip of its own for each person, so that nobody finds what another left. */
async function prepare(owner: APIRequestContext, june: string) {
  const { id: trip } = await (await owner.post("/api/trips", { data: { name: "Maine", days: 2 } })).json();
  const at = `/api/trips/${trip}`;
  const share = async (user: string, role: Role | null, traveling = false) => {
    const answers = [
      role ? await owner.put(`${at}/people/${user}`, { data: { role } }) : await owner.delete(`${at}/people/${user}`),
    ];
    if (traveling) answers.push(await owner.put(`${at}/travelers/${user}`, { data: { traveling } }));
    expect(answers.map((answer) => answer.status())).toEqual(answers.map(() => 204));
  };
  await share(june, "viewer");
  const { days } = await (await owner.get(at)).json();
  const { id: stop } = await (
    await owner.post(`${at}/stops`, { data: { day: days[0].id, name: "Lighthouse" } })
  ).json();
  const { id: booking } = await (
    await owner.post(`${at}/bookings`, {
      data: { kind: "ticket", name: "Harbor inn", startsOn: "2026-09-12", confirmation: SECRET },
    })
  ).json();
  const { id: file } = await (
    await owner.post(`${at}/bookings/${booking}/files?name=${SECRET}.pdf`, { data: Buffer.from(`%PDF-1.7 ${SECRET}`) })
  ).json();
  const ids: Ids = { "{day}": days[0].id, "{stop}": stop, "{user}": june, "{booking}": booking, "{file}": file };
  Object.assign(ids, { "{version}": version, "{level}": "4", "{x}": "4", "{y}": "5" });
  // On the other Day, so that the first one can be removed.
  const day = days[1].id;
  ids["{entry}"] = (await (await owner.post(`${at}/journal`, { data: { day, text: "First!" } })).json()).id;
  ids["{photo}"] = (await (await owner.post(`${at}/photos`, { multipart: upload({ day }) })).json()).id;
  const card = { id: randomUUID(), town: STONINGTON, message: "", to: "Theo", photos: [] };
  ids["{postcard}"] = (await (await owner.post(`${at}/postcards`, { data: card })).json()).id;
  return { trip, share, ids };
}

for (const [route, { body, ...statuses }] of Object.entries({ ...routes, ...open })) {
  const [method, path] = route.split(" ") as [string, string];
  test(`who gets what from ${route}`, async ({ stranger, signIn, trips }) => {
    const [owner, june] = [(await signIn("nora")).api, await signIn("june")];
    for (const [person, become] of Object.entries(people)) {
      const { trip, share, ids } = await prepare(owner, june.id);
      let api = person === "owner" ? owner : stranger;
      if (become) {
        // A new one each time, because some routes sign them out.
        const user = await signIn("theo");
        await become((role, traveling) => share(user.id, role, traveling));
        api = user.api;
      }
      if (path.startsWith("/api/recently-deleted/")) {
        expect((await owner.delete(`/api/trips/${trip}`)).status()).toBe(204);
      }
      const ask = (trip: string, body: unknown) => {
        const real = path.replace("{trip}", trip).replace(/{\w+}/g, (name) => ids[name]!);
        const sent = typeof body === "function" ? (body as Request)(ids) : { data: body };
        return api.fetch(real, { method, ...sent, maxRedirects: 0 });
      };
      const expected = statuses[person as Person];
      if (path.endsWith("/events") && expected === 200) {
        // Its answer goes on for as long as the page is open.
        const stream = await listen({ api }, trips.url + path.replace("{trip}", trip));
        stream.close();
        expect(stream.status, person).toBe(200);
        continue;
      }
      const response = await ask(trip, body);
      expect(response.status(), person).toBe(expected);
      // Only these ever get it, from any route.
      const private_ = ["Viewer who is a Traveler", "Editor", "owner"].includes(person);
      if (!private_) expect(await response.text(), person).not.toContain(SECRET);
      if (response.status() === 401 && path.startsWith("/api/")) {
        expect(await response.json(), person).toEqual({ error: "signed_out" });
      }
      if (response.status() === 403) {
        expect(await response.json(), person).toEqual({ error: "forbidden" });
      }
      if (response.status() === 404) {
        // Exactly like a Trip that doesn't exist, whatever else is wrong with the request.
        const nothing = await answer(await ask(randomUUID(), body));
        expect(await answer(response), person).toEqual(nothing);
        expect(await answer(await ask(trip, "nonsense")), person).toEqual(nothing);
      }
    }
  });
}

/** All that an answer tells. */
async function answer(response: APIResponse) {
  const { date, ...headers } = response.headers();
  return { status: response.status(), headers, body: await response.text() };
}

test("every route of the server has a line here", () => {
  const folder = new URL("../src/routes/", import.meta.url);
  const written = readdirSync(folder)
    .filter((file) => !file.startsWith("test_"))
    .flatMap((file) => [...routesIn(readFileSync(new URL(file, folder), "utf8"))]);
  expect(written.length).toBeGreaterThan(5);
  expect(Object.keys({ ...routes, ...open }).sort()).toEqual(written.sort());
});

/** Reads `.route("/path", get(a).post(b))` in Rust code as `GET /path` and `POST /path`. */
function* routesIn(rust: string) {
  for (const { index } of rust.matchAll(/\.route\(/g)) {
    let depth = 0;
    let end = index;
    do {
      end = rust.slice(end + 1).search(/[()]/) + end + 1;
      depth += rust[end] === "(" ? 1 : -1;
    } while (depth);
    const call = rust.slice(index, end);
    const path = /"([^"]+)"/.exec(call)?.[1] ?? (call.includes("CALLBACK") ? "/auth/callback" : call);
    for (const [, method] of call.matchAll(/\b(get|post|put|patch|delete)\(/g))
      yield `${method!.toUpperCase()} ${path}`;
  }
}

test("a stranger can't tell which addresses exist", async ({ stranger }) => {
  for (const path of ["/api/nothing", "/api/me/nothing", "/api/"]) {
    const response = await stranger.get(path);
    expect(response.status(), path).toBe(401);
    expect(await response.json(), path).toEqual({ error: "signed_out" });
  }
  for (const path of ["/", "/nothing", "/trips/1", "/api"]) {
    const response = await stranger.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(303);
    expect(response.headers().location, path).toBe(`/auth/sign-in?to=${encodeURIComponent(path)}`);
  }
  expect((await stranger.post("/nothing")).status()).toBe(401);
  // A made-up cookie is worth nothing either.
  const forged = await stranger.get("/api/me", { headers: { cookie: "__Host-trips=made-up" } });
  expect(forged.status()).toBe(401);
});

test("a signed-in User learns that an address doesn't exist", async ({ signIn, open }) => {
  const ana = await signIn("ana");
  expect((await ana.api.get("/api/nothing")).status()).toBe(404);
  expect((await ana.api.post("/nothing")).status()).toBe(404);
  const page = await open(ana, "/nothing");
  await expect(page.getByRole("heading")).toHaveText("There’s nothing here");
});

test("only Trips' own pages can change something", async ({ signIn, trips }) => {
  const ana = await signIn("ana");
  const signOut = (headers: Record<string, string>) =>
    ana.api.post("/auth/sign-out", { data: { everywhere: false }, headers });
  const foreign: Record<string, string>[] = [
    // Another App is on the same site, so the browser sends it the cookie.
    { "sec-fetch-site": "same-site", origin: "http://calendar.localhost" },
    { "sec-fetch-site": "cross-site", origin: trips.url },
    { origin: "http://calendar.localhost" },
    { origin: "null" },
  ];
  for (const headers of foreign) {
    const response = await signOut(headers);
    expect(response.status(), JSON.stringify(headers)).toBe(403);
  }
  expect((await ana.api.get("/api/me")).status()).toBe(200);
  expect((await signOut({ "sec-fetch-site": "same-origin" })).status()).toBe(200);
});
