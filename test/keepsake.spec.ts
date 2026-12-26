import type { Locator, Page } from "@playwright/test";
import { expect, test, type Person } from "./harness/index.ts";
import { Maine, photo } from "./harness/journal.ts";
import { towns } from "./harness/route.ts";
import { fitsEveryScreen, screens, tabTo } from "./harness/screens.ts";

const phone = { hasTouch: true, isMobile: true, viewport: screens["small phone"] };

const button = (within: Page | Locator, name: string | RegExp) =>
  within.getByRole("button", { name, exact: typeof name === "string" });
const title = (page: Page) => page.getByRole("heading", { level: 1 });
const tabs = (page: Page) => page.getByRole("navigation", { name: "Maine" }).getByRole("link");
const day = (page: Page, number: number) => page.getByRole("region", { name: `Day ${number}`, exact: true });
const dialog = (page: Page) => page.getByRole("dialog");
/** The photos in the letters, by the ids of their entries, from left to right. */
const inLetters = (page: Page, within: Locator = title(page)) =>
  within
    .locator("image")
    .evaluateAll((images) => images.map((image) => /photos\/([^/]+)/.exec(image.getAttribute("href")!)![1]));

/** After a Trip to Portland, Bristol and Camden in September, which Nora and Theo took. */
async function visited(nora: Person, theo: Person) {
  const maine = await Maine.start(nora);
  await maine.share(theo, "editor");
  for (const { id } of [nora, theo])
    expect((await nora.api.put(`${maine.at}/travelers/${id}`, { data: { traveling: true } })).status()).toBe(204);
  const [one, two, three] = maine.days as [string, string, string];
  await maine.stop(one, "Portland Head Light", { town: towns.portland });
  const pemaquid = await maine.stop(two, "Pemaquid Point", { town: towns.bristol });
  await maine.stop(three, "Schooner sail", { town: towns.camden });
  const booking = {
    ...{ kind: "stay", name: "Harbor inn", startsOn: "2026-09-12", startTime: "15:00", endsOn: "2026-09-14" },
    ...{ address: "18 Main St, Camden, ME 04843", confirmation: "HB4419" },
  };
  expect((await nora.api.post(`${maine.at}/bookings`, { data: booking })).status()).toBe(201);
  return { maine, pemaquid };
}

test("a Trip opens as its Keepsake from the day after its last Day", async ({ signIn, open, clock }) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const { maine, pemaquid } = await visited(nora, theo);
  await maine.note(theo, maine.days[1]!, "The gift shop sells a lighthouse shaped like a pepper mill.", pemaquid);
  // Still the evening of the last Day in Camden.
  await clock.set("2026-09-16T03:59:00Z");
  const page = await open(nora, maine.page);
  await expect(title(page)).toHaveAccessibleName("Today in Camden");
  await expect(tabs(page).filter({ hasText: "Keepsake" })).toBeHidden();

  await clock.set("2026-09-16T04:00:00Z");
  await page.goto(maine.page);
  await expect(title(page)).toHaveAccessibleName("Greetings from Maine");
  await expect(tabs(page)).toHaveText([/Keepsake/, /Plan/, /Bookings/, /Map/, /Postcards/, /Journal/]);
  await expect(tabs(page).first()).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "Four days in September with Nora and Theo" })).toBeVisible();
  await expect(page.getByRole("img", { name: "Map of the route through Portland, Camden and Bristol" })).toBeVisible();
  await expect(day(page, 1)).toContainText(/Saturday 12 September, Portland and Camden\s*Portland Head Light/);
  await expect(day(page, 2)).toContainText(/Pemaquid Point.*pepper mill\.\s*Theo, at Pemaquid Point/s);
  // Nothing happened on the last one that anyone wrote down.
  await expect(day(page, 4)).toBeHidden();

  // A Trip that is still to come has none, whatever its address says.
  await nora.api.put(`${maine.at}/start`, { data: { startsOn: "2027-09-12" } });
  await page.goto(`${maine.page}/keepsake`);
  await expect(page.getByText("This trip isn’t over yet")).toBeVisible();
  await page.goto(maine.page);
  await expect(title(page)).toHaveAccessibleName("Maine");
});

