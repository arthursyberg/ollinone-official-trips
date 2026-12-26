import type { Locator, Page } from "@playwright/test";
import { expect, test, type Person } from "./harness/index.ts";
import { Maine, photo } from "./harness/journal.ts";
import { fitsEveryScreen, screens, tabTo } from "./harness/screens.ts";

const phone = { hasTouch: true, isMobile: true, viewport: screens["small phone"] };
const camden = 4959908; // 4 hours behind UTC in September.
const stonington = "45 Main St, Stonington, ME 04681";
const landing = "Public Landing, Camden, ME 04843";

const button = (within: Page | Locator, name: string | RegExp) =>
  within.getByRole("button", { name, exact: typeof name === "string" });
const title = (page: Page) => page.getByRole("heading", { level: 1 });
const tab = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Maine" }).getByRole("link", { name, exact: true });
/** What is planned for the Day with this heading, such as `Day 2, Sunday 13 September`. */
const today = (page: Page, day: string | RegExp) => page.getByRole("region", { name: day }).getByRole("listitem");

/** Two Days in Camden and one in Stonington, from Saturday 12 September, with a room and a sail. */
async function plan(nora: Person): Promise<Maine> {
  const maine = await Maine.start(nora, { days: 3 });
  const [first, second, third] = maine.days as [string, string, string];
  await maine.stop(first, "Arrive", { town: camden });
  await maine.stop(second, "Breakfast by the harbor", { time: "09:00", address: landing });
  await maine.stop(third, "Look for sea glass", { time: "07:30", address: stonington });
  await maine.stop(third, "Stargazing", { town: camden });
  await nora.api.put(`${maine.at}/travelers/${nora.id}`, { data: { traveling: true } });
  for (const booking of [
    {
      ...{ kind: "stay", name: "Harbor inn", startsOn: "2026-09-12", startTime: "15:00", endsOn: "2026-09-14" },
      ...{ endTime: "10:00", address: "18 Main St, Camden, ME 04843", confirmation: "HB4419" },
    },
    {
      ...{ kind: "ticket", name: "Two-hour schooner sail", startsOn: "2026-09-13", startTime: "11:30" },
      ...{ address: landing, confirmation: "K7Q2MX", travelers: [nora.id] },
    },
  ])
    expect((await nora.api.post(`${maine.at}/bookings`, { data: booking })).status()).toBe(201);
  await maine.stop(second, "Blueberry pie", { note: "Anywhere that has some left" });
  return maine;
}

test("a Trip opens on today from its first Day to its last, and on the plan before that", async ({
  signIn,
  open,
  clock,
}) => {
  const nora = await signIn("Nora");
  const maine = await plan(nora);
  await clock.set("2026-09-12T03:59:00Z");
  // The browser is a day ahead of Camden, which doesn't matter.
  const page = await open(nora, maine.page, { timezoneId: "Pacific/Auckland" });
  await expect(title(page)).toHaveAccessibleName("Maine");
  await expect(tab(page, "Plan")).toHaveAttribute("aria-current", "page");
  await expect(tab(page, "Today")).toBeHidden();

  for (const [time, day] of [
    ["2026-09-12T04:00:00Z", "Day 1, Saturday 12 September"],
    ["2026-09-13T04:00:00Z", "Day 2, Sunday 13 September"],
    ["2026-09-15T03:59:00Z", "Day 3, Monday 14 September"],
  ] as const) {
    await clock.set(time);
    await page.goto(maine.page);
    await expect(title(page)).toHaveAccessibleName("Today in Camden");
    await expect(page.getByRole("heading", { name: day })).toBeVisible();
    await expect(tab(page, "Today")).toHaveAttribute("aria-current", "page");
  }
  // The plan is a tap away, and stays open when the page is loaded again.
  await tab(page, "Plan").click();
  await page.reload();
  await expect(title(page)).toHaveAccessibleName("Maine");
  await expect(page.getByRole("heading", { name: "Day 3", exact: true })).toBeVisible();

  await clock.set("2026-09-15T04:00:00Z");
  await page.goto(maine.page);
  await expect(title(page)).toHaveAccessibleName("Greetings from Maine");
  await expect(tab(page, "Today")).toBeHidden();
  // Someone may have kept the address.
  await page.goto(`${maine.page}/today`);
  await expect(page.getByText("This trip is over")).toBeVisible();
  await page.getByRole("link", { name: "Look back on it" }).click();
  await expect(title(page)).toHaveAccessibleName("Greetings from Maine");
});

