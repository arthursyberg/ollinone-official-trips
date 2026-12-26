import type { Locator, Page } from "@playwright/test";

/** The button with exactly this name, or one that a pattern fits. */
export const button = (within: Page | Locator, name: string | RegExp) =>
  within.getByRole("button", { name, exact: typeof name === "string" });
