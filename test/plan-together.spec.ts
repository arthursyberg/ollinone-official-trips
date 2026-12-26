import type { Locator, Page } from "@playwright/test";
import { ACCESS_TOKEN_LASTS, expect, test, type Person } from "./harness/index.ts";
import { fitsEveryScreen, screens, tabTo } from "./harness/screens.ts";

const RUNS_OUT = ACCESS_TOKEN_LASTS / 60_000;
/** What "without a reload" means at the most. */
const SOON = { timeout: 2_000 };
/** Until a page has noticed that it can reach Trips again. */
const RECONNECTED = { timeout: 15_000 };

const button = (within: Page | Locator, name: string) => within.getByRole("button", { name, exact: true });
const dialog = (page: Page) => page.getByRole("dialog");
const heading = (page: Page, name: string) => page.getByRole("heading", { name, exact: true });
const list = (page: Page, name: string) => page.getByRole("region", { name });

/** A Trip of Nora's with a Lighthouse on Day 1, on which Theo is an Editor. Gives the address of its page. */
async function together(nora: Person, theo: Person) {
  const { id } = await (await nora.api.post("/api/trips", { data: { name: "Maine", days: 2 } })).json();
  const at = `/api/trips/${id}`;
  await role(nora, at, theo, "editor");
  const { days } = await (await nora.api.get(at)).json();
  const { id: stop } = await (
    await nora.api.post(`${at}/stops`, { data: { day: days[0].id, name: "Lighthouse", note: "Opens at 9" } })
  ).json();
  return { address: `/trips/${id}`, at, days: days.map(({ id }: { id: string }) => id) as string[], stop };
}
async function role(owner: Person, trip: string, user: Person, role: "editor" | "viewer") {
  expect((await owner.api.put(`${trip}/people/${user.id}`, { data: { role } })).status()).toBe(204);
}
const rewrite = async ({ api }: Person, at: string, stop: string, what: Record<string, { was: string; now: string }>) =>
  expect((await api.patch(`${at}/stops/${stop}`, { data: what })).status()).toBe(204);
/** Opens the form about the Lighthouse. */
async function edit(page: Page) {
  await button(page, "More for Lighthouse").click();
  await button(page, "Edit").click();
  await expect(page.getByLabel("Name")).toBeFocused();
}

test("what one User changes shows on the other's page at once", async ({ signIn, open }) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const { address } = await together(nora, theo);
  const [hers, theirs] = [await open(nora, address), await open(theo, address)];
  await expect(heading(theirs, "Lighthouse")).toBeVisible();

  await button(hers, "Add an idea").click();
  await hers.getByLabel("Name").fill("Stargazing");
  await button(hers, "Add it").click();
  await expect(list(theirs, "Ideas")).toContainText("Stargazing", SOON);
  await button(theirs, "Add a day").click();
  await expect(heading(hers, "Day 3")).toBeVisible(SOON);
  await button(hers, "Change the look").click();
  await hers.getByRole("radio", { name: "Plum" }).check();
  await button(hers, "Use this look").click();
  await expect(theirs.locator("html")).toHaveAttribute("data-colors", "plum", SOON);
});

test("the open list of people follows what others change", async ({ signIn, open }) => {
  const [nora, theo, june] = [await signIn("Nora"), await signIn("Theo"), await signIn("June")];
  const { address, at } = await together(nora, theo);
  const page = await open(theo, address);
  await button(page, "Who’s going").click();
  await expect(dialog(page).getByRole("listitem")).toHaveCount(2);
  await role(nora, at, june, "viewer");
  await expect(dialog(page)).toContainText("June", SOON);
  await nora.api.put(`${at}/travelers/${june.id}`, { data: { traveling: true } });
  const row = dialog(page).getByRole("listitem").filter({ hasText: "June" });
  await expect(row.getByRole("checkbox")).toBeChecked(SOON);
});

