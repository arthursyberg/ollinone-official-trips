import type { Page } from "@playwright/test";
import { expect, lose, test, type Person } from "./harness/index.ts";
import { fitsEveryScreen, screens, tabTo } from "./harness/screens.ts";

/** Makes a Trip and gives the address of its page. */
async function make(person: Person, trip: Record<string, unknown> = {}): Promise<string> {
  const response = await person.api.post("/api/trips", { data: { name: "Maine", ...trip } });
  return `/trips/${(await response.json()).id}`;
}

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const dayList = (page: Page) => page.getByRole("navigation", { name: "Days" }).getByRole("listitem");
/** The Trips under one heading of the front page, with what is said about each. */
const group = (page: Page, name: string) => page.getByRole("region", { name }).getByRole("listitem");

test("the front page sorts Trips into groups, and moves them on as time passes", async ({ signIn, open, clock }) => {
  const ana = await signIn("ana");
  await make(ana, { name: "Tokyo", days: 9 });
  await make(ana, { name: "Bahamas", days: 5, startsOn: "2026-06-10" }); // Ended yesterday.
  await make(ana, { name: "Vermont", days: 2, startsOn: "2025-10-03" });
  await make(ana, { name: "Maine", days: 6, startsOn: "2026-06-12" });
  await make(ana, { name: "Oslo", days: 1, startsOn: "2026-06-16" }); // Starts tomorrow.
  await make(ana, { name: "Mexico City", days: 5, startsOn: "2027-01-06" });
  const page = await open(ana);
  await expect(group(page, "Happening now")).toHaveText([/Maine\s*Day 4 of 6$/]);
  await expect(group(page, "Coming up")).toHaveText([
    /Oslo\s*Starts 16 June, 1 day$/,
    /Mexico City\s*Starts 6 January 2027, 5 days$/,
    /Tokyo\s*No dates yet, 9 days$/,
  ]);
  await expect(group(page, "Finished")).toHaveText([/Bahamas\s*June 2026, 5 days$/, /Vermont\s*October 2025, 2 days$/]);

  await clock.set("2026-06-18T09:00:00Z");
  await page.reload();
  await expect(page.getByRole("region", { name: "Happening now" })).toBeHidden();
  await expect(group(page, "Finished")).toHaveText([/Oslo/, /Maine/, /Bahamas/, /Vermont/]);
});

test("today is the day it is where the browser is", async ({ signIn, open }) => {
  const ana = await signIn("ana");
  await make(ana, { startsOn: "2026-06-15" });
  // It is 09:00 on 15 June in Trips.
  const honolulu = await open(ana, "/", { timezoneId: "Pacific/Honolulu" });
  await expect(group(honolulu, "Coming up")).toHaveText([/Maine/]);
  const auckland = await open(ana, "/", { timezoneId: "Pacific/Auckland" });
  await expect(group(auckland, "Happening now")).toHaveText([/Day 1 of 1$/]);
});

