import type { Page } from "@playwright/test";
import { expect, test as base } from "./harness/index.ts";
import { fontsOf, pictureOf, standInPhotos } from "./harness/pictures.ts";
import { screens } from "./harness/screens.ts";

// `/parts` is a page of a test build only. It shows every part of the look,
// with the name and photos it is asked for.
const test = base.extend<{ show: (name: string, photos?: string[], screen?: keyof typeof screens) => Promise<Page> }>({
  show: async ({ signIn, open }, use) => {
    const ana = await signIn("ana");
    await use(async (name, photos = [], screen = "computer") => {
      const page = await open(ana, "/signed-out", { viewport: screens[screen] });
      await standInPhotos(page);
      const query = new URLSearchParams({ name, photos: photos.map((photo) => `/photos/${photo}.svg`).join() });
      await page.goto(`/parts?${query}`);
      await expect(lettering(page).locator("svg text").first()).toBeAttached();
      return page;
    });
  },
});

const lettering = (page: Page) => page.getByRole("heading", { level: 1 });
const drawn = (page: Page, text: string) =>
  lettering(page).locator("svg > g > g > text").getByText(text.replaceAll(" ", ""), { exact: true });

const [red, blue, lime] = ["#ff0000", "#0000ff", "#00ff00"] as const;

test("no photos gives plain letters in the three colors of the set", async ({ show }) => {
  const page = await show("MAINE");
  const picture = await pictureOf(page, lettering(page));
  expect(picture.sequence(["#58aaa0", "#ff9d8a", "#ffd8c2"])).toEqual([
    "#58aaa0",
    "#ff9d8a",
    "#ffd8c2",
    "#58aaa0",
    "#ff9d8a",
  ]);
});

test("one photo runs across the whole name", async ({ show }) => {
  const page = await show("MAINE", ["ff0000-0000ff"]);
  const picture = await pictureOf(page, lettering(page));
  expect(picture.sequence([red, blue])).toEqual([red, blue]);
});

test("several photos take turns letter by letter", async ({ show }) => {
  const page = await show("MAINE", ["ff0000", "0000ff", "00ff00"]);
  const picture = await pictureOf(page, lettering(page));
  expect(picture.sequence([red, blue, lime])).toEqual([red, blue, lime, red, blue]);
});

test("a photo that doesn't load leaves the plain letters", async ({ show }) => {
  const page = await show("MAINE", ["gone"]);
  const picture = await pictureOf(page, lettering(page));
  expect(picture.share("#58aaa0")).toBeGreaterThan(0.02);
});

test("a long name wraps before it shrinks", async ({ show }) => {
  const short = await (await drawn(await show("Zealand", [], "small phone"), "ZEALAND").boundingBox())!;
  const page = await show("New Zealand", [], "small phone");
  const [top, bottom] = [await drawn(page, "NEW").boundingBox(), await drawn(page, "ZEALAND").boundingBox()];
  expect(bottom!.y).toBeGreaterThan(top!.y + top!.height / 2);
  expect(bottom!.height).toBeCloseTo(short!.height, 0);
});

const long = {
  "one long word": "Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch",
  "many words": "Three weeks through Bavaria, the Tyrol, Liechtenstein and back over the Großglockner",
  "a long word in another script": "Кременчуцькоолександрівське",
};
for (const [what, name] of Object.entries(long)) {
  test(`${what} stays readable at 320 pixels`, async ({ show }) => {
    const page = await show(name, [], "small phone");
    const lines = lettering(page).locator("svg > g > g > text");
    for (const line of await lines.all()) {
      const box = (await line.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(320);
      expect(await line.evaluate((text) => parseFloat(getComputedStyle(text).fontSize))).toBeGreaterThanOrEqual(20);
    }
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  });
}

const accents = {
  Malmö: "MALMO",
  Łódź: "ŁODZ",
  "Đà Nẵng": "DA NANG",
  "São Tomé": "SAO TOME",
  İzmir: "IZMIR",
  Għarb: "GHARB",
  "Straße 1": "STRASSE 1",
};
for (const [name, letters] of Object.entries(accents)) {
  test(`${name} is lettered as ${letters}, and spelled in full for screen readers`, async ({ show }) => {
    const page = await show(name);
    expect(await fontsOf(page, drawn(page, letters))).toEqual([{ name: "Bowlby One", ours: true }]);
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  });
}

for (const [name, letters] of Object.entries({ Москва: "МОСКВА", ガーナ: "ガーナ", Αθήνα: "ΑΘΗΝΑ", مراكش: "مراكش" })) {
  test(`${name}, which the font can't draw, uses the browser's own heavy font`, async ({ show }) => {
    const page = await show(name, ["ff0000"]);
    const text = drawn(page, letters);
    expect((await fontsOf(page, text)).map((font) => font.ours)).not.toContain(true);
    expect(await text.evaluate((text) => getComputedStyle(text).fontWeight)).toBe("900");
    expect((await pictureOf(page, lettering(page))).share(red)).toBeGreaterThan(0.02);
  });
}
