import type { CDPSession, Locator, Page } from "@playwright/test";

/** A picture of part of a page, to ask which colors are where. */
export class Picture {
  readonly width: number;
  readonly height: number;
  #pixels: number[];

  constructor(width: number, height: number, pixels: number[]) {
    this.width = width;
    this.height = height;
    this.#pixels = pixels;
  }

  /** The color at a point, as `#rrggbb`. */
  at(x: number, y: number): string {
    return `#${this.#pixels[y * this.width + x]!.toString(16).padStart(6, "0")}`;
  }

  /** How much of the picture has this color, or as good as this color, from 0 to 1. */
  share(color: string, within = { left: 0, right: 1 }): number {
    const wanted = parseInt(color.slice(1), 16);
    const [left, right] = [Math.round(within.left * this.width), Math.round(within.right * this.width)];
    let found = 0;
    for (let y = 0; y < this.height; y++)
      for (let x = left; x < right; x++) if (alike(this.#pixels[y * this.width + x]!, wanted)) found++;
    return found / (this.height * (right - left));
  }

  /** Which of these colors is met one after another, going from left to right. */
  sequence(colors: string[]): string[] {
    const met: string[] = [];
    let before = "";
    for (let x = 0; x < this.width; x++) {
      const column = { left: x / this.width, right: (x + 1) / this.width };
      const [share, color] = colors
        .map((color) => [this.share(color, column), color] as const)
        .sort((a, b) => b[0] - a[0])[0]!;
      const here = share > 0.1 ? color : "";
      // One column may only be the blend between two colors.
      if (here && here === before && met.at(-1) !== here) met.push(here);
      before = here;
    }
    return met;
  }
}

const alike = (a: number, b: number) =>
  [16, 8, 0].every((shift) => Math.abs(((a >> shift) & 255) - ((b >> shift) & 255)) < 6);

export async function pictureOf(page: Page, part: Locator): Promise<Picture> {
  const png = await part.screenshot({ animations: "disabled" });
  const { width, height, pixels } = await page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes]));
    const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    context.drawImage(image, 0, 0);
    const { data, width, height } = context.getImageData(0, 0, image.width, image.height);
    const pixels = Array.from(
      { length: width * height },
      (_, i) => (data[i * 4]! << 16) | (data[i * 4 + 1]! << 8) | data[i * 4 + 2]!,
    );
    return { width, height, pixels };
  }, png.toString("base64"));
  return new Picture(width, height, pixels);
}

/** The fonts the browser really draws the text in `part` with. */
export async function fontsOf(page: Page, part: Locator): Promise<{ name: string; ours: boolean }[]> {
  const browser: CDPSession = await page.context().newCDPSession(page);
  await browser.send("DOM.enable");
  await browser.send("CSS.enable");
  await part.evaluate((element) => element.setAttribute("data-asked", ""));
  const { root } = await browser.send("DOM.getDocument");
  const { nodeId } = await browser.send("DOM.querySelector", { nodeId: root.nodeId, selector: "[data-asked]" });
  const { fonts } = await browser.send("CSS.getPlatformFontsForNode", { nodeId });
  await part.evaluate((element) => element.removeAttribute("data-asked"));
  await browser.detach();
  return fonts.map((font) => ({ name: font.familyName, ours: font.isCustomFont }));
}

/** Answers `/photos/<colors>.svg` with a photo of those colors side by side, as `/photos/ff0000-0000ff.svg`. There is no `gone.svg`. */
export async function standInPhotos(page: Page) {
  await page.route("**/photos/*.svg", (route) => {
    if (route.request().url().endsWith("/gone.svg")) return route.fulfill({ status: 404 });
    const colors = /([^/]+)\.svg/.exec(route.request().url())![1]!.split("-");
    const stripes = colors.map((color, i) => `<rect x="${i * 100}" width="100" height="100" fill="#${color}"/>`);
    const size = `width="${colors.length * 100}" height="100"`;
    return route.fulfill({
      contentType: "image/svg+xml",
      body: `<svg xmlns="http://www.w3.org/2000/svg" ${size}>${stripes.join("")}</svg>`,
    });
  });
}
