import type { Page } from "@playwright/test";
import { expect, test } from "./harness/index.ts";
import { fitsEveryScreen, screens, tabTo } from "./harness/screens.ts";

// `/parts` is a page of a test build only, with every part in a page's shell.

const lastPressed = (page: Page) => page.getByRole("status").filter({ hasNotText: "Loading" });

for (const name of ["Maine", "Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch"]) {
  test(`the shell fits every screen, for a Trip named ${name}`, async ({ signIn, open }) => {
    const page = await open(await signIn("ana"), `/parts?name=${name}&background=scallops`);
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
    await fitsEveryScreen(page);
  });
}

test("a dialog and a menu fit every screen", async ({ signIn, open }) => {
  const page = await open(await signIn("ana"), "/parts");
  await page.getByRole("button", { name: "More for Pemaquid Point Lighthouse" }).click();
  const menu = page.getByRole("button", { name: "Mark as skipped" });
  await expect(menu).toBeVisible();
  await fitsEveryScreen(page);
  await page.setViewportSize(screens["small phone"]);
  await page.getByRole("button", { name: "More for Pemaquid Point Lighthouse" }).scrollIntoViewIfNeeded();
  await expect(menu).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  await page.getByRole("button", { name: "Change the look" }).click();
  await fitsEveryScreen(page);
  for (const size of Object.values(screens)) {
    await page.setViewportSize(size);
    await expect(page.getByRole("button", { name: "Use this look" })).toBeInViewport({ ratio: 1 });
  }
});

test("everything in the shell works with touch alone", async ({ signIn, open }) => {
  const page = await open(await signIn("ana"), "/parts", {
    hasTouch: true,
    isMobile: true,
    viewport: screens["small phone"],
  });
  await page.getByRole("button", { name: "Share" }).tap();
  await expect(lastPressed(page)).toHaveText("Share");
  await page.getByRole("button", { name: "More for Pemaquid Point Lighthouse" }).tap();
  await page.getByRole("button", { name: "Mark as skipped" }).tap();
  await expect(lastPressed(page)).toHaveText("Mark as skipped");
  await expect(page.getByRole("button", { name: "Mark as skipped" })).toBeHidden();

  await page.getByRole("radio", { name: "Restaurant" }).tap();
  await expect(page.getByRole("radio", { name: "Restaurant" })).toBeChecked();

  await page.getByRole("button", { name: "Change the look" }).tap();
  const dialog = page.getByRole("dialog", { name: "Change the look" });
  await dialog.getByRole("radio", { name: "Moss" }).tap();
  await dialog.getByRole("button", { name: "Use this look" }).tap();
  await expect(dialog).toBeHidden();

  // The tabs may be wider than the screen.
  const tab = page.getByRole("navigation", { name: "Maine" }).getByRole("link", { name: "Postcards" });
  await tab.scrollIntoViewIfNeeded();
  await tab.tap();
  await expect(page).toHaveURL(/\/parts\/postcards$/);
});

test("what a finger has to hit is large enough", async ({ signIn, open }) => {
  const page = await open(await signIn("ana"), "/parts", { viewport: screens["small phone"] });
  for (const target of await page.locator("header a, nav a, button:visible, input, select").all()) {
    const box = await target.boundingBox();
    // A checkbox and its label are one target.
    if (!box || (await target.getAttribute("type")) === "checkbox") continue;
    expect(Math.min(box.height, box.width), await target.evaluate((element) => element.outerHTML)).toBeGreaterThan(29);
    expect(box.height, await target.evaluate((element) => element.outerHTML)).toBeGreaterThanOrEqual(43);
  }
});

test("everything in the shell works with the keyboard alone, and shows where it is", async ({ signIn, open }) => {
  const page = await open(await signIn("ana"), "/parts");
  const opener = page.getByRole("button", { name: "Change the look" });
  await tabTo(page, opener);
  expect(await opener.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe("solid");
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Change the look" });
  await tabTo(page, dialog.getByRole("radio", { name: "Coral" }));
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("radio", { name: "Lagoon" })).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();

  await tabTo(page, page.getByRole("button", { name: "More for Pemaquid Point Lighthouse" }));
  await page.keyboard.press("Enter");
  await tabTo(page, page.getByRole("button", { name: "Mark as skipped" }));
  await page.keyboard.press("Enter");
  await expect(lastPressed(page)).toHaveText("Mark as skipped");
  await expect(page.getByRole("button", { name: "More for Pemaquid Point Lighthouse" })).toBeFocused();

  await tabTo(page, page.getByLabel("Town"));
  await page.keyboard.type("Stonington");
  await expect(page.getByLabel("Town")).toHaveValue("Stonington");
});

test("a field says what is wrong with it", async ({ signIn, open }) => {
  const page = await open(await signIn("ana"), "/parts");
  await expect(page.getByLabel("Town")).toHaveAccessibleDescription(/^Trips doesn’t know this town\. Such as/);
  await expect(page.getByRole("textbox", { name: "Town" })).toHaveAttribute("aria-invalid", "true");
});

test("changing the Look changes the whole page, and leaving it brings Coral back", async ({ signIn, open }) => {
  const page = await open(await signIn("ana"), "/parts?colors=plum");
  const top = page.getByRole("banner");
  await expect(top).toHaveCSS("background-color", "rgb(107, 36, 84)");
  await page.getByRole("button", { name: "Change the look" }).click();
  await page.getByRole("radio", { name: "Lilac" }).check();
  await page.getByRole("button", { name: "Use this look" }).click();
  await expect(top).toHaveCSS("background-color", "rgb(197, 174, 224)");
  await top.getByRole("link", { name: "Trips" }).first().click();
  await expect(page.getByRole("heading", { name: "Your trips" })).toBeVisible();
  await expect(top).toHaveCSS("background-color", "rgb(240, 80, 60)");
});

test("a sign-out that didn't work says so, and can be tried again", async ({ signIn, open }) => {
  const page = await open(await signIn("ana"));
  await page.route("**/auth/sign-out", (route) => route.abort(), { times: 1 });
  await page.getByRole("button", { name: "ana" }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("You’re still signed in");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "You’re signed out of Trips" })).toBeVisible();
});
