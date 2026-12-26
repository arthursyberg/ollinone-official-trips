import type { Locator, Page } from "@playwright/test";
import { expect, lose, loseAnswer, test } from "./harness/index.ts";
import { Maine, photo } from "./harness/journal.ts";
import { fontsOf, pictureOf, standInPhotos } from "./harness/pictures.ts";
import { AFTER, coast, postcards, writeCard } from "./harness/postcards.ts";
import { towns } from "./harness/route.ts";
import { fitsEveryScreen, screens, settled, tabTo } from "./harness/screens.ts";

const phone = { hasTouch: true, isMobile: true, viewport: screens["small phone"] };
const FOURTH_DAY = "2026-09-15T16:00:00Z";

const button = (within: Page | Locator, name: string | RegExp) =>
  within.getByRole("button", { name, exact: typeof name === "string" });
const card = (page: Page, town: string, from = "") =>
  button(page, `Postcard from ${town}${from ? `, from ${from}` : ""}`);
const viewer = (page: Page) => page.getByRole("dialog", { name: /^Postcard from/ });
const form = (page: Page) => page.getByRole("dialog", { name: /^(A|Your) postcard from/ });
const cards = (page: Page) => page.getByRole("button", { name: /^Postcard from/ });
const pick = (page: Page, ...names: string[]) =>
  form(page)
    .getByLabel("New photos", { exact: true })
    .setInputFiles(names.map((name) => ({ name, mimeType: "image/jpeg", buffer: photo(name) })));

test("a card is turned over, written, changed and removed with touch alone", async ({ signIn, open, clock }) => {
  const nora = await signIn("Nora");
  const maine = await coast(nora);
  await clock.set(FOURTH_DAY);
  const page = await open(nora, maine.page, phone);
  // The one on top leads to those of every Trip.
  await expect(page.getByRole("link", { name: "Postcards" })).toHaveCount(2);
  await page.getByRole("link", { name: "Postcards" }).last().tap();
  await expect(cards(page)).toHaveText([/Portland/, /Bristol/, /Camden/]);

  await card(page, "Camden").tap();
  await expect(viewer(page).getByText("Greetings from Camden")).toBeVisible();
  await viewer(page).locator(".postcard").tap();
  await expect(viewer(page).getByText("Postmark: Camden, 14 September 2026, two days there.")).toBeVisible();
  await expect(viewer(page).getByText("Greetings from Camden")).toBeHidden();

  await button(viewer(page), "Write this postcard").tap();
  await form(page).getByLabel("Message").fill("Eleven sails came round the point at once.");
  await form(page).getByLabel("To", { exact: true }).fill("Theo\nThe kitchen fridge");
  await expect(form(page)).toContainText("Trips sends it to nobody.");
  await button(form(page), "Save").tap();
  await expect(form(page)).toBeHidden();
  await expect(viewer(page).getByText("Eleven sails came round the point at once.")).toBeVisible();
  await expect(viewer(page).getByText("The kitchen fridge")).toBeVisible();
  await expect(viewer(page)).toContainText("Camden, from Nora, days 3 and 4");

  await button(viewer(page), "Edit").tap();
  await form(page).getByLabel("Message").fill("Pie count so far: four.");
  await button(form(page), "Save").tap();
  await expect(viewer(page).getByText("Pie count so far: four.")).toBeVisible();

  await button(viewer(page), "Remove").tap();
  const asks = page.getByRole("dialog", { name: "Remove this postcard?" });
  await button(asks, "Remove it").tap();
  await expect(asks).toBeHidden();
  // The untouched one is back, and open.
  await expect(button(viewer(page), "Write this postcard")).toBeVisible();
  await expect(viewer(page).getByText("Pie count so far: four.")).toHaveCount(0);
  await button(viewer(page), "Close").tap();
  await expect(cards(page)).toHaveCount(3);
});

