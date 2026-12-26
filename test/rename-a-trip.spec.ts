import type { Locator, Page } from "@playwright/test";
import { expect, lose, test, type Person } from "./harness/index.ts";
import { fitsEveryScreen, screens, tabTo } from "./harness/screens.ts";

/** What "without a reload" means at the most. */
const SOON = { timeout: 2_000 };

/** Makes a Trip and gives the address of its page. */
async function make(person: Person, name: string): Promise<string> {
  const response = await person.api.post("/api/trips", { data: { name } });
  return `/trips/${(await response.json()).id}`;
}
async function share(owner: Person, trip: string, user: Person, role: "editor" | "viewer") {
  expect((await owner.api.put(`/api${trip}/people/${user.id}`, { data: { role } })).status()).toBe(204);
}
async function rename(person: Person, trip: string, was: string, now: string) {
  expect((await person.api.patch(`/api${trip}`, { data: { name: { was, now } } })).status()).toBe(204);
}
const button = (within: Page | Locator, name: string) => within.getByRole("button", { name, exact: true });
const more = (page: Page) => button(page, "More for this trip");
const dialog = (page: Page) => page.getByRole("dialog", { name: "Rename this trip" });
const field = (page: Page) => page.getByRole("textbox", { name: "Name" });
/** The name of the Trip in giant letters. */
const named = (page: Page, name: string) => page.getByRole("heading", { level: 1, name, exact: true });

test("an Editor renames a Trip with touch alone, and it shows everywhere at once", async ({ signIn, open }) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const address = await make(nora, "Mane");
  await share(nora, address, theo, "editor");
  const hers = await open(nora, address);
  await expect(named(hers, "Mane")).toBeVisible();
  const page = await open(theo, address, { hasTouch: true, isMobile: true, viewport: screens["small phone"] });
  await more(page).tap();
  await button(page, "Rename this trip").tap();
  await expect(field(page)).toHaveValue("Mane");
  await field(page).fill("Maine");
  await button(page, "Save").tap();
  await expect(dialog(page)).toBeHidden();
  for (const each of [page, hers]) {
    await expect(named(each, "Maine")).toBeVisible(SOON);
    await expect(each).toHaveTitle("Maine · Trips");
  }
  await page.getByRole("link", { name: "Trips", exact: true }).first().tap();
  await expect(page.getByRole("link", { name: "Maine" })).toBeVisible();
});

test("a Trip is renamed with the keyboard alone, and keeps its name if one thinks better of it", async ({
  signIn,
  open,
}) => {
  const nora = await signIn("Nora");
  const page = await open(nora, await make(nora, "Mane"));
  for (const [name, key] of [
    ["Spain", "Escape"],
    ["Maine", "Enter"],
  ] as const) {
    for (const pressed of [more(page), button(page, "Rename this trip")]) {
      await tabTo(page, pressed);
      await page.keyboard.press("Enter");
    }
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue("Mane");
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(name);
    await page.keyboard.press(key);
    await expect(dialog(page)).toBeHidden();
    await expect(more(page)).toBeFocused();
    await expect(named(page, key === "Escape" ? "Mane" : "Maine")).toBeVisible();
  }
});

test("whoever renames a Trip second sees both names, and chooses", async ({ signIn, open }) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const address = await make(nora, "Mane");
  await share(nora, address, theo, "editor");
  const page = await open(theo, address);
  await more(page).click();
  await button(page, "Rename this trip").click();
  await field(page).fill("Maine by car");
  await rename(nora, address, "Mane", "Maine");
  await expect(named(page, "Maine")).toBeAttached(SOON);
  // What is typed stays typed.
  await expect(field(page)).toHaveValue("Maine by car");
  await button(page, "Save").click();
  await expect(dialog(page).getByRole("alert")).toContainText("Someone else changed this while you were writing");
  await expect(dialog(page).getByRole("group", { name: "Name" })).toContainText(
    /Theirs\s*Maine\s*Yours\s*Maine by car/,
  );
  await fitsEveryScreen(page);
  await page.getByRole("radio", { name: "Yours" }).check();
  await button(page, "Keep this").click();
  await expect(named(page, "Maine by car")).toBeVisible();
});

test("a name that wasn't saved stays in the form, also when the role is taken away", async ({ signIn, open }) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const address = await make(nora, "Mane");
  await share(nora, address, theo, "editor");
  const page = await open(theo, address);
  const alert = dialog(page).getByRole("alert");
  await more(page).click();
  await button(page, "Rename this trip").click();
  await field(page).fill("   ");
  await button(page, "Save").click();
  await expect(alert).toContainText("It needs a name");
  await field(page).fill("Maine");
  await lose(page, "PATCH");
  await button(page, "Save").click();
  await expect(alert).toContainText("This wasn’t saved. What you typed is still here.");
  await fitsEveryScreen(page);
  await button(page, "Try again").click();
  await expect(named(page, "Maine")).toBeVisible();

  await more(page).click();
  await button(page, "Rename this trip").click();
  await field(page).fill("Maine by car");
  await share(nora, address, theo, "viewer");
  await expect(alert).toContainText("you can only look at this trip now", SOON);
  await expect(field(page)).toHaveValue("Maine by car");
  await page.keyboard.press("Escape");
  await expect(more(page)).toHaveCount(0);
});
