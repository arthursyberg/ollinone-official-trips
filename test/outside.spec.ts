import { expect, test } from "./harness/index.ts";

// `open` watches every page of every test, and fails the test if one asks any
// other address for anything. These check the watch itself.

test("a page can't ask another address for anything, and a try is noticed", async ({ signIn, open, outside }) => {
  const page = await open(await signIn("ana"));
  await page.evaluate(async () => {
    const add = (tag: string, attributes: Record<string, string>) =>
      document.head.append(Object.assign(document.createElement(tag), attributes));
    add("img", { src: "https://example.com/picture.png" });
    add("script", { src: "https://example.com/script.js" });
    add("link", { rel: "stylesheet", href: "https://example.com/style.css" });
    new FontFace("Elsewhere", "url(https://example.com/font.woff2)").load().catch(() => {});
    await fetch("https://example.com/data").catch(() => {});
  });

  await expect
    .poll(() => outside.filter((what) => what.includes("blocked by")).toSorted())
    .toEqual([
      "https://example.com/data (blocked by connect-src)",
      "https://example.com/font.woff2 (blocked by font-src)",
      "https://example.com/picture.png (blocked by img-src)",
      "https://example.com/script.js (blocked by script-src-elem)",
      "https://example.com/style.css (blocked by style-src-elem)",
    ]);
  outside.length = 0;
});

test("leaving Trips for another address is noticed too", async ({ signIn, open, outside }) => {
  const page = await open(await signIn("ana"));
  const elsewhere = "http://elsewhere.localhost:1/";
  await page.goto(elsewhere).catch(() => {});
  expect(outside).toEqual([elsewhere]);
  outside.length = 0;
});

test("every answer carries the policy", async ({ stranger, signIn }) => {
  const ana = await signIn("ana");
  for (const response of [
    await ana.api.get("/"),
    await ana.api.get("/api/me"),
    await ana.api.get("/api/nothing"),
    await stranger.get("/signed-out"),
    await stranger.get("/assets/nothing.js"),
  ]) {
    expect(response.headers()["content-security-policy"], response.url()).toContain("default-src 'none'");
    expect(response.headers()["x-content-type-options"], response.url()).toBe("nosniff");
    expect(response.headers()["cache-control"], response.url()).toBe("no-store");
  }
});
