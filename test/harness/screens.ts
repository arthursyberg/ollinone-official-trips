import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page } from "@playwright/test";

/** The screens Trips has to work on, in CSS pixels. */
export const screens = {
  "small phone": { width: 320, height: 568 },
  phone: { width: 375, height: 812 },
  "phone, sideways": { width: 812, height: 375 },
  tablet: { width: 768, height: 1024 },
  computer: { width: 1440, height: 900 },
  "4K television": { width: 3840, height: 2160 },
};

/** Checks what every page must do on every screen: not scroll sideways, and pass the accessibility checks. */
export async function fitsEveryScreen(page: Page) {
  for (const [name, size] of Object.entries(screens)) {
    await page.setViewportSize(size);
    const { content, screen } = await page.evaluate(() => ({
      content: document.documentElement.scrollWidth,
      screen: document.documentElement.clientWidth,
    }));
    expect(content, `the page's width on a ${name}`).toBeLessThanOrEqual(screen);
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations, `accessibility on a ${name}`).toEqual([]);
  }
}

/** Presses Tab until `target` has the focus, as someone without a mouse does. */
export async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  for (let i = 0; i < 100; i++) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("the keyboard can't reach it");
}
