import type { Locator, Page } from "@playwright/test";
import { expect, lose, test, type Person } from "./harness/index.ts";
import { fitsEveryScreen, screens, tabTo } from "./harness/screens.ts";

/** What "without a reload" means at the most. */
const SOON = { timeout: 2_000 };

const button = (within: Page | Locator, name: string) => within.getByRole("button", { name, exact: true });
const dialog = (page: Page, name: string) => page.getByRole("dialog", { name });
const heading = (page: Page, name: string) => page.getByRole("heading", { name, exact: true });
/** A Day of the plan, or `Ideas`. */
const list = (page: Page, name: string) => page.getByRole("region", { name });
/** Checks the names on a Day, or of the Ideas, in order. */
const reads = (page: Page, name: string, stops: string[]) =>
  expect(list(page, name).getByRole("heading", { level: 3 })).toHaveText(stops, SOON);

/** A Trip with two Days, a Walk and a Lighthouse on Day 1, and Stargazing as an Idea. */
async function make({ api }: Person, lighthouse = "Lighthouse") {
  const { id } = await (await api.post("/api/trips", { data: { name: "Maine", days: 2 } })).json();
  const at = `/api/trips/${id}`;
  const days = (await (await api.get(at)).json()).days.map(({ id }: { id: string }) => id) as string[];
  const add = async (day: string | null, name: string): Promise<string> =>
    (await (await api.post(`${at}/stops`, { data: { day, name, note: "Bring a coat" } })).json()).id;
  await add(days[0]!, "Walk");
  const [stop, idea] = [await add(days[0]!, lighthouse), await add(null, "Stargazing")];
  return { address: `/trips/${id}`, at, days, stop, idea };
}
/** A Trip of Nora's with Theo as an Editor, open on Theo's page. */
async function together(signIn: (name: string) => Promise<Person>, open: (who: Person, path: string) => Promise<Page>) {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const trip = await make(nora);
  const share = async (role: "editor" | "viewer") =>
    expect((await nora.api.put(`${trip.at}/people/${theo.id}`, { data: { role } })).status()).toBe(204);
  await share("editor");
  const remove = async (what: string) => expect((await nora.api.delete(`${trip.at}/${what}`)).status()).toBe(204);
  return { ...trip, nora, share, remove, page: await open(theo, trip.address) };
}

test("a Stop and an Idea are deleted with touch alone, once that is confirmed", async ({ signIn, open }) => {
  const ana = await signIn("ana");
  const { address } = await make(ana);
  const other = await open(ana, address);
  const page = await open(ana, address, { hasTouch: true, isMobile: true, viewport: screens["small phone"] });
  await button(page, "More for Lighthouse").tap();
  await button(page, "Delete this stop").tap();
  const asked = dialog(page, "Delete Lighthouse?");
  await expect(asked).toContainText("can’t bring it back");
  await button(asked, "Keep it").tap();
  await expect(asked).toBeHidden();
  await reads(page, "Day 1", ["Walk", "Lighthouse"]);
  await button(page, "More for Lighthouse").tap();
  await button(page, "Delete this stop").tap();
  await button(asked, "Delete it").tap();
  await expect(asked).toBeHidden();

  await button(page, "More for Stargazing").tap();
  await button(page, "Delete this idea").tap();
  await button(dialog(page, "Delete Stargazing?"), "Delete it").tap();
  for (const each of [page, other]) {
    await reads(each, "Day 1", ["Walk"]);
    await reads(each, "Ideas", []);
  }
});

test("a Stop and an Idea are deleted with the keyboard alone, which goes on from there", async ({ signIn, open }) => {
  const ana = await signIn("ana");
  const page = await open(ana, (await make(ana)).address);
  const press = async (target: Locator) => {
    await tabTo(page, target);
    await page.keyboard.press("Enter");
  };
  await press(button(page, "More for Lighthouse"));
  await press(button(page, "Delete this stop"));
  await page.keyboard.press("Escape");
  await reads(page, "Day 1", ["Walk", "Lighthouse"]);
  for (const [stop, what, next] of [
    ["Lighthouse", "stop", "Day 1"],
    ["Stargazing", "idea", "Ideas"],
  ] as const) {
    await press(button(page, `More for ${stop}`));
    await press(button(page, `Delete this ${what}`));
    await press(button(page, "Delete it"));
    await expect(heading(page, stop)).toHaveCount(0);
    await expect(heading(page, next)).toBeFocused();
    await expect(page.getByRole("status")).toHaveText(`${stop} is deleted.`);
  }
});

test("deleting a Stop says so when it didn’t work, and can be tried again", async ({ signIn, open }) => {
  const ana = await signIn("ana");
  const { address, at, stop } = await make(ana);
  const page = await open(ana, address);
  await button(page, "More for Lighthouse").click();
  await button(page, "Delete this stop").click();
  await lose(page, "DELETE");
  await button(page, "Delete it").click();
  await expect(page.getByRole("alert")).toContainText("Lighthouse wasn’t deleted.");
  // Only the answer got lost, or someone else was faster.
  expect((await ana.api.delete(`${at}/stops/${stop}`)).status()).toBe(204);
  await button(page, "Try again").click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await reads(page, "Day 1", ["Walk"]);
});

