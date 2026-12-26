import { expect, test } from "./harness/index.ts";
import { fitsEveryScreen, screens, tabTo } from "./harness/screens.ts";

const LONG_NAME = "maximiliana-konstantinopolitanskaya-von-und-zu-hohenlohe";

test("the front page fits every screen, with the account menu open and closed", async ({ signIn, open }) => {
  const page = await open(await signIn(LONG_NAME));
  await expect(page.getByRole("heading", { name: "Your trips" })).toBeVisible();
  await fitsEveryScreen(page);
  await page.getByRole("button", { name: LONG_NAME }).click();
  await fitsEveryScreen(page);
});

for (const path of ["/signed-out", "/signed-out?problem=hub", "/signed-out?problem=sign-in"]) {
  test(`${path} fits every screen`, async ({ open }) => {
    const page = await open(null, path);
    await expect(page.getByRole("heading")).toBeVisible();
    await fitsEveryScreen(page);
  });
}

test("signing out and in works with touch alone", async ({ signIn, open }) => {
  const page = await open(await signIn("ana"), "/", {
    hasTouch: true,
    isMobile: true,
    viewport: screens["small phone"],
  });
  await page.getByRole("button", { name: "ana" }).tap();
  await page.getByRole("button", { name: "Sign out", exact: true }).tap();
  await page.getByRole("link", { name: "Sign in again" }).tap();
  await expect(page.getByRole("banner")).toContainText("ana");
});

test("signing out and in works with the keyboard alone", async ({ signIn, open }) => {
  const page = await open(await signIn("ana"));
  await tabTo(page, page.getByRole("button", { name: "ana" }));
  await page.keyboard.press("Enter");
  await tabTo(page, page.getByRole("button", { name: "Sign out", exact: true }));
  await page.keyboard.press("Enter");
  await tabTo(page, page.getByRole("link", { name: "Sign in again" }));
  await page.keyboard.press("Enter");
  await expect(page.getByRole("banner")).toContainText("ana");
});

test("a dialog opens again however soon after it was closed", async ({ signIn, open }) => {
  const page = await open(await signIn("ana"), "/parts");
  const dialog = page.getByRole("dialog", { name: "Change the look" });
  await page.getByRole("button", { name: "Change the look" }).focus();
  await page.keyboard.press("Enter");
  const cross = dialog.getByRole("button", { name: "Close" });
  for (const close of ["Escape", "Enter"]) {
    await cross.focus();
    // The second key comes as soon as the first gave the focus back, before the browser tells of `close`.
    await Promise.all([page.keyboard.press(close), page.keyboard.press("Enter")]);
    // Opened again, it has the focus in its first field. The one that was closed had it on the cross.
    await expect(dialog.locator("input:checked").first()).toBeFocused();
  }
});