test("addresses and confirmation numbers are one tap away, one-handed on a small phone", async ({
  signIn,
  open,
  clock,
  outside,
}) => {
  const nora = await signIn("Nora");
  const maine = await plan(nora);
  await clock.set("2026-09-13T13:00:00Z");
  const page = await open(nora, maine.page, { ...phone, permissions: ["clipboard-read", "clipboard-write"] });
  const rows = today(page, "Day 2, Sunday 13 September");
  await expect(rows).toHaveText([
    /09:00\s*Breakfast by the harbor\s*Public Landing/,
    /11:30\s*Two-hour schooner sail\s*Ticket, for Nora\s*Public Landing.*K7Q2MX/s,
    /Any time\s*Blueberry pie\s*Anywhere that has some left/,
    // Where to go back to in the evening.
    /Night\s*Harbor inn\s*Night 2 of 2\s*18 Main St.*HB4419/s,
  ]);
  await button(rows.nth(1), "Copy the confirmation number K7Q2MX").tap();
  await expect(rows.nth(1).getByRole("status")).toHaveText("Copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("K7Q2MX");

  await page.context().route("https://www.openstreetmap.org/**", (route) => route.fulfill({ body: "" }));
  const map = page.waitForEvent("popup");
  await rows
    .first()
    .getByRole("link", { name: /Public Landing/ })
    .tap();
  expect((await map).url()).toContain(encodeURIComponent("Public Landing, Camden"));
  outside.length = 0;

  // The tabs are where the thumb is.
  const bar = (await page.getByRole("navigation", { name: "Maine" }).boundingBox())!;
  expect(bar.y + bar.height).toBeCloseTo(phone.viewport.height, 0);
  await tab(page, "Bookings").tap();
  await expect(page.getByRole("article", { name: "Harbor inn" })).toBeVisible();
});

test("a Viewer who stays at home sees today, without confirmation numbers or buttons that add", async ({
  signIn,
  open,
  clock,
}) => {
  const [nora, vera] = [await signIn("Nora"), await signIn("Vera")];
  const maine = await plan(nora);
  await maine.share(vera, "viewer");
  await clock.set("2026-09-13T13:00:00Z");
  const page = await open(vera, maine.page);
  const rows = today(page, /^Day 2/);
  await expect(rows.nth(1)).toHaveText(/Two-hour schooner sail\s*Ticket.*Public Landing/);
  await expect(page.locator("main")).not.toContainText("K7Q2MX");
  await expect(page.locator("main").getByRole("button")).toHaveCount(0);

  // Going along changes that.
  await nora.api.put(`${maine.at}/travelers/${vera.id}`, { data: { traveling: true } });
  await expect(button(rows.nth(1), /K7Q2MX/)).toBeVisible();
});

test("tomorrow is one tap away, or one key", async ({ signIn, open, clock }) => {
  const nora = await signIn("Nora");
  const maine = await plan(nora);
  await clock.set("2026-09-13T22:00:00Z");
  const page = await open(nora, maine.page, phone);
  // Enough to set the alarm.
  const tomorrow = page.getByText("Tomorrow, Day 3");
  await expect(tomorrow.locator("..")).toContainText("2 stops and 1 booking in Stonington and Camden, from 07:30");
  const early = page.getByRole("heading", { name: "Look for sea glass" });
  await expect(early).toBeHidden();
  await tomorrow.tap();
  await expect(early).toBeVisible();
  await expect(page.getByRole("link", { name: /45 Main St/ })).toBeVisible();

  const desk = await open(nora, maine.page);
  // There is room for it beside today.
  await expect(desk.getByRole("heading", { name: "Look for sea glass" })).toBeVisible();
  await tabTo(desk, desk.locator("summary"));
  await desk.keyboard.press("Enter");
  await expect(desk.getByRole("heading", { name: "Look for sea glass" })).toBeHidden();

  await clock.set("2026-09-14T12:00:00Z");
  await expect(desk.getByRole("heading", { name: "Day 3, Monday 14 September" })).toBeVisible();
  await expect(desk.getByText("Tomorrow")).toBeHidden();
});

test("an open page goes on to the next Day at midnight there, and keeps what is being typed", async ({
  signIn,
  open,
  clock,
}) => {
  const nora = await signIn("Nora");
  const maine = await plan(nora);
  await clock.set("2026-09-13T03:59:30Z");
  const page = await open(nora, maine.page);
  await expect(page.getByRole("heading", { name: "Day 1, Saturday 12 September" })).toBeVisible();
  await button(page, "Add a note").click();
  await page.getByRole("textbox", { name: "Note" }).fill("Fireflies until late");
  await clock.set("2026-09-13T04:00:00Z");
  await expect(page.locator("h2", { hasText: "Day 2, Sunday 13 September" })).toBeAttached();
  // It is about the evening it was begun on.
  await expect(page.getByLabel("Day", { exact: true })).toHaveValue(maine.days[0]!);
  await expect(page.getByRole("textbox", { name: "Note" })).toHaveValue("Fireflies until late");

  await clock.set("2026-09-15T04:00:00Z");
  await expect(page.getByText("This trip is over")).toBeAttached();
  await button(page, "Add it").click();
  await expect(page.getByRole("dialog")).toBeHidden();
  expect(await maine.journal(nora)).toMatchObject([{ text: "Fireflies until late", day: maine.days[0] }]);
});

test("whoever is planning when the Trip begins stays with the plan", async ({ signIn, open, clock }) => {
  const nora = await signIn("Nora");
  const maine = await plan(nora);
  await clock.set("2026-09-12T03:59:30Z");
  const page = await open(nora, maine.page);
  await button(page, "Add an idea").click();
  await page.getByLabel("Name").fill("Whale watching");
  await clock.set("2026-09-12T04:00:00Z");
  await expect(page.locator("nav a", { hasText: "Today" })).toBeAttached();
  await expect(page.getByLabel("Name")).toHaveValue("Whale watching");
  await button(page, "Add it").click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await tab(page, "Today").click();
  await expect(title(page)).toHaveAccessibleName("Today in Camden");
});

test("another Town can make it another Day, on a page that is open", async ({ signIn, open, clock }) => {
  const nora = await signIn("Nora");
  const maine = await Maine.start(nora);
  const stop = await maine.stop(maine.days[0]!, "Dinner", { town: camden });
  // 01:00 on 13 September in Lisbon, and 20:00 the evening before in Camden.
  await clock.set("2026-09-13T00:00:00Z");
  const page = await open(nora, maine.page);
  await expect(title(page)).toHaveAccessibleName("Today in Camden");
  await expect(page.getByRole("heading", { name: /^Day 1/ })).toBeVisible();
  await nora.api.patch(`${maine.at}/stops/${stop}`, { data: { town: 2267057 } });
  await expect(title(page)).toHaveAccessibleName("Today in Lisbon");
  await expect(page.getByRole("heading", { name: /^Day 2/ })).toBeVisible();
  await expect(page.getByText("Nothing planned for today")).toBeVisible();
  // Without any Town, the browser says what day it is.
  await nora.api.patch(`${maine.at}/stops/${stop}`, { data: { town: null } });
  await expect(title(page)).toHaveAccessibleName("Today");
});

test("a note and a photo are added from today, with touch alone", async ({ signIn, open, clock }) => {
  const nora = await signIn("Nora");
  const maine = await plan(nora);
  await clock.set("2026-09-13T13:00:00Z");
  const page = await open(nora, maine.page, phone);
  await button(page, "Add a note").tap();
  await expect(page.getByLabel("Day", { exact: true })).toHaveValue(maine.days[1]!);
  await page.getByRole("textbox", { name: "Note" }).fill("Fog until noon");
  await button(page, "Add it").tap();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByText("Added to the journal")).toBeVisible();
  expect(await maine.journal(nora)).toMatchObject([{ text: "Fog until noon", day: maine.days[1] }]);

  await page
    .getByLabel("Photos")
    .setInputFiles({ name: "Harbor.jpg", mimeType: "image/jpeg", buffer: photo("plain.jpg") });
  await expect(page).toHaveURL(`${maine.page}/journal`);
  await button(page, "Add to the journal").tap();
  await expect.poll(async () => (await maine.journal(nora)).length).toBe(2);
  expect((await maine.journal(nora)).map(({ day }) => day)).toEqual([maine.days[1], maine.days[1]]);
});

test("today fits every screen, in any Look, with a long Town and with nothing planned", async ({
  signIn,
  open,
  clock,
}) => {
  const nora = await signIn("Nora");
  const maine = await plan(nora);
  await clock.set("2026-09-13T13:00:00Z");
  const page = await open(nora, maine.page);
  await expect(today(page, /^Day 2/)).toHaveCount(4);
  await fitsEveryScreen(page);
  await nora.api.patch(`${maine.at}/look`, { data: { colors: "plum", background: "rings" } });
  await maine.stop(maine.days[1]!, "x".repeat(120), {
    town: 2644080, // Llanfairpwllgwyngyll
    note: "y".repeat(400),
    address: "z".repeat(200),
  });
  await expect(today(page, /^Day 2/)).toHaveCount(5);
  await fitsEveryScreen(page);
  const empty = await Maine.start(nora);
  await page.goto(empty.page);
  await expect(page.getByText("Nothing planned for today")).toBeVisible();
  await fitsEveryScreen(page);
});