test("the page of someone who loses access says the Trip is gone", async ({ signIn, open }) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const { address, at } = await together(nora, theo);
  const page = await open(theo, address);
  await expect(button(page, "Add a day")).toBeVisible();
  await role(nora, at, theo, "viewer");
  await expect(button(page, "Add a day")).toBeHidden(SOON);
  await nora.api.delete(`${at}/people/${theo.id}`);
  await expect(heading(page, "This trip is gone")).toBeVisible(SOON);
  await expect(page.getByText("Lighthouse")).toHaveCount(0);
  await fitsEveryScreen(page);

  await role(nora, at, theo, "viewer");
  await expect(heading(page, "Lighthouse")).toBeVisible(RECONNECTED);
});

test("whoever saves a text second sees both versions, and chooses", async ({ signIn, open }) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const { address, at, stop } = await together(nora, theo);
  const page = await open(theo, address);
  const alert = dialog(page).getByRole("alert");
  const shown = list(page, "Day 1").getByRole("listitem").filter({ hasText: "Lighthouse" });

  await edit(page);
  await page.getByLabel("Note").fill("Closed on Mondays");
  await rewrite(nora, at, stop, { note: { was: "Opens at 9", now: "Opens at 10\nBring a coat" } });
  await expect(shown).toContainText("Opens at 10", SOON);
  // What is typed stays typed.
  await expect(page.getByLabel("Note")).toHaveValue("Closed on Mondays");
  await button(page, "Save").click();
  await expect(alert).toContainText("Someone else changed this while you were writing");
  const [theirs, yours] = [page.getByRole("radio", { name: "Theirs" }), page.getByRole("radio", { name: "Yours" })];
  await expect(dialog(page).getByRole("group", { name: "Note" })).toContainText(/Opens at 10\s*Bring a coat/);
  await expect(dialog(page).getByRole("group", { name: "Note" })).toContainText("Closed on Mondays");
  await fitsEveryScreen(page);
  // Nothing is chosen for them.
  await button(page, "Keep this").click();
  await expect(dialog(page)).toBeVisible();
  await expect(shown).toContainText("Opens at 10");

  // Once more, before they have chosen.
  await yours.check();
  await rewrite(nora, at, stop, { note: { was: "Opens at 10\nBring a coat", now: "Opens at 11" } });
  await expect(shown).toContainText("Opens at 11", SOON);
  await button(page, "Keep this").click();
  await expect(dialog(page).getByRole("group", { name: "Note" })).toContainText("Opens at 11");
  await expect(yours).not.toBeChecked();
  await yours.check();
  await button(page, "Keep this").click();
  await expect(dialog(page)).toBeHidden();
  await expect(shown).toContainText("Closed on Mondays");

  await edit(page);
  await page.getByLabel("Note").fill("Never mind");
  await page.getByLabel("Name").fill("Lighthouse at Pemaquid");
  await rewrite(nora, at, stop, { note: { was: "Closed on Mondays", now: "" } });
  await button(page, "Save").click();
  await expect(dialog(page).getByRole("group")).toHaveCount(1);
  await expect(dialog(page).getByRole("group", { name: "Note" })).toContainText("Nothing");
  await theirs.check();
  await button(page, "Keep this").click();
  // What nobody else changed is saved with it.
  await expect(shown).toContainText("Lighthouse at Pemaquid");
  await expect(shown).not.toContainText("Never mind");
});

test("choosing a version works with touch alone, and with the keyboard alone", async ({ signIn, open }) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const { address, at, stop } = await together(nora, theo);
  const phone = await open(theo, address, { hasTouch: true, isMobile: true, viewport: screens["small phone"] });
  await button(phone, "More for Lighthouse").tap();
  await button(phone, "Edit").tap();
  await phone.getByLabel("Note").fill("Closed on Mondays");
  await rewrite(nora, at, stop, { note: { was: "Opens at 9", now: "Opens at 10" } });
  await button(phone, "Save").tap();
  await phone.getByText("Closed on Mondays").last().tap();
  await button(phone, "Keep this").tap();
  await expect(dialog(phone)).toBeHidden();
  await expect(list(phone, "Day 1")).toContainText("Closed on Mondays");

  const page = await open(theo, address);
  await edit(page);
  await tabTo(page, page.getByLabel("Note"));
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Open all night");
  await rewrite(nora, at, stop, { note: { was: "Closed on Mondays", now: "Opens at 11" } });
  await tabTo(page, button(page, "Save"));
  await page.keyboard.press("Enter");
  await expect(page.getByRole("radio", { name: "Theirs" })).toBeVisible();
  await tabTo(page, page.getByRole("radio", { name: "Theirs" }));
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("radio", { name: "Yours" })).toBeChecked();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeHidden();
  await expect(list(page, "Day 1")).toContainText("Open all night");
});