test("what someone typed about a Stop that is deleted meanwhile stays, and can be added as a new one", async ({
  signIn,
  open,
}) => {
  const { page, at, nora, stop, remove } = await together(signIn, open);
  await button(page, "More for Lighthouse").click();
  await button(page, "Edit").click();
  await page.getByLabel("Note").fill("Closed on Mondays");
  await remove(`stops/${stop}`);
  const form = dialog(page, "Add a stop to Day 1");
  await expect(form.getByRole("alert")).toContainText("Someone deleted this stop", SOON);
  await expect(page.getByLabel("Note")).toHaveValue("Closed on Mondays");
  await fitsEveryScreen(page);
  await button(form, "Add it").click();
  await expect(form).toBeHidden();
  await reads(page, "Day 1", ["Walk", "Lighthouse"]);
  await expect(list(page, "Day 1")).toContainText("Closed on Mondays");

  // The same when the page hears of it only by saving.
  await button(page, "More for Stargazing").click();
  await button(page, "Edit").click();
  await page.getByLabel("Note").fill("Look for Vega");
  const { ideas } = await (await nora.api.get(at)).json();
  await page.route("**/stops/*", async (route) => {
    if (route.request().method() === "PATCH") await remove(`stops/${ideas[0].id}`);
    await route.continue();
  });
  await button(page, "Save").click();
  const idea = dialog(page, "Add an idea");
  await expect(idea.getByRole("alert")).toHaveCount(1);
  await expect(idea.getByRole("alert")).toContainText("Someone deleted this idea");
  await button(idea, "Add it").click();
  await reads(page, "Ideas", ["Stargazing"]);
  await expect(list(page, "Ideas")).toContainText("Look for Vega");
});

test("what someone typed about a Stop whose Day goes too can still be added to the Ideas", async ({ signIn, open }) => {
  const { page, days, stop, remove, share } = await together(signIn, open);
  await button(page, "More for Lighthouse").click();
  await button(page, "Edit").click();
  await page.getByLabel("Note").fill("Closed on Mondays");
  await remove(`stops/${stop}`);
  await expect(dialog(page, "Add a stop to Day 1")).toBeVisible(SOON);
  await remove(`days/${days[0]}`);
  const form = dialog(page, "Add an idea");
  await expect(form.getByRole("alert")).toContainText("goes to Ideas", SOON);
  // Someone who may not add anything any more isn't told to.
  await share("viewer");
  await expect(form.getByRole("alert")).toHaveCount(1, SOON);
  await expect(form.getByRole("alert")).toContainText("you can only look at this trip now");
  await share("editor");
  await expect(form.getByRole("alert")).toContainText("goes to Ideas", SOON);
  await button(form, "Add it").click();
  await reads(page, "Ideas", ["Stargazing", "Walk", "Lighthouse"]);
});

test("a version chosen for a Stop that is deleted meanwhile is the one that is added", async ({ signIn, open }) => {
  const { page, at, nora, stop, remove } = await together(signIn, open);
  await button(page, "More for Lighthouse").click();
  await button(page, "Edit").click();
  await page.getByLabel("Note").fill("Closed on Mondays");
  const note = { was: "Bring a coat", now: "Opens at 10" };
  expect((await nora.api.patch(`${at}/stops/${stop}`, { data: { note } })).status()).toBe(204);
  await button(page, "Save").click();
  await page.getByRole("radio", { name: "Theirs" }).check();
  await remove(`stops/${stop}`);
  await expect(page.getByRole("dialog")).toContainText("Someone deleted this stop", SOON);
  await button(page, "Keep this").click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(list(page, "Day 1")).toContainText("Opens at 10");
});

test("a Stop deleted while someone chooses a Day for it says so", async ({ signIn, open }) => {
  const { page, stop, remove } = await together(signIn, open);
  await button(page, "More for Lighthouse").click();
  await button(page, "Move to another day").click();
  await remove(`stops/${stop}`);
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("Someone deleted this stop", SOON);
  await button(page, "All right").click();
  await reads(page, "Day 1", ["Walk"]);
});

test("asking whether to delete a Stop fits every screen", async ({ signIn, open }) => {
  const ana = await signIn("ana");
  const long = "Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch and back";
  const page = await open(ana, (await make(ana, long)).address);
  await button(page, "More for Stargazing").click();
  await fitsEveryScreen(page);
  await page.keyboard.press("Escape");
  await button(page, `More for ${long}`).click();
  await button(page, "Delete this stop").click();
  await fitsEveryScreen(page);
});

test("the question says that notes and photos about a Stop stay, and they do", async ({ signIn, open }) => {
  const ana = await signIn("ana");
  const { address, at, days, stop } = await make(ana);
  const note = { day: days[0], stop, text: "First lighthouse" };
  expect((await ana.api.post(`${at}/journal`, { data: note })).status()).toBe(201);
  const page = await open(ana, address);
  await button(page, "More for Lighthouse").click();
  await button(page, "Delete this stop").click();
  await expect(dialog(page, "Delete Lighthouse?")).toContainText("Notes and photos about it stay in the Journal");
  await button(dialog(page, "Delete Lighthouse?"), "Delete it").click();
  await reads(page, "Day 1", ["Walk"]);
  await page.getByRole("link", { name: "Journal" }).click();
  await expect(list(page, "Day 1").getByRole("listitem")).toHaveText(/First lighthouse\s*ana\s/);
});