test("skipped Stops are hidden unless they have Journal entries, and Bookings are folded away", async ({
  signIn,
  open,
  clock,
}) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const { maine, pemaquid } = await visited(nora, theo);
  const museum = await maine.stop(maine.days[1]!, "Maritime museum", { town: towns.bristol });
  const zoo = await maine.stop(maine.days[3]!, "Zoo");
  for (const stop of [pemaquid, museum, zoo])
    expect((await nora.api.patch(`${maine.at}/stops/${stop}`, { data: { skipped: true } })).status()).toBe(204);
  const note = await maine.note(theo, maine.days[1]!, "Closed! We looked at it through the fence.", pemaquid);
  await clock.set("2026-10-01T12:00:00Z");
  const page = await open(theo, maine.page);
  await expect(day(page, 2)).toContainText(/Pemaquid Point\s*\(skipped\).*Closed!/s);
  await expect(page.getByText("Maritime museum")).toBeHidden();
  await expect(page.getByText("Zoo")).toBeHidden();
  await expect(day(page, 4)).toBeHidden();
  // Once nobody wrote about it, it didn't happen.
  expect(await maine.remove(theo, note)).toBe(204);
  await expect(page.getByText("Pemaquid Point (skipped)")).toBeHidden();
  await expect(day(page, 2)).toBeHidden();

  const inn = page.getByRole("link", { name: "Harbor inn" });
  await expect(inn).toBeHidden();
  await tabTo(page, page.locator("summary", { hasText: "One booking" }));
  await page.keyboard.press("Enter");
  await expect(inn).toBeVisible();
  await inn.click();
  await expect(page.getByRole("article", { name: "Harbor inn" })).toContainText("HB4419");
});

test("the photos in the letters are chosen with touch alone, and one that is removed leaves no hole", async ({
  signIn,
  open,
  clock,
}) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const { maine } = await visited(nora, theo);
  const ids: string[] = [];
  for (const [i, text] of ["Lighthouse", "Harbor", "Sails"].entries())
    ids.push(await maine.photo(nora, maine.days[i]!, { text }, photo("first-day.jpg")));
  const [lighthouse, harbor, sails] = ids as [string, string, string];
  await clock.set("2026-10-01T12:00:00Z");
  const page = await open(theo, maine.page, phone);
  // They take turns through the five letters.
  await expect.poll(() => inLetters(page)).toEqual([lighthouse, harbor, sails, lighthouse, harbor]);

  await button(page, "Choose the photos").tap();
  const pick = (name: string) => dialog(page).getByRole("checkbox", { name });
  const card = dialog(page).getByRole("figure", { name: "Preview" });
  await expect(pick("Harbor")).toBeChecked();
  for (const name of ["Lighthouse", "Harbor", "Sails"]) await pick(name).tap();
  await pick("Sails").tap();
  await pick("Lighthouse").tap();
  await expect.poll(() => inLetters(page, card)).toEqual([sails, lighthouse, sails, lighthouse, sails]);
  await button(dialog(page), "Use these photos").tap();
  await expect(dialog(page)).toBeHidden();
  await expect.poll(() => inLetters(page)).toEqual([sails, lighthouse, sails, lighthouse, sails]);

  // Its author removes one, on another device. The other one now runs across the whole name.
  expect(await maine.remove(nora, sails)).toBe(204);
  await expect.poll(() => inLetters(page)).toEqual([lighthouse]);
  await button(page, "Choose the photos").tap();
  await button(dialog(page), "Let Trips choose").tap();
  await expect(dialog(page)).toBeHidden();
  await expect.poll(() => inLetters(page)).toEqual([lighthouse, harbor, lighthouse, harbor, lighthouse]);
  // It is the same in the header of every tab, and in the list.
  await tabs(page).filter({ hasText: "Plan" }).tap();
  await expect(title(page)).toHaveAccessibleName("Maine");
  await expect.poll(() => inLetters(page)).toHaveLength(5);
  await page.goto("/");
  await expect.poll(() => inLetters(page, page.getByRole("listitem"))).toHaveLength(5);
});

