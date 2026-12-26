import type { Locator, Page } from "@playwright/test";
import { expect, loseAnswer, test, type Person } from "./harness/index.ts";
import { Maine, photo } from "./harness/journal.ts";
import { AFTER, coast, postcards } from "./harness/postcards.ts";

const button = (within: Page | Locator, name: string | RegExp) =>
  within.getByRole("button", { name, exact: typeof name === "string" });
const dialog = (page: Page) => page.getByRole("dialog");
const read = async (person: Person, maine: Maine) => (await person.api.get(maine.at)).json();
/** What a form says when nobody knows whether it was saved. */
const saysSo = (page: Page) => expect(dialog(page).getByRole("alert")).toContainText("wasn’t saved");

test("on a dead connection a form says that it is still saving, and after a while that it couldn't", async ({
  signIn,
  open,
}) => {
  test.setTimeout(70_000);
  const nora = await signIn("nora");
  const maine = await Maine.start(nora);
  const page = await open(nora, `${maine.page}/plan`);
  await button(page.getByRole("region", { name: "Day 1", exact: true }), "Add a stop").click();
  await page.getByLabel("Name").fill("Lighthouse");
  // It neither arrives nor fails, and from then on nothing else does either.
  let dead = false;
  await page.route("**/api/**", (route) => {
    dead ||= route.request().method() === "POST" && route.request().url().endsWith("/stops");
    if (!dead) return route.fallback();
  });
  await button(page, "Add it").click();
  await expect(dialog(page).getByText("One moment…")).toBeVisible();
  await expect(dialog(page).getByRole("alert")).toContainText("wasn’t saved", { timeout: 30_000 });
  await expect(page.getByLabel("Name")).toHaveValue("Lighthouse");
  await expect(dialog(page).getByText("One moment…")).toHaveCount(0);
  await page.unrouteAll();
  await button(page, "Try again").click();
  await expect(dialog(page)).toBeHidden({ timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Lighthouse" })).toHaveCount(1);
});

test("a change of the plan on a dead connection says so too", async ({ signIn, open }) => {
  test.setTimeout(60_000);
  const nora = await signIn("nora");
  const maine = await Maine.start(nora);
  await maine.stop(maine.days[0]!, "Lighthouse");
  const page = await open(nora, `${maine.page}/plan`);
  await page.route("**/stops/*", () => {});
  await button(page, "More for Lighthouse").click();
  await button(page, "Mark as skipped").click();
  await expect(page.getByText("One moment…")).toBeInViewport();
  await expect(page.getByRole("alert")).toContainText("wasn’t saved", { timeout: 30_000 });
  await expect(page.getByText("One moment…")).toHaveCount(0);
});

test("a Trip whose answer was lost is made once, as it was typed last", async ({ signIn, open }) => {
  const nora = await signIn("nora");
  const page = await open(nora);
  await button(page, "Plan a trip").click();
  await page.getByLabel("Name").fill("Maine");
  await page.getByLabel("How many days").fill("4");
  await loseAnswer(page, "POST", "**/api/trips");
  await button(page, "Make this trip").click();
  await saysSo(page);
  await page.getByLabel("Name").fill("Maine again");
  await page.getByLabel("How many days").fill("2");
  await page.getByLabel("Starts on").fill("2026-09-12");
  await button(page, "Make this trip").click();
  await expect(page).toHaveURL(/\/trips\//);
  expect(await (await nora.api.get("/api/trips")).json()).toMatchObject([
    { name: "Maine again", days: 2, startsOn: "2026-09-12" },
  ]);
});

test("a Stop whose answer was lost is added once, as it was typed last", async ({ signIn, open }) => {
  const nora = await signIn("nora");
  const maine = await Maine.start(nora);
  const page = await open(nora, `${maine.page}/plan`);
  await button(page.getByRole("region", { name: "Day 1", exact: true }), "Add a stop").click();
  await page.getByLabel("Name").fill("Lighthouse ");
  await page.getByLabel("Note").fill("Bring a coat");
  await loseAnswer(page, "POST", "**/stops");
  await button(page, "Add it").click();
  await saysSo(page);
  await page.getByLabel("Note").fill("Bring two coats");
  await page.getByLabel("Time").fill("09:30");
  await button(page, "Add it").click();
  await expect(dialog(page)).toBeHidden();
  const { days } = await read(nora, maine);
  expect(days[0].items).toMatchObject([{ name: "Lighthouse", note: "Bring two coats", time: "09:30" }]);
  // The next one is another one.
  await button(page.getByRole("region", { name: "Day 1", exact: true }), "Add a stop").click();
  await page.getByLabel("Name").fill("Lighthouse");
  await button(page, "Add it").click();
  await expect(dialog(page)).toBeHidden();
  expect((await read(nora, maine)).days[0].items).toHaveLength(2);
});

test("a Stop that someone deleted before its answer came can be added as a new one", async ({ signIn, open }) => {
  const nora = await signIn("nora");
  const maine = await Maine.start(nora);
  const page = await open(nora, `${maine.page}/plan`);
  await button(page.getByRole("region", { name: "Day 1", exact: true }), "Add a stop").click();
  await page.getByLabel("Name").fill("Lighthouse");
  await loseAnswer(page, "POST", "**/stops");
  await button(page, "Add it").click();
  await saysSo(page);
  const { days } = await read(nora, maine);
  expect((await nora.api.delete(`${maine.at}/stops/${days[0].items[0].id}`)).status()).toBe(204);
  await page.getByLabel("Note").fill("Bring a coat");
  await button(page, "Add it").click();
  await expect(dialog(page).getByRole("alert")).toContainText("Someone deleted this stop.");
  await button(page, "Add it").click();
  await expect(dialog(page)).toBeHidden();
  expect((await read(nora, maine)).days[0].items).toMatchObject([{ name: "Lighthouse", note: "Bring a coat" }]);
});

test("a Booking and its file whose answers were lost are added once, as they were typed last", async ({
  signIn,
  open,
}) => {
  const nora = await signIn("nora");
  const maine = await Maine.start(nora);
  const page = await open(nora, `${maine.page}/bookings`);
  await button(page, "Add a booking").click();
  await dialog(page).getByRole("radio", { name: "Ticket" }).click();
  await page.getByLabel("Name").fill("Sail");
  await page.getByLabel("Date").fill("2026-09-13");
  await page
    .getByLabel("Add files")
    .setInputFiles({ name: "Pass.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7 a pass") });
  await loseAnswer(page, "POST", "**/bookings");
  await loseAnswer(page, "POST", "**/files?*");
  await button(page, "Add it").click();
  await saysSo(page);
  await page.getByLabel("Name").fill("Schooner sail");
  await page.getByLabel("Date").fill("2026-09-14");
  await button(page, "Add it").click();
  await saysSo(page);
  await button(page, "Try again").click();
  await expect(dialog(page)).toBeHidden();
  expect((await read(nora, maine)).bookings).toMatchObject([
    { name: "Schooner sail", startsOn: "2026-09-14", private: { files: [{ name: "Pass.pdf" }] } },
  ]);
  expect((await read(nora, maine)).bookings[0].private.files).toHaveLength(1);
});

test("a note whose answer was lost is added once, as it was typed last", async ({ signIn, open }) => {
  const nora = await signIn("nora");
  const maine = await Maine.start(nora);
  const page = await open(nora, `${maine.page}/journal`);
  await button(page, "Add a note").click();
  await page.getByLabel("Note", { exact: true }).fill("Fog");
  await loseAnswer(page, "POST", "**/journal");
  await button(page, "Add it").click();
  await saysSo(page);
  await page.getByLabel("Note", { exact: true }).fill("Fog, then sun");
  await page.getByLabel("Day", { exact: true }).selectOption({ index: 2 });
  await button(page, "Add it").click();
  await expect(dialog(page)).toBeHidden();
  expect(await maine.journal(nora)).toMatchObject([{ text: "Fog, then sun", day: maine.days[2] }]);
});

test("a Day whose answer was lost is added once", async ({ signIn, open }) => {
  const nora = await signIn("nora");
  const maine = await Maine.start(nora);
  const page = await open(nora, `${maine.page}/plan`);
  await loseAnswer(page, "POST", "**/days");
  await button(page, "Add a day").click();
  await expect(page.getByRole("alert")).toContainText("wasn’t saved");
  await button(page, "Try again").click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect((await read(nora, maine)).days).toHaveLength(5);
});

test("a photo whose answer was lost is added once, where it was sent last", async ({ signIn, open }) => {
  const nora = await signIn("nora");
  const maine = await Maine.start(nora);
  const page = await open(nora, `${maine.page}/journal`);
  await page
    .locator("input[type=file]")
    .first()
    .setInputFiles({ name: "Harbor.jpg", mimeType: "image/jpeg", buffer: photo("plain.jpg") });
  await loseAnswer(page, "POST", "**/photos");
  await button(page, "Add to the journal").click();
  await expect(page.getByRole("alert")).toContainText("1 photo didn’t make it.");
  await button(page, /^Change where/).click();
  await page.getByLabel("Day", { exact: true }).selectOption({ index: 2 });
  await button(dialog(page), "Use this").click();
  await button(page, "Try again").click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect.poll(() => maine.journal(nora)).toMatchObject([{ day: maine.days[2] }]);
  expect(await maine.journal(nora)).toHaveLength(1);
});

test("a Postcard whose answer was lost is written once, as it was typed last", async ({ signIn, open, clock }) => {
  const nora = await signIn("nora");
  const maine = await coast(nora);
  await clock.set(AFTER);
  const page = await open(nora, `${maine.page}/postcards`);
  await button(page, "Add a photo to the postcard from Camden").click();
  await page.getByLabel("Message").fill("Pie");
  await loseAnswer(page, "POST", "**/postcards");
  await button(page, "Save").click();
  await saysSo(page);
  await page.getByLabel("Message").fill("Pie count: four");
  await button(page, "Save").click();
  await expect(dialog(page)).toBeHidden();
  const written = (await postcards(maine, nora)).filter(({ id }) => id);
  expect(written).toMatchObject([{ message: "Pie count: four", town: { name: "Camden" } }]);
  expect(written).toHaveLength(1);
});