test("cards are opened, turned, stepped through and written with the keyboard alone", async ({
  signIn,
  open,
  clock,
}) => {
  const nora = await signIn("Nora");
  const maine = await coast(nora);
  await clock.set(AFTER);
  const page = await open(nora, `${maine.page}/postcards`);
  await tabTo(page, card(page, "Portland"));
  await page.keyboard.press("Enter");
  await tabTo(page, button(viewer(page), "Turn it over"));
  await page.keyboard.press("Enter");
  await expect(viewer(page).getByText(/^Postmark: Portland/)).toBeVisible();
  await page.keyboard.press("ArrowRight");
  // Another card shows its front first.
  await expect(viewer(page).getByText("Greetings from Bristol")).toBeVisible();
  await tabTo(page, button(viewer(page), "Write this postcard"));
  await page.keyboard.press("Enter");
  await tabTo(page, form(page).getByLabel("Message"));
  await page.keyboard.type("A lighthouse");
  // Keys that move the cursor don't turn to the next card.
  await page.keyboard.press("ArrowLeft");
  await tabTo(page, button(form(page), "Save"));
  await page.keyboard.press("Enter");
  await expect(form(page)).toBeHidden();
  await expect(viewer(page)).toContainText("Bristol, from Nora");
  await page.keyboard.press("Escape");
  await expect(viewer(page)).toBeHidden();
  await expect(card(page, "Bristol", "Nora")).toBeFocused();
});

test("the card turns at once for those who prefer less motion", async ({ signIn, open, clock }) => {
  const nora = await signIn("Nora");
  const maine = await coast(nora);
  await clock.set(AFTER);
  /** For how long something moves after the card is turned. */
  const turning = async (page: Page) => {
    await card(page, "Portland").click();
    await settled(page);
    await button(viewer(page), "Turn it over").click();
    return page.evaluate(() =>
      Math.max(0, ...document.getAnimations().map(({ effect }) => Number(effect?.getComputedTiming().duration))),
    );
  };
  const page = await open(nora, `${maine.page}/postcards`, { reducedMotion: "no-preference" });
  expect(await turning(page)).toBeGreaterThan(300);
  const calm = await open(nora, `${maine.page}/postcards`, { reducedMotion: "reduce" });
  expect(await turning(calm)).toBeLessThan(20);
  await expect(calm.getByText(/^Postmark: Portland/)).toBeVisible();
});

test("one photo fills the card, several fill the letters, and none leaves the letters plain", async ({
  signIn,
  open,
  clock,
}) => {
  const nora = await signIn("Nora");
  const maine = await coast(nora);
  const sails = await maine.photo(nora, maine.days[2]!, { text: "Sails on the bay" });
  for (let i = 0; i < 2; i++) await maine.photo(nora, maine.days[1]!, { town: towns.bristol });
  await clock.set(AFTER);
  const page = await open(nora, `${maine.page}/postcards`, { reducedMotion: "reduce" });
  await standInPhotos(page);
  await page.reload();
  const images = (town: string) => card(page, town).locator("img, image");
  await expect(card(page, "Camden").locator("img")).toHaveAttribute("src", new RegExp(`${sails}/small$`));
  await expect(images("Camden")).toHaveCount(1);
  await expect(card(page, "Bristol").locator("img")).toHaveCount(0);
  expect(await images("Bristol").count()).toBeGreaterThan(1);
  await expect(images("Portland")).toHaveCount(0);

  // What the photo shows is there for those who can't see it.
  await card(page, "Camden").click();
  await expect(viewer(page).getByText("The photos show: Sails on the bay")).toBeVisible();
});

test("photos to choose from start with those that Trips would take", async ({ signIn, open, clock }) => {
  const nora = await signIn("Nora");
  const maine = await coast(nora);
  const [, , three, four] = maine.days as [string, string, string, string];
  await maine.stop(three, "Sea glass", { town: towns.stonington });
  // Day 3 has two Towns, so nobody can tell where this one was taken.
  await maine.photo(nora, three, { text: "A gull" });
  await maine.photo(nora, four, { text: "Pie", town: towns.camden });
  await clock.set(AFTER);
  const page = await open(nora, `${maine.page}/postcards`);
  await card(page, "Camden").click();
  await button(viewer(page), "Write this postcard").click();
  await expect(form(page).getByRole("checkbox")).toHaveCount(2);
  await expect(form(page).getByRole("checkbox").first()).toHaveAccessibleName(/Pie/);
  await expect(form(page).getByRole("checkbox").first()).toBeChecked();
  await expect(form(page).getByRole("checkbox").last()).not.toBeChecked();
});

