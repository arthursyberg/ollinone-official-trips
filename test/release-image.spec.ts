import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { expect, test as base } from "./harness/index.ts";
import { manifest } from "./harness/manifest.ts";

// The image that ships, as the Hub runs it (the sandbox in harness/trips.ts).
const image = process.env.TRIPS_RELEASE_IMAGE!;
const inspect = (format: string) =>
  execFileSync("docker", ["image", "inspect", "--format", format, image], { encoding: "utf8" }).trim();

const test = base.extend({
  // Its clock can't be set, so it and the stand-in Hub go by the real time.
  clock: async ({}, use) => use(undefined as never),
});
test.use({ image });

test("is built for the Hub's machines, runs unprivileged and listens where the manifest says", () => {
  expect(inspect("{{.Os}}/{{.Architecture}}")).toBe("linux/amd64");
  expect(inspect("{{.Config.User}}")).toBe("65534:65534");
  expect(inspect("{{json .Config.ExposedPorts}}")).toBe(`{"${manifest.web.port}/tcp":{}}`);
});

test("signs a User in, and stops in time when asked to", async ({ signIn, trips }) => {
  const ana = await signIn("ana");
  expect(await (await ana.api.get("/api/me")).json()).toEqual({ username: "ana" });

  const asked = Date.now();
  expect(await trips.stop()).toBe(0);
  expect(Date.now() - asked).toBeLessThan(9_000);
});

test("nobody can set its clock or add to its file storage", async ({ signIn, stranger, hub }) => {
  const ana = await signIn("ana");
  const tomorrow = { now: new Date(Date.now() + 24 * 3600_000) };
  expect((await stranger.post("/test/clock", { data: tomorrow })).status()).toBe(401);
  expect((await ana.api.post("/test/clock", { data: tomorrow })).status()).toBe(404);

  const files = `/test/files/${randomUUID()}`;
  expect((await stranger.post(files)).status()).toBe(401);
  expect((await ana.api.post(files)).status()).toBe(404);

  // A day later the session would have to be renewed.
  expect((await ana.api.get("/api/me")).status()).toBe(200);
  expect(hub.renewalsAsked).toBe(0);
});

test("has no pages for the tests", async ({ signIn }) => {
  const ana = await signIn("ana");
  const shell = await (await ana.api.get("/")).text();
  const [, script] = /<script[^>]* src="([^"]+)"/.exec(shell)!;
  const pages = await (await ana.api.get(script!)).text();
  expect(pages).toContain("Your trips");
  expect(pages).not.toContain("/parts");
});
