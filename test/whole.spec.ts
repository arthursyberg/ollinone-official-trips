import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./harness/index.ts";
import { Maine } from "./harness/journal.ts";
import { screens } from "./harness/screens.ts";
import { sights, world } from "./harness/world.ts";

test("nothing on a page moves when its fonts come late, or not at all", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const { page: address } = await Maine.start(nora);
  const page = await open(nora, "/about");
  let arrive = () => {};
  const arrived = new Promise<void>((resolve) => (arrive = resolve));
  await page.route(/\.woff2?$/, async (route) => {
    await arrived;
    await route.fallback();
  });
  await page.goto(address, { waitUntil: "commit" });
  await expect(page.getByText("Loading…")).toBeVisible();
  const share = page.getByRole("button", { name: "Share" });
  await expect(share).toBeVisible();
  const before = await share.boundingBox();
  await expect(page.getByRole("heading", { level: 1 }).locator("svg")).toBeVisible();
  arrive();
  await page.evaluate(async () => {
    await Promise.all([...document.fonts].filter(({ status }) => status === "loading").map(({ loaded }) => loaded));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  expect(await share.boundingBox()).toEqual(before);
});

test("the open tab is in sight on a small phone, also once it is turned", async ({ signIn, open, clock }) => {
  const nora = await signIn("Nora");
  const maine = await Maine.start(nora);
  await clock.set("2026-10-01T12:00:00Z");
  const page = await open(nora, `${maine.page}/journal`, { viewport: screens["phone, sideways"] });
  const tab = page.getByRole("navigation", { name: "Maine" }).getByRole("link", { name: "Journal" });
  await expect(tab).toBeInViewport({ ratio: 1 });
  await page.setViewportSize(screens["small phone"]);
  await expect(tab).toBeInViewport({ ratio: 1 });
});

test("the keyboard and screen readers get past the bar on top, and go on in a page that a link opened", async ({
  signIn,
  open,
}) => {
  const nora = await signIn("Nora");
  await Maine.start(nora);
  const page = await open(nora);
  await expect(page.getByRole("link", { name: "Maine" })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to the page" })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Maine" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main", { name: "Maine" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Share" })).toBeFocused();
});

/** What a computer of 1280 × 720 pixels shows when it is zoomed to 200%. */
const zoomed = { width: 640, height: 360 };
const COLORS = ["coral", "lagoon", "plum", "moss", "rose", "clay", "mint", "lilac"];

for (const { when, at, seen } of sights) {
  test(`everything ${when} fits every screen, and can be read in every color set`, async ({ signIn, open, clock }) => {
    test.setTimeout(180_000);
    const nora = await signIn("Nora");
    const home = await world(nora, signIn);
    const people = { ...home, nora, newcomer: await signIn("Theodora") };
    await clock.set(at);
    for (const { name, who = "nora", path, act, outside } of seen) {
      const page = await open(people[who], path(home), { reducedMotion: "reduce" });
      await expect(page.getByRole("heading").first()).toBeAttached();
      await expect(page.getByText("Loading…")).toHaveCount(0);
      await act?.(page);
      // With less motion, nothing takes long enough to be seen moving.
      const moving = await page.evaluate(
        () => document.getAnimations().filter(({ effect }) => Number(effect!.getComputedTiming().duration) > 1).length,
      );
      expect(moving, `what moves on ${name}`).toBe(0);
      for (const size of [...Object.values(screens), zoomed]) {
        await page.setViewportSize(size);
        const wider = await page.evaluate(() => {
          const { scrollWidth, clientWidth } = document.documentElement;
          return scrollWidth - clientWidth;
        });
        expect(wider, `pixels that ${name} is too wide at ${size.width}`).toBeLessThanOrEqual(0);
      }
      await page.setViewportSize(screens.phone);
      for (const colors of outside ? [undefined] : COLORS) {
        if (colors) {
          expect((await nora.api.patch(`${home.full.at}/look`, { data: { colors } })).ok()).toBe(true);
          expect((await nora.api.patch(`${home.bare.at}/look`, { data: { colors } })).ok()).toBe(true);
          await expect(page.locator("html")).toHaveAttribute("data-colors", colors);
        }
        // The rest is the same in every set. The tests of each page check it on every screen.
        const checks = new AxeBuilder({ page });
        // What is behind a dialog is a sight of its own.
        if (await page.locator("dialog:modal").count()) checks.include("dialog:modal");
        const { violations } = await (
          colors && colors !== "coral" ? checks.withRules("color-contrast") : checks
        ).analyze();
        expect(violations, `${name} in ${colors ?? "Coral"}`).toEqual([]);
      }
      await page.close();
    }
  });
}