test("a photo that is added on a card joins the Journal", async ({ signIn, open, clock }) => {
  const nora = await signIn("Nora");
  const maine = await coast(nora);
  const old = await maine.photo(nora, maine.days[0]!);
  await clock.set(AFTER);
  const page = await open(nora, `${maine.page}/postcards`);
  await page.getByRole("button", { name: "Add a photo to the postcard from Camden" }).click();
  await expect(form(page)).toContainText("It goes in the journal too.");
  await pick(page, "no-location.png");
  await expect(form(page).getByRole("checkbox", { checked: true })).toHaveCount(1, { timeout: 15_000 });
  // It is in the Journal already, on the Day it was taken, or else the first in this Town.
  const added = (await maine.journal(nora)).find(({ id }) => id !== old)!;
  expect(added.town?.name).toBe("Camden");
  expect(added.day).toBe(maine.days[2]);
  await button(form(page), "Save").click();
  await expect(form(page)).toBeHidden();
  const camden = (await postcards(maine, nora)).find(({ town }) => town.name === "Camden")!;
  expect(camden).toMatchObject({ author: "Nora", photos: [added.id] });
});

test("a photo that didn't make it can be sent again", async ({ signIn, open, clock }) => {
  const nora = await signIn("Nora");
  const maine = await coast(nora);
  await clock.set(AFTER);
  const page = await open(nora, `${maine.page}/postcards`);
  await page.getByRole("button", { name: "Add a photo to the postcard from Camden" }).click();
  await lose(page, "POST", "**/photos");
  await pick(page, "plain.jpg");
  await expect(form(page).getByRole("alert")).toContainText("The photo didn’t make it.", { timeout: 15_000 });
  await button(form(page), "Try again").click();
  await expect(form(page).getByRole("checkbox", { checked: true })).toHaveCount(1, { timeout: 15_000 });
  await expect(form(page).getByRole("alert")).toHaveCount(0);
  expect(await maine.journal(nora)).toHaveLength(1);
});

test("a card whose answer was lost is saved once, and nothing typed is lost", async ({ signIn, open, clock }) => {
  const nora = await signIn("Nora");
  const maine = await coast(nora);
  await clock.set(AFTER);
  const page = await open(nora, `${maine.page}/postcards`);
  await card(page, "Camden").click();
  await button(viewer(page), "Write this postcard").click();
  await form(page).getByLabel("Message").fill("Pie");
  await loseAnswer(page, "POST", "**/postcards");
  await button(form(page), "Save").click();
  await expect(form(page).getByRole("alert")).toBeVisible();
  await expect(form(page).getByLabel("Message")).toHaveValue("Pie");
  await button(form(page), "Save").click();
  await expect(form(page)).toBeHidden();
  expect((await postcards(maine, nora)).filter(({ town }) => town.name === "Camden")).toHaveLength(1);
});

test("only the author changes a card, the Owner removes it too, and a Viewer only looks", async ({
  signIn,
  open,
  clock,
}) => {
  const [nora, theo, mia] = [await signIn("Nora"), await signIn("Theo"), await signIn("Mia")];
  const maine = await coast(nora);
  await maine.share(theo, "editor");
  await maine.share(mia, "viewer");
  await writeCard(maine, theo, { message: "Pie" });
  await writeCard(maine, nora, { town: towns.bristol, message: "Fog" });
  await clock.set(AFTER);
  const can = async (person: typeof nora, town: string, from: string) => {
    const page = await open(person, `${maine.page}/postcards`);
    await card(page, town, from).click();
    await expect(button(viewer(page), "Turn it over")).toBeVisible();
    const names = await viewer(page).getByRole("button").allInnerTexts();
    return names.filter((name) => name.trim() && name !== "Turn it over");
  };
  expect(await can(nora, "Camden", "Theo")).toEqual(["Write your own", "Remove"]);
  expect(await can(theo, "Camden", "Theo")).toEqual(["Edit", "Write another", "Remove"]);
  expect(await can(theo, "Bristol", "Nora")).toEqual(["Write your own"]);
  expect(await can(mia, "Camden", "Theo")).toEqual([]);
  const page = await open(mia, `${maine.page}/postcards`);
  await expect(card(page, "Portland")).toBeVisible();
  await expect(page.getByRole("button", { name: /Add a photo/ })).toHaveCount(0);
});

test("others see a card at once, and two who write the untouched one each get theirs", async ({
  signIn,
  open,
  clock,
}) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const maine = await coast(nora);
  await maine.share(theo, "editor");
  await clock.set(AFTER);
  const page = await open(nora, `${maine.page}/postcards`);
  await card(page, "Camden").click();
  await button(viewer(page), "Write this postcard").click();
  await form(page).getByLabel("Message").fill("Sails");
  await writeCard(maine, theo, { message: "Pie" });
  // The card behind the form is Theo's now, and Nora's words stay.
  await expect(viewer(page)).toContainText("from Theo");
  await expect(form(page).getByLabel("Message")).toHaveValue("Sails");
  await button(form(page), "Save").click();
  await expect(form(page)).toBeHidden();
  await expect(viewer(page)).toContainText("from Nora");
  await button(viewer(page), "Close").click();
  await expect(card(page, "Camden", "Theo")).toBeVisible();
  await expect(card(page, "Camden", "Nora")).toBeVisible();
});

