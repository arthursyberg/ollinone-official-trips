import { expect, type APIResponse } from "@playwright/test";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";

export interface Pdf {
  /** The lines of each page from top to bottom. */
  pages: string[][];
  /** All of them, without the last line of each page, which is the same on every one. */
  lines: string[];
  title: string;
  /** How many letters none of its fonts has, which are drawn as an empty box. */
  boxes: number;
  /** The colors it is filled with, as `#rrggbb`. */
  colors: string[];
  /** The family of each font in it, such as `NotoSansCJKkr`. */
  fonts: string[];
}

/** Reads the PDF in an answer, which has to be one. */
export async function readPdf(response: APIResponse): Promise<Pdf> {
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toBe("application/pdf");
  return contentsOf(await response.body());
}

/** Reads a PDF, and checks that all of it is on its pages. */
export async function contentsOf(pdf: Buffer): Promise<Pdf> {
  const data = new Uint8Array(pdf);
  const file = await getDocument({ data, verbosity: 0, fontExtraProperties: true }).promise;
  const pages: string[][] = [];
  const [fonts, colors] = [new Set<string>(), new Set<string>()];
  let boxes = 0;
  for (let number = 1; number <= file.numPages; number++) {
    const page = await file.getPage(number);
    const [, , width, height] = page.view as [number, number, number, number];
    const lines = new Map<number, string>();
    for (const item of (await page.getTextContent()).items) {
      if (!("str" in item) || !item.str) continue;
      const [x, y] = [item.transform[4] as number, item.transform[5] as number];
      // Whatever isn't on the page would be lost on paper.
      expect(x, item.str).toBeGreaterThanOrEqual(0);
      expect(x + item.width, item.str).toBeLessThanOrEqual(width - 40);
      expect(y, item.str).toBeGreaterThan(0);
      expect(y, item.str).toBeLessThan(height);
      const line = Math.round(y);
      lines.set(line, (lines.get(line) ?? "") + item.str);
    }
    pages.push([...lines].sort(([a], [b]) => b - a).map(([, text]) => text.trim()));
    const { fnArray, argsArray } = await page.getOperatorList();
    for (const [i, operator] of fnArray.entries()) {
      if (operator === OPS.setFillRGBColor) colors.add(argsArray[i][0]);
      // The first glyph of every font is the box.
      if (operator === OPS.showText)
        boxes += argsArray[i][0].filter((glyph: { originalCharCode?: number }) => glyph.originalCharCode === 0).length;
      if (operator !== OPS.setFont) continue;
      const { name } = page.commonObjs.get(argsArray[i][0]) as { name: string };
      fonts.add(name.replace(/^[A-Z]{6}\+/, "").replace(/-.*/, ""));
    }
  }
  const { info } = await file.getMetadata();
  await file.loadingTask.destroy();
  const { Title: title } = info as { Title: string };
  return {
    pages,
    lines: pages.flatMap((lines) => lines.slice(0, -1)),
    title,
    boxes,
    colors: [...colors],
    fonts: [...fonts].sort(),
  };
}