test("a new Stop whose Day is removed meanwhile keeps its text, and goes to Ideas", async ({ signIn, open }) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const { address, at, days } = await together(nora, theo);
  const page = await open(theo, address);
  await button(list(page, "Day 2"), "Add a stop").click();
  await page.getByLabel("Name").fill("Sea glass");
  await page.getByLabel("Note").fill("At low tide");
  expect((await nora.api.delete(`${at}/days/${days[1]}`)).status()).toBe(204);
  const form = page.getByRole("dialog", { name: "Add an idea" });
  await expect(form.getByRole("alert")).toContainText("Someone removed that day", SOON);
  await expect(page.getByLabel("Note")).toHaveValue("At low tide");
  await button(form, "Add it").click();
  await expect(list(page, "Ideas")).toContainText("At low tide");

  // The same when the page hears of it only by saving.
  const { id: day } = await (await nora.api.post(`${at}/days`, { data: { before: null } })).json();
  await button(list(page, "Day 2"), "Add a stop").click();
  await page.getByLabel("Name").fill("Ice cream");
  await page.route("**/stops", async (route) => {
    await nora.api.delete(`${at}/days/${day}`);
    await route.continue();
  });
  await button(page, "Add it").click();
  await expect(form.getByRole("alert")).toHaveCount(1);
  await expect(form.getByRole("alert")).toContainText("Someone removed that day");
  await button(form, "Add it").click();
  await expect(list(page, "Ideas")).toContainText("Ice cream");
});

test("what someone typed stays on the page when their role or the Trip is taken away", async ({ signIn, open }) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const { address, at } = await together(nora, theo);
  const page = await open(theo, address);
  const alert = dialog(page).getByRole("alert");
  await edit(page);
  await page.getByLabel("Note").fill("Closed on Mondays");
  await role(nora, at, theo, "viewer");
  await expect(alert).toContainText("you can only look at this trip now", SOON);
  await button(page, "Save").click();
  await expect(alert).toContainText("you can only look");
  await nora.api.delete(`${at}/people/${theo.id}`);
  await expect(alert).toContainText("This trip is gone", SOON);
  await expect(page.getByLabel("Note")).toHaveValue("Closed on Mondays");
  await page.keyboard.press("Escape");
  await expect(heading(page, "This trip is gone")).toBeVisible();
});

test("a start date that is typed stays too, wherever it is set", async ({ signIn, open }) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const { address, at } = await together(nora, theo);
  const booking = { kind: "ticket", name: "Sail", startsOn: "2026-09-12" };
  expect((await nora.api.post(`${at}/bookings`, { data: booking })).status()).toBe(201);
  expect((await nora.api.put(`${at}/start`, { data: { startsOn: null } })).status()).toBe(204);
  const page = await open(theo, address);
  const alert = dialog(page).getByRole("alert");
  for (const tab of ["Plan", "Bookings"]) {
    await role(nora, at, theo, "editor");
    await page.getByRole("link", { name: tab, exact: true }).click();
    await button(page, "Set the start date").click(SOON);
    await page.getByLabel("Starts on").fill("2027-05-01");
    await role(nora, at, theo, "viewer");
    await expect(alert).toContainText("you can only look at this trip now", SOON);
    await expect(page.getByLabel("Starts on")).toHaveValue("2027-05-01");
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
  }
});

test("with no connection, a change says it wasn't saved, and afterwards the page catches up", async ({
  signIn,
  open,
}) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const { address, at } = await together(nora, theo);
  const page = await open(theo, address);
  await edit(page);
  await page.getByLabel("Note").fill("Closed on Mondays");
  await page.context().setOffline(true);
  await button(page, "Save").click();
  await expect(dialog(page).getByRole("alert")).toContainText("This wasn’t saved. What you typed is still here.");
  await expect(page.getByLabel("Note")).toHaveValue("Closed on Mondays");
  await nora.api.post(`${at}/stops`, { data: { day: null, name: "Stargazing" } });
  await page.context().setOffline(false);
  await expect(list(page, "Ideas")).toContainText("Stargazing", RECONNECTED);
  await button(page, "Try again").click();
  await expect(list(page, "Day 1")).toContainText("Closed on Mondays");
});