test("whoever saves a message second sees both versions, and a removed card can be added again", async ({
  signIn,
  open,
  clock,
}) => {
  const nora = await signIn("Nora");
  const maine = await coast(nora);
  const id = await writeCard(maine, nora, { message: "Pie" });
  await clock.set(AFTER);
  const page = await open(nora, `${maine.page}/postcards`);
  await card(page, "Camden", "Nora").click();
  await button(viewer(page), "Edit").click();
  await form(page).getByLabel("Message").fill("Two pies");
  // From another device.
  const other = await nora.api.patch(`${maine.at}/postcards/${id}`, { data: { message: { was: "Pie", now: "Cake" } } });
  expect(other.status()).toBe(204);
  await button(form(page), "Save").click();
  await expect(form(page)).toContainText("Cake");
  await form(page).getByText("Two pies").click();
  await button(form(page), "Keep this").click();
  await expect(form(page)).toBeHidden();
  expect((await postcards(maine, nora)).find((card) => card.id === id)!.message).toBe("Two pies");

  await button(viewer(page), "Edit").click();
  await form(page).getByLabel("Message").fill("Three pies");
  await nora.api.delete(`${maine.at}/postcards/${id}`);
  await expect(form(page).getByRole("alert")).toContainText("Someone removed this postcard.");
  await button(form(page), "Add it again").click();
  await expect(form(page)).toBeHidden();
  await expect(card(page, "Camden", "Nora")).toBeAttached();
  await expect(viewer(page)).toContainText("Three pies");
});

test("today has a button for the postcard of the Town it is spent in", async ({ signIn, open, clock }) => {
  const [nora, theo, mia] = [await signIn("Nora"), await signIn("Theo"), await signIn("Mia")];
  const maine = await coast(nora);
  await maine.share(theo, "editor");
  await maine.share(mia, "viewer");
  await clock.set(FOURTH_DAY);
  const page = await open(nora, maine.page, phone);
  await button(page, "Write Camden’s postcard").tap();
  await form(page).getByLabel("Message").fill("Pie");
  await button(form(page), "Save").tap();
  await expect(page.getByText("Your postcard is ready.")).toBeVisible();
  // Hers is changed from here on, and Theo gets one of his own.
  await button(page, "Change Camden’s postcard").tap();
  await expect(form(page).getByLabel("Message")).toHaveValue("Pie");
  const his = await open(theo, maine.page);
  await button(his, "Write Camden’s postcard").click();
  await expect(form(his).getByLabel("Message")).toHaveValue("");
  const hers = await open(mia, maine.page);
  await expect(hers.getByRole("heading", { name: /Day 4/ })).toBeVisible();
  await expect(hers.getByRole("button", { name: /postcard/ })).toHaveCount(0);
});

test("a Town's card appears at midnight of its first Day, on a page that is open", async ({ signIn, open, clock }) => {
  const nora = await signIn("Nora");
  const maine = await coast(nora);
  await clock.set("2026-09-12T18:00:00Z");
  const page = await open(nora, `${maine.page}/postcards`);
  await expect(cards(page)).toHaveCount(1);
  await clock.set("2026-09-13T04:00:30Z");
  await page.clock.setFixedTime("2026-09-13T04:00:30Z");
  await page.evaluate(() => dispatchEvent(new Event("focus")));
  await expect(card(page, "Bristol")).toBeVisible({ timeout: 20_000 });
});

test("the Keepsake has the Postcards on top", async ({ signIn, open, clock }) => {
  const nora = await signIn("Nora");
  const maine = await coast(nora);
  await maine.photo(nora, maine.days[2]!);
  await clock.set(AFTER);
  const page = await open(nora, maine.page);
  const shelf = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Three towns, three postcards" }) });
  await expect(shelf.getByRole("listitem")).toHaveText([
    /Day 1\s*Add a photo/,
    /Day 2\s*Add a photo/,
    /Days 3 and 4\s*$/,
  ]);
  await card(page, "Camden").click();
  await expect(viewer(page)).toBeVisible();
});

