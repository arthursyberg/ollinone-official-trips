import type { Locator, Page } from "@playwright/test";
import { expect, lose, test, type Person } from "./harness/index.ts";
import { fitsEveryScreen, screens, tabTo } from "./harness/screens.ts";

/** What "without a reload" means at the most. */
const SOON = { timeout: 2_000 };
/** A page whose Trip is gone asks less and less often whether it is back. */
const BACK = { timeout: 15_000 };

/** Makes a Trip and gives the address of its page. */
async function make(person: Person, name = "Maine"): Promise<string> {
  const response = await person.api.post("/api/trips", { data: { name } });
  return `/trips/${(await response.json()).id}`;
}
async function remove(person: Person, trip: string) {
  expect((await person.api.delete(`/api${trip}`)).status()).toBe(204);
}
const button = (within: Page | Locator, name: string) => within.getByRole("button", { name, exact: true });
const more = (page: Page) => button(page, "More for this trip");
/** Whether the menu is open or not. */
const deletes = (page: Page) => page.getByRole("button", { name: "Delete this trip", includeHidden: true });
const heading = (page: Page, name: string) => page.getByRole("heading", { name, exact: true });

test("the Owner deletes a Trip and brings it back, with touch alone", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const address = await make(nora);
  const phone = { hasTouch: true, isMobile: true, viewport: screens["small phone"] };
  const page = await open(nora, address, phone);
  await more(page).tap();
  await button(page, "Delete this trip").tap();
  const dialog = page.getByRole("dialog", { name: "Delete Maine?" });
  await expect(dialog).toContainText("You can bring it back for 30 days");
  await button(dialog, "Keep it").tap();
  await expect(dialog).toBeHidden();
  await more(page).tap();
  await button(page, "Delete this trip").tap();
  await button(dialog, "Delete it").tap();

  await expect(page.getByText("No trips yet", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Recently deleted" }).tap();
  await expect(heading(page, "Recently deleted")).toBeVisible();
  await expect(page.getByRole("listitem")).toContainText(["You can bring it back until 15 July"]);
  await button(page, "Bring back Maine").tap();
  // It opens, as it was.
  await expect(page).toHaveURL(address);
  await expect(heading(page, "Day 1")).toBeVisible();
});

test("a Trip can be deleted and brought back with the keyboard alone", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const page = await open(nora, await make(nora));
  const press = async (target: Locator) => {
    await tabTo(page, target);
    await page.keyboard.press("Enter");
  };
  await press(more(page));
  await press(button(page, "Delete this trip"));
  await page.keyboard.press("Escape");
  await expect(more(page)).toBeFocused();
  await press(more(page));
  await press(button(page, "Delete this trip"));
  await press(button(page, "Delete it"));
  await press(page.getByRole("link", { name: "Recently deleted" }));
  await press(button(page, "Bring back Maine"));
  await expect(heading(page, "Day 1")).toBeVisible();
});

async function share(owner: Person, trip: string, user: Person, role: "editor" | "viewer") {
  expect((await owner.api.put(`/api${trip}/people/${user.id}`, { data: { role } })).status()).toBe(204);
}

test("only the Owner is offered to delete a Trip, and can do it while others have it open", async ({
  signIn,
  open,
}) => {
  const [nora, theo, june] = [await signIn("Nora"), await signIn("Theo"), await signIn("June")];
  const address = await make(nora);
  await share(nora, address, theo, "editor");
  await share(nora, address, june, "viewer");
  const [hers, writing, looking] = [await open(nora, address), await open(theo, address), await open(june, address)];
  await expect(heading(looking, "Day 1")).toBeVisible();
  await button(writing, "Add an idea").click();
  await writing.getByLabel("Name").fill("Stargazing");
  for (const page of [writing, looking]) await expect(deletes(page)).toHaveCount(0);

  await more(hers).click();
  await button(hers, "Delete this trip").click();
  await button(hers, "Delete it").click();
  await expect(heading(looking, "This trip is gone")).toBeVisible(SOON);
  await expect(heading(looking, "Day 1")).toHaveCount(0);
  // What someone is typing isn't lost with it.
  await expect(writing.getByRole("alert")).toContainText("This trip is gone", SOON);
  await expect(writing.getByLabel("Name")).toHaveValue("Stargazing");

  await hers.getByRole("link", { name: "Recently deleted" }).click();
  await button(hers, "Bring back Maine").click();
  await expect(heading(looking, "Day 1")).toBeVisible(BACK);
  await expect(writing.getByRole("alert")).toHaveCount(0, BACK);
  await button(writing, "Add it").click();
  await expect(looking.getByRole("region", { name: "Ideas" })).toContainText("Stargazing", SOON);

  await looking.goto("/recently-deleted");
  await expect(looking.getByText("No deleted trips", { exact: true })).toBeVisible();
});

test("a Trip that User Deletion passes on becomes its new Owner’s on the pages that have it open", async ({
  signIn,
  open,
  hub,
}) => {
  const [nora, theo, june] = [await signIn("Nora"), await signIn("Theo"), await signIn("June")];
  const address = await make(nora);
  await share(nora, address, theo, "editor");
  await share(nora, address, june, "viewer");
  const [his, theirs] = [await open(theo, address), await open(june, address)];
  await expect(button(his, "Who’s going")).toBeVisible();
  await expect(heading(theirs, "Day 1")).toBeVisible();

  expect(await hub.sendNotice({ subject: nora.id })).toBe(204);
  await expect(deletes(his)).toBeAttached(SOON);
  await button(his, "Share").click();
  await expect(his.getByRole("dialog").getByRole("listitem")).toHaveCount(2);
  await expect(his.getByRole("dialog")).not.toContainText("Nora");
  // To June it is the same Trip as before.
  await expect(heading(theirs, "Day 1")).toBeVisible();
  await expect(deletes(theirs)).toHaveCount(0);
});

test("deleting and bringing back say so when they didn’t work, and can be tried again", async ({
  signIn,
  open,
  clock,
}) => {
  const nora = await signIn("Nora");
  const page = await open(nora, await make(nora));
  await more(page).click();
  await button(page, "Delete this trip").click();
  await lose(page, "DELETE");
  await button(page, "Delete it").click();
  await expect(page.getByRole("alert")).toContainText("The trip wasn’t deleted.");
  await button(page, "Try again").click();
  await expect(page.getByText("No trips yet", { exact: true })).toBeVisible();

  await lose(page, "GET", "**/api/recently-deleted");
  await page.getByRole("link", { name: "Recently deleted" }).click();
  await expect(page.getByRole("alert")).toContainText("couldn’t be loaded");
  await button(page, "Try again").click();
  await lose(page, "POST");
  await button(page, "Bring back Maine").click();
  await expect(page.getByRole("alert")).toContainText("The trip wasn’t brought back.");
  // Left open for too long.
  await clock.pass(30 * 24 * 60);
  await button(page, "Try again").click();
  await expect(page.getByRole("alert")).toContainText("can’t be brought back any more");
  await expect(page.getByText("No deleted trips", { exact: true })).toBeVisible();
});

test("deleting and Recently deleted fit every screen", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const long = "Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch";
  for (const name of ["Mexico City", long]) await remove(nora, await make(nora, name));
  const page = await open(nora, "/recently-deleted");
  await expect(page.getByRole("listitem")).toHaveCount(2);
  await fitsEveryScreen(page);
  await page.goto(await make(nora, long));
  await fitsEveryScreen(page);
  await more(page).click();
  await button(page, "Delete this trip").click();
  await fitsEveryScreen(page);
});
