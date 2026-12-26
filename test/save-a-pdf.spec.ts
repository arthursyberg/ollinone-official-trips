import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { button } from "./harness/find.ts";
import { expect, lose, test, type Person } from "./harness/index.ts";
import { Maine } from "./harness/journal.ts";
import { contentsOf } from "./harness/pdf.ts";
import { travels } from "./harness/people.ts";
import { towns } from "./harness/route.ts";
import { fitsEveryScreen, screens, tabTo } from "./harness/screens.ts";

const dialog = (page: Page) => page.getByRole("dialog", { name: "Itinerary PDF" });
const numbers = (page: Page) => dialog(page).getByLabel("Include confirmation numbers");

/** A Trip to Maine with a Stop on its third Day and a Booking on its second. */
async function start(owner: Person) {
  const maine = await Maine.start(owner);
  await maine.stop(maine.days[2]!, "Lighthouse");
  const data = { kind: "ticket", name: "Schooner sail", startsOn: "2026-09-13", confirmation: "K7Q2MX" };
  expect((await owner.api.post(`${maine.at}/bookings`, { data })).status()).toBe(201);
  return maine;
}

/** What is in the PDF that the browser saves once `press` is done. */
async function saved(page: Page, press: () => Promise<void>) {
  const [download] = await Promise.all([page.waitForEvent("download"), press()]);
  expect(download.suggestedFilename()).toBe("Maine.pdf");
  const { lines } = await contentsOf(readFileSync(await download.path()));
  await expect(dialog(page)).toBeHidden();
  return lines;
}

test("some Days are saved with touch alone, without the confirmation numbers", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const { page: address } = await start(nora);
  const page = await open(nora, address, { hasTouch: true, isMobile: true, viewport: screens["small phone"] });
  await button(page, "Itinerary PDF").tap();
  await dialog(page).getByRole("radio", { name: "Some days" }).tap();
  // Nothing is picked yet.
  await expect(button(page, "Save the PDF")).toBeDisabled();
  await dialog(page).getByText("Day 2, Sun 13 Sep").tap();
  await dialog(page).getByText("Day 4, Tue 15 Sep").tap();
  await expect(numbers(page)).toBeChecked();
  await numbers(page).tap();
  expect(await saved(page, () => button(page, "Save the PDF").tap())).toEqual([
    "Maine",
    "Days 2 and 4 of 4",
    "Day 2 Sunday 13 September 2026",
    "Any time Schooner sail",
    "Ticket",
    "Day 4 Tuesday 15 September 2026",
    "Nothing planned yet",
  ]);
});

test("the whole Trip is saved with the keyboard alone", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const page = await open(nora, (await start(nora)).page);
  await tabTo(page, button(page, "Itinerary PDF"));
  await page.keyboard.press("Enter");
  await tabTo(page, button(page, "Save the PDF"));
  const lines = await saved(page, () => page.keyboard.press("Enter"));
  expect(lines).toContain("Any time Lighthouse");
  expect(lines).toContain("Confirmation number: K7Q2MX");
  await expect(button(page, "Itinerary PDF")).toBeFocused();
});

test("it says of every kind of Booking what the plan says", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const maine = await Maine.start(nora);
  await travels(nora, maine.at, nora);
  for (const [kind, more] of Object.entries({
    flight: { town: towns.chicago, endTown: towns.portland, endsOn: "2026-09-12" },
    train: { town: towns.portland, endTown: towns.camden, endsOn: "2026-09-13" },
    // Without a Town, so that the only small words are about the Booking itself.
    stay: { endsOn: "2026-09-15" },
    car: { endsOn: "2026-09-14" },
    restaurant: {},
    ticket: {},
  })) {
    const data = {
      kind,
      name: `Some ${kind}`,
      startsOn: "2026-09-12",
      startTime: "08:00",
      travelers: [nora.id],
      ...more,
    };
    expect((await nora.api.post(`${maine.at}/bookings`, { data })).status(), kind).toBe(201);
  }
  const page = await open(nora, `${maine.page}/plan`);
  const rows = page.locator(".booking");
  // Two of each with an end, two nights, and two without an end.
  await expect(rows).toHaveCount(4 * 2 + 2 + 2);
  const plan = await rows.evaluateAll((rows) =>
    rows.map((row) => ({
      title: `${row.querySelector(".time")!.textContent!.trim()} ${row.querySelector("h3")!.textContent!.trim()}`,
      details: row.querySelector(".quiet")?.textContent!.trim(),
    })),
  );
  await button(page, "Itinerary PDF").click();
  const lines = await saved(page, () => button(page, "Save the PDF").click());
  expect(lines.filter((line) => line.includes("Some "))).toEqual(plan.map(({ title }) => title));
  const details = plan.flatMap(({ details }) => details ?? []);
  expect(lines.filter((line) => details.includes(line))).toEqual(details);
});

test("a Viewer saves it too, and isn't asked about numbers they can't see", async ({ signIn, open }) => {
  const [nora, june] = [await signIn("Nora"), await signIn("June")];
  const maine = await start(nora);
  await maine.share(june, "viewer");
  const page = await open(june, maine.page);
  await button(page, "Itinerary PDF").click();
  await expect(button(page, "Save the PDF")).toBeVisible();
  await expect(numbers(page)).toBeHidden();
  const lines = await saved(page, () => button(page, "Save the PDF").click());
  expect(lines).toContain("Any time Schooner sail");
  expect(lines.join()).not.toContain("K7Q2MX");
});

test("a PDF that couldn't be made says so, and can be tried again", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const page = await open(nora, (await start(nora)).page);
  await button(page, "Itinerary PDF").click();
  await lose(page, "GET", /itinerary\.pdf/);
  await button(page, "Save the PDF").click();
  await expect(dialog(page).getByRole("alert")).toContainText("The PDF couldn’t be made.");
  expect(await saved(page, () => button(page, "Try again").click())).toContain("Any time Lighthouse");
});

test("its dialog fits every screen", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const page = await open(nora, (await start(nora)).page);
  await button(page, "Itinerary PDF").click();
  await dialog(page).getByRole("radio", { name: "Some days" }).click();
  await dialog(page).getByLabel("Day 3, Mon 14 Sep").check();
  await fitsEveryScreen(page);
});