test("all Postcards are on a page of their own, by Trip, and each Trip is a step away", async ({
  signIn,
  open,
  clock,
}) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const maine = await coast(nora);
  await maine.share(theo, "viewer");
  const bahamas = await coast(nora, { name: "Bahamas", startsOn: "2026-02-01" });
  await writeCard(bahamas, nora, { message: "Rum" });
  await writeCard(maine, nora, { message: "Pie" });
  await clock.set(AFTER);
  const page = await open(nora, "/");
  await page.getByRole("link", { name: "Postcards" }).click();
  await expect(page.getByRole("heading", { level: 2 })).toHaveText(["Maine, September 2026", "Bahamas, February 2026"]);
  await expect(page.getByRole("listitem")).toHaveText([
    /Portland, no photos yet/,
    /Bristol, no photos yet/,
    /Camden, from Nora/,
    /Portland, no photos yet/,
    /Bristol, no photos yet/,
    /Camden, from Nora/,
  ]);
  await cards(page).last().click();
  await button(viewer(page), "Turn it over").click();
  await expect(viewer(page).getByText("Rum")).toBeVisible();
  await expect(button(viewer(page), "Edit")).toHaveCount(0);
  await viewer(page).getByRole("link", { name: "Go to Bahamas" }).click();
  await expect(page).toHaveURL(new RegExp(`${bahamas.page}/postcards$`));

  const his = await open(theo, "/postcards");
  await expect(his.getByRole("heading", { level: 2 })).toHaveText(["Maine, September 2026"]);
  const mia = await open(await signIn("Mia"), "/postcards");
  await expect(mia.getByText("No postcards yet")).toBeVisible();
});

test("with many Postcards, only those near the screen are drawn and load their photos", async ({
  signIn,
  open,
  clock,
}) => {
  const nora = await signIn("Nora");
  for (let i = 0; i < 6; i++) {
    const trip = await coast(nora, { name: `Trip ${i}` });
    for (const day of trip.days.slice(0, 3)) await trip.photo(nora, day);
  }
  await clock.set(AFTER);
  const page = await open(nora, "/postcards", { viewport: screens.phone });
  await expect(cards(page)).toHaveCount(18);
  await expect(cards(page).first().locator("img")).toHaveJSProperty("complete", true);
  expect(await cards(page).locator("img[src]").count()).toBeLessThan(8);
  await expect(cards(page).last()).toHaveText(/Greetings|Camden/);
  await cards(page).last().scrollIntoViewIfNeeded();
  await expect(cards(page).last().locator("img[src]")).toHaveCount(1);
  await expect(cards(page).last().locator("svg")).toHaveCount(1);
});

test("before the first Day, and without a Town, the tab says when cards come", async ({ signIn, open, clock }) => {
  const nora = await signIn("Nora");
  const maine = await coast(nora);
  await clock.set("2026-08-01T12:00:00Z");
  const page = await open(nora, `${maine.page}/postcards`);
  await expect(page.getByText("from the first day there")).toBeVisible();
  const undated = await Maine.start(nora, { startsOn: null, days: 2 });
  await page.goto(`${undated.page}/postcards`);
  await expect(page.getByText("Each town on this trip gets one by itself.")).toBeVisible();
});

test("on a Trip without dates, a card is postmarked in its Town without a date", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const maine = await coast(nora, { startsOn: null });
  const page = await open(nora, `${maine.page}/postcards`, phone);
  await expect(cards(page)).toHaveCount(3);
  await cards(page).last().tap();
  await button(viewer(page), "Turn it over").tap();
  await expect(viewer(page).getByText("Postmark: Camden, two days there.")).toBeVisible();
  const back = viewer(page).locator(".postcard-back");
  await expect(back.locator(".postmark")).toHaveText(/^\s*CAMDEN\s*$/);
  // The stamp has as many days as they spend there.
  await expect(back.locator(".stamp")).toHaveText(/^\s*2\s*Camden\s*$/);
  await page.goto("/postcards");
  await expect(page.getByRole("heading", { name: "Maine" })).toBeVisible();
  await expect(cards(page)).toHaveCount(3);
});

