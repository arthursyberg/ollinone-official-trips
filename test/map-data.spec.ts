import { version } from "../web/src/map/version.ts";
import { expect, test } from "./harness/index.ts";

test("the map comes in small pieces, which a browser may keep for good", async ({ signIn }) => {
  const nora = await signIn("Nora");
  // Maine, on the level of 16 by 16.
  const maine = await nora.api.get(`/api/map/${version}/4/4/5`);
  expect(maine.status()).toBe(200);
  expect(maine.headers()["cache-control"]).toBe("private, max-age=31536000, immutable");
  expect(maine.headers()["content-encoding"]).toBe("gzip");
  expect(Number(maine.headers()["content-length"])).toBeLessThan(50_000);
  // It is there unpacked: the towns are in it by name.
  expect((await maine.body()).toString("latin1")).toContain("Augusta");

  // The middle of the Pacific has nothing in it.
  const sea = await nora.api.get(`/api/map/${version}/6/8/32`);
  expect([sea.status(), (await sea.body()).length]).toEqual([200, 0]);
});

test("there is no other map", async ({ signIn }) => {
  const nora = await signIn("Nora");
  for (const place of ["4/16/5", "4/4/16", "3/0/0", "8/0/0", "4/-1/5", "4/4"])
    expect((await nora.api.get(`/api/map/${version}/${place}`)).status(), place).toBe(404);
  expect((await nora.api.get("/api/map/000000000000/4/4/5")).status()).toBe(404);
});