test("the letters take no more photos than there are letters", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const maine = await Maine.start(nora, { name: "Oz", startsOn: null });
  for (const text of ["One", "Two", "Three"]) await maine.photo(nora, maine.days[0]!, { text });
  // A Trip without dates is never over, so the Journal has the button too.
  const page = await open(nora, `${maine.page}/journal`);
  await tabTo(page, button(page, "Choose the photos"));
  await page.keyboard.press("Enter");
  const pick = (name: string) => dialog(page).getByRole("checkbox", { name });
  await expect(dialog(page).getByRole("checkbox", { checked: true })).toHaveCount(2);
  await expect(dialog(page).getByRole("checkbox", { disabled: true })).toHaveCount(1);
  await expect(dialog(page).getByRole("status")).toContainText("Every letter has a photo");
  const taken = dialog(page).getByRole("checkbox", { checked: true });
  for (let i = 0; i < 2; i++) {
    await taken.first().focus();
    await page.keyboard.press("Space");
  }
  for (const name of ["Three", "One"]) {
    await tabTo(page, pick(name));
    await page.keyboard.press("Space");
  }
  await expect(pick("Two")).toBeDisabled();
  await tabTo(page, button(dialog(page), "Use these photos"));
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeHidden();
  const { letters } = await (await nora.api.get(maine.at)).json();
  const texts = Object.fromEntries((await maine.journal(nora)).map(({ id, text }) => [id, text]));
  expect(letters.photos.map((id: string) => texts[id])).toEqual(["Three", "One"]);
});

test("everything can still be changed, by whoever may, and a Viewer only looks", async ({ signIn, open, clock }) => {
  const [nora, theo, vera] = [await signIn("Nora"), await signIn("Theo"), await signIn("Vera")];
  const { maine } = await visited(nora, theo);
  await maine.share(vera, "viewer");
  await maine.note(theo, maine.days[0]!, "Eleven lighthouses");
  await maine.photo(theo, maine.days[0]!, { text: "Lighthouse" });
  await clock.set("2026-10-01T12:00:00Z");
  const viewer = await open(vera, maine.page);
  await expect(viewer.getByText("Eleven lighthouses")).toBeVisible();
  await expect(viewer.getByRole("heading", { name: "Four days in September", exact: true })).toBeVisible();
  await expect(viewer.getByRole("main").getByRole("button")).toHaveText([
    ...[/^Postcard from/, /^Postcard from/, /^Postcard from/],
    ...[/Open large/, "Itinerary PDF"],
  ]);

  const page = await open(nora, maine.page);
  await button(page, "Add a note").click();
  await dialog(page).getByLabel("Note").fill("Two were water towers");
  await button(dialog(page), "Add it").click();
  await expect(day(page, 1)).toContainText("Two were water towers");
  await expect(viewer.getByText("Two were water towers")).toBeVisible();
  await button(viewer, "Itinerary PDF").click();
  await expect(dialog(viewer).getByRole("heading", { name: "Itinerary PDF" })).toBeVisible();
  await viewer.keyboard.press("Escape");
  await button(page, "Change the look").click();
  await dialog(page).getByRole("radio", { name: "Plum" }).check({ force: true });
  await button(dialog(page), "Use this look").click();
  await expect(viewer.locator("html")).toHaveAttribute("data-colors", "plum");
  await button(page, "More for this trip").click();
  await button(page, "Rename this trip").click();
  await dialog(page).getByLabel("Name").fill("Lighthouses");
  await button(dialog(page), "Save").click();
  await expect(title(viewer)).toHaveAccessibleName("Greetings from Lighthouses");
  await page
    .getByLabel("Photos", { exact: true })
    .setInputFiles({ name: "Harbor.jpg", mimeType: "image/jpeg", buffer: photo("plain.jpg") });
  await expect(page).toHaveURL(`${maine.page}/journal`);
});

