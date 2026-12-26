import { readdirSync, readFileSync } from "node:fs";
import type { APIRequestContext } from "@playwright/test";
import { expect, test } from "./harness/index.ts";

/**
 * Every kind of person against every route, by the status they get. A new
 * route needs a line here, and a new kind of person a column.
 */
type Person = "stranger" | "user";
type Row = Record<Person, number> & { body?: unknown };

const routes: Record<string, Row> = {
  "GET /api/me": { stranger: 401, user: 200 },
};

/** Routes anyone on the internet reaches. The spec has the whole list. */
const open: Record<string, Row> = {
  "GET /healthz": { stranger: 200, user: 200 },
  "GET /signed-out": { stranger: 200, user: 200 },
  "GET /auth/sign-in": { stranger: 303, user: 303 },
  "GET /auth/callback": { stranger: 303, user: 303 },
  "POST /auth/sign-out": { stranger: 200, user: 200, body: { everywhere: false } },
  "POST /ollinone/notices": { stranger: 401, user: 401, body: {} },
};

for (const [route, { body, ...statuses }] of Object.entries({ ...routes, ...open })) {
  const [method, path] = route.split(" ") as [string, string];
  test(`who gets what from ${route}`, async ({ stranger, signIn }) => {
    const people: Record<Person, APIRequestContext> = { stranger, user: (await signIn("ana")).api };
    for (const [person, api] of Object.entries(people)) {
      const response = await api.fetch(path, { method, data: body, maxRedirects: 0 });
      expect(response.status(), person).toBe(statuses[person as Person]);
      if (response.status() === 401 && path.startsWith("/api/")) {
        expect(await response.json(), person).toEqual({ error: "signed_out" });
      }
    }
  });
}

test("every route of the server has a line here", () => {
  const folder = new URL("../src/routes/", import.meta.url);
  const written = readdirSync(folder)
    .filter((file) => file !== "test_clock.rs")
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