test("a page catches up by itself after Trips was away", async ({ signIn, open, trips, clock }) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const { address, at } = await together(nora, theo);
  const page = await open(theo, address);
  await expect(heading(page, "Lighthouse")).toBeVisible();
  await trips.stop();
  await expect(page.getByRole("alert")).toContainText("This may not be the latest", RECONNECTED);
  await trips.start();
  await clock.set(clock.now);
  await nora.api.post(`${at}/stops`, { data: { day: null, name: "Stargazing" } });
  await expect(list(page, "Ideas")).toContainText("Stargazing", RECONNECTED);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await nora.api.post(`${at}/days`, { data: { before: null } });
  await expect(heading(page, "Day 3")).toBeVisible(SOON);
});

test("an open page renews its session, and goes on hearing of changes", async ({ signIn, open, clock, hub }) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const { address, at } = await together(nora, theo);
  const page = await open(theo, address);
  await expect(heading(page, "Lighthouse")).toBeVisible();
  for (const name of ["Stargazing", "Sea glass"]) {
    await clock.pass(RUNS_OUT);
    await nora.api.post(`${at}/stops`, { data: { day: null, name } });
    await expect(list(page, "Ideas")).toContainText(name, SOON);
  }
  await expect(page.getByRole("alert")).toHaveCount(0);

  hub.restrict(theo.id);
  await clock.pass(RUNS_OUT);
  // It leaves for the Hub, which has the last word.
  await page.waitForURL((url) => url.origin === hub.origin);
});

test("signing out elsewhere leaves the page, but not while something is typed on it", async ({ signIn, open }) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const { address, at } = await together(nora, theo);
  const signOut = () => theo.api.post("/auth/sign-out", { data: { everywhere: false } });
  const page = await open(theo, address);
  await edit(page);
  await page.getByLabel("Note").fill("Closed on Mondays");
  await signOut();
  const alert = dialog(page).getByRole("alert");
  await expect(alert).toContainText("You’re signed out of Trips", SOON);
  await button(page, "Save").click();
  await expect(alert).toHaveCount(1);
  await expect(page.getByLabel("Note")).toHaveValue("Closed on Mondays");
  await fitsEveryScreen(page);

  const [other] = await Promise.all([page.waitForEvent("popup"), alert.getByRole("link").click()]);
  await expect(other.getByRole("banner")).toContainText("Theo");
  // The page noticed by itself that it can save again.
  await expect(alert).toContainText("This wasn’t saved. What you typed is still here.", RECONNECTED);
  await button(page, "Try again").click();
  await expect(dialog(page)).toBeHidden();
  const { days } = await (await nora.api.get(at)).json();
  expect(days[0].items[0].note).toBe("Closed on Mondays");
  await other.close();

  await edit(page);
  await page.getByLabel("Note").fill("Never mind");
  await page.evaluate(() =>
    fetch("/auth/sign-out", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ everywhere: false }),
    }),
  );
  await expect(alert).toContainText("You’re signed out", SOON);
  await page.keyboard.press("Escape");
  await expect(heading(page, "You’re signed out of Trips")).toBeVisible();
});

test("a page out of sight asks for nothing, and catches up when it is looked at again", async ({ signIn, open }) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const { address, at } = await together(nora, theo);
  const page = await open(theo, address);
  await expect(heading(page, "Lighthouse")).toBeVisible();
  const turn = (hidden: boolean) =>
    page.evaluate((hidden) => {
      Object.defineProperty(document, "hidden", { value: hidden, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
  await turn(true);
  let asked = 0;
  page.on("request", () => asked++);
  await nora.api.post(`${at}/stops`, { data: { day: null, name: "Stargazing" } });
  await page.waitForTimeout(500);
  expect(asked).toBe(0);
  await turn(false);
  await expect(list(page, "Ideas")).toContainText("Stargazing", SOON);
});