test("making a Trip with only a name opens it", async ({ signIn, open }) => {
  const page = await open(await signIn("ana"));
  await expect(page.getByText("No trips yet")).toBeVisible();
  await button(page, "Plan a trip").click();
  const dialog = page.getByRole("dialog", { name: "Plan a trip" });
  await dialog.getByLabel("Name").fill("Japan, some day");
  await dialog.getByRole("button", { name: "Make this trip" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Japan, some day" })).toBeVisible();
  await expect(page).toHaveTitle("Japan, some day · Trips");
  await expect(dayList(page)).toHaveText([/Day 1/]);
  await page.goBack();
  await expect(group(page, "Coming up")).toHaveText([/Japan, some day\s*No dates yet, 1 day$/]);
  await group(page, "Coming up").getByRole("link").click();
  await expect(page.getByRole("heading", { level: 1, name: "Japan, some day" })).toBeVisible();
});

test("a Trip can be made with its dates, with the keyboard alone", async ({ signIn, open }) => {
  const page = await open(await signIn("ana"));
  await tabTo(page, button(page, "Plan a trip"));
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Name")).toBeFocused();
  await page.keyboard.type("Maine");
  await tabTo(page, page.getByLabel("How many days"));
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("6");
  await page.getByLabel("Starts on").fill("2026-09-12");
  await page.keyboard.press("Enter");
  await expect(dayList(page)).toHaveCount(6);
  await expect(dayList(page).last()).toHaveText(/Day 6\s*Thu 17 Sep/);

  await tabTo(page, button(page, "More for Day 6"));
  await page.keyboard.press("Enter");
  await tabTo(page, button(page, "Remove Day 6"));
  await page.keyboard.press("Enter");
  await expect(dayList(page)).toHaveCount(5);
  // Whoever has no mouse goes on from where they were.
  await expect(page.getByRole("heading", { name: "Day 5" })).toBeFocused();

  await tabTo(page, button(page, "Move the trip"));
  await page.keyboard.press("Enter");
  await page.getByLabel("Starts on").fill("2026-09-14");
  await page.keyboard.press("Enter");
  await expect(dayList(page).first()).toHaveText(/Mon 14 Sep/);
  await expect(button(page, "Move the trip")).toBeFocused();

  await tabTo(page, button(page, "Change the look"));
  await page.keyboard.press("Enter");
  await tabTo(page, page.getByRole("dialog").locator("input:checked").first());
  await page.keyboard.press("ArrowRight");
  await tabTo(page, button(page, "Use this look"));
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(button(page, "Change the look")).toBeFocused();
});

test("Days are added where one wants them, and removed, with touch alone", async ({ signIn, open }) => {
  const ana = await signIn("ana");
  const phone = { hasTouch: true, isMobile: true, viewport: screens["small phone"] };
  const page = await open(ana, await make(ana, { days: 2 }), phone);
  await expect(dayList(page)).toHaveText([/^\s*Day 1\s*$/, /^\s*Day 2\s*$/]);
  await expect(page.getByText("No dates yet")).toBeVisible();

  await button(page, "Set the start date").tap();
  await page.getByLabel("Starts on").fill("2026-09-12");
  await button(page, "Save").tap();
  await expect(dayList(page)).toHaveText([/Day 1\s*Sat 12 Sep/, /Day 2\s*Sun 13 Sep/]);
  await expect(page.getByRole("heading", { name: "Day 1" })).toBeVisible();
  await expect(page.getByText("Saturday 12 September")).toBeVisible();

  await button(page, "Add a day").tap();
  await expect(dayList(page)).toHaveCount(3);
  await button(page, "More for Day 1").tap();
  await button(page, "Add a day before").tap();
  await expect(dayList(page)).toHaveCount(4);
  await button(page, "More for Day 2").tap();
  await button(page, "Add a day after").tap();
  await expect(dayList(page)).toHaveCount(5);
  await expect(dayList(page).last()).toHaveText(/Day 5\s*Wed 16 Sep/);
  for (const left of [4, 3, 2, 1]) {
    await button(page, "More for Day 1").tap();
    await button(page, "Remove Day 1").tap();
    await expect(dayList(page)).toHaveCount(left);
  }
  // The last one stays.
  await button(page, "More for Day 1").tap();
  await expect(button(page, "Add a day after")).toBeVisible();
  await expect(button(page, "Remove Day 1")).toBeHidden();
  await page.keyboard.press("Escape");

  await button(page, "Move the trip").tap();
  await button(page, "No dates").tap();
  await expect(dayList(page)).toHaveText([/^\s*Day 1\s*$/]);
});

test("the Look can be tried on before it is used", async ({ signIn, open }) => {
  const ana = await signIn("ana");
  const address = await make(ana);
  await ana.api.patch(`/api${address}/look`, { data: { colors: "coral", background: "sun" } });
  const page = await open(ana, address);
  const top = page.getByRole("banner").first();
  const [coral, plum, moss] = ["rgb(240, 80, 60)", "rgb(107, 36, 84)", "rgb(63, 122, 75)"];
  await expect(top).toHaveCSS("background-color", coral);

  await button(page, "Change the look").click();
  const dialog = page.getByRole("dialog", { name: "Change the look" });
  const preview = dialog.getByRole("figure", { name: "Preview" }).locator("[data-colors]");
  await expect(dialog.getByRole("radio", { name: "Coral" })).toBeChecked();
  await expect(dialog.getByRole("radio", { name: "Sun and stripe" })).toBeChecked();
  await dialog.getByRole("radio", { name: "Plum" }).check();
  await expect(preview).toHaveAttribute("data-colors", "plum");
  await expect(top).toHaveCSS("background-color", coral);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(top).toHaveCSS("background-color", coral);

  await button(page, "Change the look").click();
  await expect(dialog.getByRole("radio", { name: "Coral" })).toBeChecked();
  await dialog.getByRole("button", { name: "Surprise me" }).click();
  await expect(dialog.getByRole("radio", { name: "Coral" })).not.toBeChecked();
  await expect(dialog.getByRole("radio", { name: "Sun and stripe" })).not.toBeChecked();
  await dialog.getByRole("radio", { name: "Plum" }).check();
  await dialog.getByRole("radio", { name: "Rings" }).check();
  await button(page, "Use this look").click();
  await expect(dialog).toBeHidden();
  await expect(top).toHaveCSS("background-color", plum);

  await button(page, "Change the look").click();
  await dialog.getByRole("radio", { name: "Arches" }).check();
  // Someone else changes the colors meanwhile, and only the half chosen here is sent.
  await ana.api.patch(`/api${address}/look`, { data: { colors: "moss" } });
  // Live changes can bring moss before this is clicked, so only the closed dialog says it is saved.
  await button(page, "Use this look").click();
  await expect(dialog).toBeHidden();
  await expect(top).toHaveCSS("background-color", moss);
  const trip = await (await ana.api.get(`/api${address}`)).json();
  expect(trip.look).toEqual({ colors: "moss", background: "arches" });
});

test("a change that wasn't saved says so, keeps what was typed and can be tried again", async ({ signIn, open }) => {
  const page = await open(await signIn("ana"));
  await button(page, "Plan a trip").click();
  await page.getByLabel("Name").fill("Maine");
  await lose(page, "POST");
  await button(page, "Make this trip").click();
  await expect(page.getByRole("alert")).toContainText("wasn’t saved");
  await expect(page.getByLabel("Name")).toHaveValue("Maine");
  await button(page, "Try again").click();
  await expect(dayList(page)).toHaveCount(1);

  await lose(page, "POST");
  await button(page, "Add a day").click();
  await expect(page.getByRole("alert")).toContainText("wasn’t saved");
  await expect(page.getByRole("alert")).toBeInViewport();
  await button(page, "Try again").click();
  await expect(dayList(page)).toHaveCount(2);
  await expect(page.getByRole("alert")).toBeHidden();
});

test("pages that couldn't load what they show say so, and can try again", async ({ signIn, open }) => {
  const ana = await signIn("ana");
  const address = await make(ana);
  const page = await open(ana, "/signed-out");
  for (const [path, asked, heading] of [
    ["/", "**/api/trips", "Coming up"],
    [address, `**/api${address}`, "Maine"],
  ] as const) {
    await lose(page, "GET", asked);
    await page.goto(path);
    await expect(page.getByRole("alert")).toBeVisible();
    await button(page, "Try again").click();
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
  }
});

test("someone else's Trip looks like one that doesn't exist", async ({ signIn, open }) => {
  const [ana, ben] = [await signIn("ana"), await signIn("ben")];
  const theirs = await make(ana);
  for (const path of [theirs, `${theirs}/plan`, "/trips/1"]) {
    const page = await open(ben, path);
    await expect(page.getByRole("heading"), path).toHaveText("There’s nothing here");
    await expect(page, path).toHaveTitle("Not found · Trips");
  }
  const page = await open(ana, `${theirs}/nothing`);
  await expect(page.getByRole("heading")).toHaveText("There’s nothing here");
});

test("every page of making a Trip fits every screen", async ({ signIn, open }) => {
  const ana = await signIn("ana");
  const longest = "Three weeks through Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch!!";
  const address = await make(ana, { name: longest, days: 12, startsOn: "2026-06-10" });
  await make(ana, { name: "Tokyo" });
  await make(ana, { name: "Vermont", startsOn: "2025-10-03" });
  const page = await open(ana);
  await expect(group(page, "Finished")).toHaveCount(1);
  await fitsEveryScreen(page);
  await button(page, "Plan a trip").click();
  await fitsEveryScreen(page);

  // It is happening now, so it would open on today.
  await page.goto(`${address}/plan`);
  await expect(dayList(page)).toHaveCount(12);
  await fitsEveryScreen(page);
  await button(page, "Move the trip").click();
  await fitsEveryScreen(page);
  await page.keyboard.press("Escape");
  await button(page, "Change the look").click();
  await fitsEveryScreen(page);
});