test("everything written shows on the back, whatever its alphabet and length", async ({ signIn, open, clock }) => {
  const nora = await signIn("Nora");
  const maine = await coast(nora, { name: "Pérégrinations" });
  await writeCard(maine, nora, { town: towns.portland, message: "Pie!", to: "Theo" });
  await writeCard(maine, nora, { town: towns.bristol, message: "Déjà vu à Łódź", to: "Привет" });
  const long = `${"We walked to the end of the breakwater. ".repeat(9)}The end.`;
  await writeCard(maine, nora, { message: long, to: "Everyone who asked where we had gone for so long, and Grandma" });
  await clock.set(AFTER);
  const page = await open(nora, `${maine.page}/postcards`, { reducedMotion: "reduce" });
  await card(page, "Portland", "Nora").click();
  const words = async (text: string) => {
    await button(viewer(page), "Turn it over").click();
    const part = viewer(page).getByText(text);
    await expect(part).toBeVisible();
    return part;
  };
  expect((await fontsOf(page, await words("Pie!"))).map(({ name }) => name)).toEqual([expect.stringMatching(/Nanum/)]);
  await button(viewer(page), "Next postcard").click();
  // One hand for the whole card, and always one of Trips' own.
  const accented = await fontsOf(page, await words("Déjà vu à Łódź"));
  expect(accented.every(({ name, ours }) => ours && /Playpen/.test(name))).toBe(true);
  await button(viewer(page), "Next postcard").click();
  for (const viewport of Object.values(screens)) {
    await page.setViewportSize(viewport);
    if (await button(viewer(page), "Turn it over").isVisible()) await button(viewer(page), "Turn it over").click();
    const [message, back] = [viewer(page).getByText("The end."), viewer(page).locator(".postcard-back")];
    const [inner, outer] = [(await message.boundingBox())!, (await back.boundingBox())!];
    expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height);
    expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width);
  }
});

test("the stamp and postmark are drawn in the Trip's Look", async ({ signIn, open, clock }) => {
  const nora = await signIn("Nora");
  const maine = await coast(nora);
  const look = async (colors: string) =>
    expect((await nora.api.patch(`${maine.at}/look`, { data: { colors, background: "sun" } })).status()).toBe(204);
  await look("coral");
  await clock.set(AFTER);
  const page = await open(nora, `${maine.page}/postcards`, { reducedMotion: "reduce" });
  await card(page, "Camden").click();
  await button(viewer(page), "Turn it over").click();
  const drawn = async () => {
    await settled(page);
    return pictureOf(page, viewer(page).locator(".picture"));
  };
  const before = await drawn();
  await look("lagoon");
  await expect(viewer(page).locator(".postcard-back")).toHaveAttribute("data-colors", "lagoon");
  const after = await drawn();
  // The sky.
  const [coral, lagoon] = ["#f0503c", "#2fb3a3"] as const;
  expect(before.share(coral)).toBeGreaterThan(0.2);
  expect(before.share(lagoon)).toBe(0);
  expect(after.share(lagoon)).toBeGreaterThan(0.2);
  expect(after.share(coral)).toBe(0);
});

test("a card whose Town left the Trip is still there to read", async ({ signIn, open, clock }) => {
  const nora = await signIn("Nora");
  const maine = await Maine.start(nora);
  const stop = await maine.stop(maine.days[0]!, "Harbor", { town: towns.camden });
  await writeCard(maine, nora, { message: "Pie" });
  expect((await nora.api.delete(`${maine.at}/stops/${stop}`)).status()).toBe(204);
  await clock.set(AFTER);
  const page = await open(nora, `${maine.page}/postcards`);
  await expect(page.getByRole("listitem")).toContainText("No longer on the route");
  await card(page, "Camden", "Nora").click();
  await button(viewer(page), "Turn it over").click();
  await expect(viewer(page).getByText("Pie")).toBeVisible();
  await expect(viewer(page).getByText("Postmark: Camden.")).toBeVisible();
});

test("Postcards fit every screen: all of them, a Trip's, both sides, the form and the question", async ({
  signIn,
  open,
  clock,
}) => {
  const nora = await signIn("Nora");
  const maine = await coast(nora);
  await maine.photo(nora, maine.days[1]!);
  await writeCard(maine, nora, { message: "Eleven sails. ".repeat(20), to: "Theo\nThe kitchen fridge\nHome" });
  await clock.set(AFTER);
  const page = await open(nora, "/postcards");
  await expect(cards(page)).toHaveCount(3);
  await fitsEveryScreen(page);
  await page.goto(`${maine.page}/postcards`);
  await expect(cards(page)).toHaveCount(3);
  await fitsEveryScreen(page);
  await card(page, "Camden", "Nora").click();
  await fitsEveryScreen(page);
  await button(viewer(page), "Turn it over").click();
  await fitsEveryScreen(page);
  await button(viewer(page), "Remove").click();
  await fitsEveryScreen(page);
  await button(page, "Keep it").click();
  await button(viewer(page), "Edit").click();
  await fitsEveryScreen(page);
});
