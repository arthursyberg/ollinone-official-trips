import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./harness/index.ts";
import { fontsOf, pictureOf } from "./harness/pictures.ts";
import { settled } from "./harness/screens.ts";

/** Ground, second and shape of each color set, from the spec's table. */
const sets: Record<string, [ground: string, second: string, shape: string]> = {
  Coral: ["#f0503c", "#2f7f74", "#ffe9d6"],
  Lagoon: ["#2fb3a3", "#ff8f7d", "#fff0dc"],
  Plum: ["#6b2454", "#f0784f", "#ffc9a8"],
  Moss: ["#3f7a4b", "#f3b6c0", "#fbe7d0"],
  Rose: ["#f7a8b4", "#b3263f", "#fff3ec"],
  Clay: ["#d9703a", "#7a2b2f", "#f8dcb4"],
  Mint: ["#a9dcc6", "#e2553f", "#fffaf0"],
  Lilac: ["#c5aee0", "#2f6b57", "#ffe6dc"],
};
const backgrounds = [
  ...["Sun and stripe", "Rays", "Rings", "Quarter circles", "Triangles"],
  ...["Scallops", "Slanted stripes", "Arches", "Steps", "Half circles"],
];

for (const [set, [ground, second, shape]] of Object.entries(sets)) {
  test(`${set} goes with any background, which gives 10 Looks`, async ({ signIn, open }) => {
    const page = await open(await signIn("ana"), "/parts/looks");
    const seen = new Set<string>();
    for (const background of backgrounds) {
      const look = `${set}, ${background}`;
      const picture = await pictureOf(page, page.getByRole("img", { name: look, exact: true }));
      const shares = [ground, second, shape].map((color) => picture.share(color));
      for (const share of shares) expect(share, look).toBeGreaterThan(0.02);
      seen.add(shares.join());
    }
    expect(seen.size, "different backgrounds").toBe(10);
  });
}

test("every font comes from Trips itself", async ({ signIn, open }) => {
  const page = await open(await signIn("ana"), "/parts?name=Maine");
  // A card is drawn once it is near the screen.
  await page.locator(".greetings").first().scrollIntoViewIfNeeded();
  const texts = {
    "Pemaquid Point Lighthouse": ["Figtree Light"],
    "Add a booking": ["Bowlby One"],
    "Greetings from": ["Yellowtail"],
    "Eleven sails came round the point at once.": ["Nanum Pen"],
    // Figtree would squash these accents.
    "Such as Huế or Đà Nẵng": ["Figtree Light", "Be Vietnam Pro"],
  };
  for (const [text, fonts] of Object.entries(texts)) {
    const drawn = await fontsOf(page, page.locator("svg text, h2, strong, p").filter({ hasText: text }).first());
    expect(drawn.map(({ name }) => name).toSorted(), text).toEqual(fonts.toSorted());
    expect(
      drawn.every(({ ours }) => ours),
      text,
    ).toBe(true);
  }
});

for (const set of Object.keys(sets)) {
  test(`text reaches a contrast of 4.5 to 1 in ${set}`, async ({ signIn, open }) => {
    const page = await open(await signIn("ana"), `/parts?colors=${set.toLowerCase()}`, { reducedMotion: "reduce" });
    await expect(page.getByRole("heading", { name: "Maine", exact: true })).toBeVisible();
    await expectContrast(page);
    await page.getByRole("button", { name: "Change the look" }).click();
    await expectContrast(page);
    await page.getByRole("button", { name: "Close" }).click();
    await page.getByRole("button", { name: "More for Pemaquid Point Lighthouse" }).click();
    await expectContrast(page);
  });
}

async function expectContrast(page: Page) {
  const axe = new AxeBuilder({ page }).options({ runOnly: ["color-contrast"] });
  // The lettering is a picture. Its light edge and dark block set it off from anything.
  await settled(page);
  const { violations, incomplete, passes } = await axe.exclude("h1 svg").exclude(".greetings svg").analyze();
  expect(violations.flatMap(({ nodes }) => nodes.map(({ failureSummary }) => failureSummary))).toEqual([]);
  // What axe couldn't work out would otherwise pass unseen.
  expect(incomplete.flatMap(({ nodes }) => nodes.map(({ target, any }) => [target, any[0]?.message]))).toEqual([]);
  expect(passes[0]!.nodes.length).toBeGreaterThan(3);
}
