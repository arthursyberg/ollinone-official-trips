import type { Locator, Page } from "@playwright/test";
import { expect, test, type Person } from "./harness/index.ts";
import { fitsEveryScreen, screens, tabTo } from "./harness/screens.ts";

/** Makes a Trip and gives the address of its page. */
async function make(person: Person, name = "Maine"): Promise<string> {
  const response = await person.api.post("/api/trips", { data: { name } });
  return `/trips/${(await response.json()).id}`;
}
async function remove(person: Person, trip: string) {
  expect((await person.api.delete(`/api${trip}`)).status()).toBe(204);
}
const button = (within: Page | Locator, name: string) => within.getByRole("button", { name, exact: true });
const heading = (page: Page, name: string) => page.getByRole("heading", { name, exact: true });

test("the Owner deletes a Trip and brings it back, with touch alone", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const address = await make(nora);
  const phone = { hasTouch: true, isMobile: true, viewport: screens["small phone"] };
  const page = await open(nora, address, phone);
  await button(page, "Delete").tap();
  const dialog = page.getByRole("dialog", { name: "Delete Maine?" });
  await expect(dialog).toContainText("You can bring it back for 30 days");
  await button(dialog, "Keep it").tap();
  await expect(dialog).toBeHidden();
  await button(page, "Delete").tap();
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
  await press(button(page, "Delete"));
  await page.keyboard.press("Escape");
  await expect(button(page, "Delete")).toBeFocused();
  await press(button(page, "Delete"));
  await press(button(page, "Delete it"));
  await press(page.getByRole("link", { name: "Recently deleted" }));
  await press(button(page, "Bring back Maine"));
  await expect(heading(page, "Day 1")).toBeVisible();
});

test("only the Owner is offered to delete a Trip, and whoever has it open learns that it is gone", async ({
  signIn,
  open,
}) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const address = await make(nora);
  expect((await nora.api.put(`/api${address}/people/${theo.id}`, { data: { role: "editor" } })).status()).toBe(204);
  const page = await open(theo, address);
  await expect(button(page, "Add a day")).toBeVisible();
  await expect(button(page, "Delete")).toBeHidden();
  await remove(nora, address);
  await button(page, "Add a day").click();
  await expect(heading(page, "There’s nothing here")).toBeVisible();
  await page.goto("/recently-deleted");
  await expect(page.getByText("Nothing here", { exact: true })).toBeVisible();
});

test("deleting and bringing back say so when they didn’t work, and can be tried again", async ({
  signIn,
  open,
  clock,
}) => {
  const nora = await signIn("Nora");
  const page = await open(nora, await make(nora));
  const lose = () => page.route("**/api/**", (route) => route.abort(), { times: 1 });
  await button(page, "Delete").click();
  await lose();
  await button(page, "Delete it").click();
  await expect(page.getByRole("alert")).toContainText("The trip wasn’t deleted.");
  await button(page, "Try again").click();
  await expect(page.getByText("No trips yet", { exact: true })).toBeVisible();

  await lose();
  await page.getByRole("link", { name: "Recently deleted" }).click();
  await expect(page.getByRole("alert")).toContainText("couldn’t be loaded");
  await button(page, "Try again").click();
  await lose();
  await button(page, "Bring back Maine").click();
  await expect(page.getByRole("alert")).toContainText("The trip wasn’t brought back.");
  // Left open for too long.
  await clock.pass(30 * 24 * 60);
  await button(page, "Try again").click();
  await expect(page.getByRole("alert")).toContainText("can’t be brought back any more");
  await expect(page.getByText("Nothing here", { exact: true })).toBeVisible();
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
  await button(page, "Delete").click();
  await fitsEveryScreen(page);
});
