import { expect, test } from "./harness/index.ts";
import { manifest } from "./harness/manifest.ts";

test("the health check passes while the Hub is unreachable, and says nothing", async ({ hub, trips, stranger }) => {
  hub.up = false;
  await trips.stop();
  await trips.start();

  const health = await stranger.get(manifest.web.healthCheck);
  expect(health.status()).toBe(200);
  expect(await health.text()).toBe("ok");
});
