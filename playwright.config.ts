import { defineConfig } from "@playwright/test";

// How to run the tests, and against what: docs/development.md.
export default defineConfig({
  testDir: "test",
  globalSetup: "./test/harness/global-setup.ts",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  workers: process.env.CI ? 4 : 2,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  reporter: process.env.CI ? [["list"], ["github"]] : [["list"]],
  use: { trace: "off" },
  projects: [
    { name: "trips", testIgnore: "release-image.spec.ts" },
    // Checks the image that ships, so it needs one: scripts/test-image.sh.
    ...(process.env.TRIPS_RELEASE_IMAGE ? [{ name: "release image", testMatch: "release-image.spec.ts" }] : []),
  ],
});