test("a note being written on the Keepsake stays when the Trip turns out not to be over", async ({
  signIn,
  open,
  clock,
}) => {
  const nora = await signIn("Nora");
  const maine = await Maine.start(nora);
  await clock.set("2026-10-01T12:00:00Z");
  const page = await open(nora, maine.page);
  await button(page, "Add a note").click();
  await dialog(page).getByLabel("Note").fill("Eleven lighthouses");
  // On another device.
  await nora.api.put(`${maine.at}/start`, { data: { startsOn: null } });
  await expect(title(page)).toHaveAccessibleName("Maine");
  await expect(dialog(page).getByLabel("Note")).toHaveValue("Eleven lighthouses");
  await button(dialog(page), "Add it").click();
  await expect(dialog(page)).toBeHidden();
  expect(await maine.journal(nora)).toMatchObject([{ text: "Eleven lighthouses" }]);
  await expect(page.getByText("This trip isn’t over yet")).toBeVisible();
});

test("the Owner moves someone else's entry to another Day, with the keyboard alone", async ({ signIn, open }) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const maine = await Maine.start(nora);
  await maine.share(theo, "editor");
  await maine.stop(maine.days[2]!, "Pemaquid Point");
  await maine.note(theo, maine.days[0]!, "Pepper mill");
  await maine.unshare(theo);
  const page = await open(nora, `${maine.page}/journal`);
  const press = async (name: string) => {
    await tabTo(page, button(page, name));
    await page.keyboard.press("Enter");
  };
  await press("More for the note by Removed user");
  await press("Move to another day");
  await expect(dialog(page).getByText("Pepper mill")).toBeVisible();
  await dialog(page).getByLabel("Day").selectOption("Day 3, Mon 14 Sep");
  await dialog(page).getByLabel("Stop").selectOption("Pemaquid Point");
  await press("Move it");
  await expect(day(page, 3)).toContainText(/Pepper mill\s*Removed user, at Pemaquid Point/);
  await expect(day(page, 1)).toBeHidden();
});

test("the Keepsake looks finished on every screen, with many photos, one and none, in any Look", async ({
  signIn,
  open,
  clock,
}) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const { maine } = await visited(nora, theo);
  await clock.set("2026-10-01T12:00:00Z");
  const page = await open(nora, maine.page);
  await expect(title(page).locator("svg")).toBeVisible();
  expect(await inLetters(page)).toEqual([]);
  await fitsEveryScreen(page);

  await maine.note(theo, maine.days[0]!, `${"x".repeat(200)} and so on`);
  await maine.photo(nora, maine.days[0]!, { text: "Lighthouse" });
  await expect.poll(() => inLetters(page)).toHaveLength(1);
  await page.locator("summary").click();
  await fitsEveryScreen(page);

  for (let i = 0; i < 6; i++) await maine.photo(nora, maine.days[i % 3]!, {}, photo("first-day.jpg"));
  await nora.api.patch(maine.at, { data: { name: { was: "Maine", now: "Llanfairpwllgwyngyll and Ynys Môn" } } });
  await nora.api.patch(`${maine.at}/look`, { data: { colors: "lagoon", background: "rays" } });
  await expect(page.locator("html")).toHaveAttribute("data-colors", "lagoon");
  await expect.poll(() => inLetters(page)).not.toHaveLength(1);
  await fitsEveryScreen(page);
  await button(page, "Choose the photos").click();
  await expect(dialog(page).getByRole("checkbox")).toHaveCount(7);
  await fitsEveryScreen(page);

  // Nothing was ever written down.
  const empty = await Maine.start(nora, { name: "Bath", days: 1 });
  await page.goto(empty.page);
  await expect(page.getByRole("heading", { name: "One day in September" })).toBeVisible();
  await fitsEveryScreen(page);
});
