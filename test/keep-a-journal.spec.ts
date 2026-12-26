import type { Locator, Page } from "@playwright/test";
import { expect, lose, test } from "./harness/index.ts";
import { expectNoMetadata, Maine, partsOf, photo } from "./harness/journal.ts";
import { fitsEveryScreen, screens, tabTo } from "./harness/screens.ts";

const phone = { hasTouch: true, isMobile: true, viewport: screens["small phone"] };

const button = (within: Page | Locator, name: string | RegExp) =>
  within.getByRole("button", { name, exact: typeof name === "string" });
const day = (page: Page, number: number) => page.getByRole("region", { name: `Day ${number}`, exact: true });
const dialog = (page: Page) => page.getByRole("dialog");
const panel = (page: Page) => page.getByRole("region", { name: /^Adding|^Not added/ });
const pick = (page: Page, ...names: string[]) =>
  page
    .getByLabel("Photos", { exact: true })
    .setInputFiles(names.map((name) => ({ name, mimeType: "image/jpeg", buffer: photo(name) })));
const ready = (page: Page) => expect(button(panel(page), "Add to the journal")).toBeEnabled({ timeout: 15_000 });

test("a note is written, changed, moved and removed with touch alone", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const maine = await Maine.start(nora);
  await maine.stop(maine.days[2]!, "Pemaquid Point");
  const page = await open(nora, maine.page, phone);
  await page.getByRole("link", { name: "Journal" }).tap();
  await expect(page.getByText("Nothing in the journal yet")).toBeVisible();

  await button(page, "Add a note").tap();
  await dialog(page).getByLabel("Note").fill("First lighthouse before lunch.");
  await button(dialog(page), "Add it").tap();
  await expect(dialog(page)).toBeHidden();
  await expect(day(page, 1)).toContainText("Saturday 12 September");
  await expect(day(page, 1).getByRole("listitem")).toHaveText(/First lighthouse before lunch\.\s*Nora/);

  await button(page, "More for the note by Nora").tap();
  await button(page, "Edit").tap();
  await dialog(page).getByLabel("Note").fill("Third lighthouse.");
  await dialog(page).getByLabel("Day").selectOption("Day 3, Mon 14 Sep");
  await dialog(page).getByLabel("Stop").selectOption("Pemaquid Point");
  await button(dialog(page), "Save").tap();
  await expect(day(page, 3).getByRole("listitem")).toHaveText(/Third lighthouse\.\s*Nora, at Pemaquid Point/);
  await expect(day(page, 1)).toBeHidden();

  await button(page, "More for the note by Nora, at Pemaquid Point").tap();
  await button(page, "Remove this note").tap();
  await button(dialog(page), "Remove it").tap();
  await expect(page.getByText("Nothing in the journal yet")).toBeVisible();
});

test("photos go to the Day and Town they were taken in, upright, shrunk, and without anything but their pixels", async ({
  signIn,
  open,
}) => {
  const nora = await signIn("Nora");
  const maine = await Maine.start(nora);
  const page = await open(nora, `${maine.page}/journal`);
  const sent: { url: string; body: string | null }[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST") sent.push({ url: request.url(), body: request.postData() });
  });
  // Playwright can't tell what is in a form with files, so the page itself notes what it sends.
  await page.evaluate(() => {
    const send = XMLHttpRequest.prototype.send;
    const noted: string[] = [];
    Object.assign(window, { noted });
    XMLHttpRequest.prototype.send = function (form) {
      void new Response(form as FormData)
        .arrayBuffer()
        .then((body) => noted.push(new TextDecoder("latin1").decode(body)));
      send.call(this, form);
    };
  });
  await pick(page, "camera.jpg", "first-day.jpg", "phone.webp", "no-location.png", "plain.jpg", "iphone.heic");
  await ready(page);
  await expect(panel(page).getByRole("heading")).toHaveText("Adding 5 photos");
  await expect(panel(page)).toContainText("These were taken on 12 September near Portland, so they go here:");
  await expect(panel(page)).toContainText("Day 1, Portland");
  await expect(panel(page)).toContainText("This was taken on 13 September near Stonington, so it goes here:");
  await expect(panel(page)).toContainText("Day 2, Stonington");
  await expect(panel(page)).toContainText("This was taken on 14 September, so it goes here:");
  await expect(panel(page)).toContainText("the date isn’t in the file");
  await expect(panel(page).getByRole("alert")).toContainText(/iphone\.heic can’t be opened .* JPEG, PNG, WebP/);
  await button(panel(page), "Dismiss iphone.heic").click();

  await button(panel(page), "Add to the journal").click();
  await expect(panel(page)).toBeHidden({ timeout: 15_000 });
  await expect(day(page, 1).getByRole("listitem")).toHaveCount(3);
  await expect(day(page, 2).getByRole("listitem")).toContainText("Nora, in Stonington");
  await expect(day(page, 2)).toContainText("Sunday 13 September, Stonington");
  await expect(day(page, 3).getByRole("listitem")).toHaveCount(1);

  // Turned: 2800 x 2100 with a note to turn it became 1920 x 2560.
  const camera = (await maine.journal(nora)).find(({ town }) => town?.name === "Stonington")!;
  expect(camera.photo).toEqual({ width: 1920, height: 2560 });
  for (const entry of await maine.journal(nora)) {
    for (const size of ["", "/small"]) {
      const file = await (await nora.api.get(`${maine.at}/photos/${entry.id}${size}`)).body();
      expectNoMetadata(file);
      const { width, height } = partsOf(file);
      expect(Math.max(width, height)).toBeLessThanOrEqual(size ? 1024 : 2560);
    }
  }
  const top = await page.evaluate(async (path) => {
    const image = await createImageBitmap(await (await fetch(path)).blob());
    const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    context.drawImage(image, 0, 0);
    return [0.25, 0.75].map((at) => [...context.getImageData(image.width / 2, image.height * at, 1, 1).data]);
  }, `${maine.at}/photos/${camera.id}`);
  // Blue on top and orange below, as it was held.
  expect(top[0]![2]).toBeGreaterThan(150);
  expect(top[1]![0]).toBeGreaterThan(180);

  // The browser took the metadata out before anything left it, and asked once for each place.
  const uploads = await page.evaluate(() => (window as unknown as { noted: string[] }).noted);
  expect(uploads).toHaveLength(5);
  for (const body of uploads) {
    expect(body).toContain("JFIF");
    for (const secret of ["SECRET", "Exif", "adobe", ".jpg", "44.1", "43.6"]) expect(body).not.toContain(secret);
  }
  const places = sent.filter(({ url }) => url.endsWith("/towns/nearest")).map(({ body }) => JSON.parse(body!));
  expect(places).toEqual([
    { lat: 44.156, lon: -68.667 },
    { lat: 43.659, lon: -70.257 },
  ]);
  expect(sent).toHaveLength(uploads.length + places.length);
});

test("where photos go can be changed before and after they are added", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const maine = await Maine.start(nora);
  await maine.stop(maine.days[3]!, "Camden harbor");
  const page = await open(nora, `${maine.page}/journal`);
  await pick(page, "camera.jpg", "first-day.jpg");
  await ready(page);
  await button(panel(page), "Leave out first-day.jpg").click();
  await button(panel(page), /^Change/).click();
  await dialog(page).getByLabel("Day").selectOption("Day 4, Tue 15 Sep");
  await dialog(page).getByLabel("Stop").selectOption("Camden harbor");
  await button(dialog(page), "Change").click();
  await dialog(page).getByLabel("Find a town").fill("Camden, Maine");
  await button(dialog(page), /^Camden/)
    .first()
    .click();
  await button(dialog(page), "Use this").click();
  await expect(panel(page)).toContainText("Day 4, Camden harbor, Camden");
  await expect(panel(page)).not.toContainText("taken on");
  await button(panel(page), "Add to the journal").click();
  await expect(day(page, 4).getByRole("listitem")).toContainText("Nora, at Camden harbor");

  await button(page, "More for Photo by Nora, at Camden harbor").click();
  await button(page, "Edit").click();
  await dialog(page).getByLabel("What it shows").fill("Blue over orange");
  await dialog(page).getByLabel("Day").selectOption("Day 1, Sat 12 Sep");
  await button(dialog(page), "Change").click();
  await button(dialog(page), "No town").click();
  await button(dialog(page), "Save").click();
  await expect(day(page, 1).getByRole("img", { name: "Blue over orange" })).toBeVisible();
  await expect(day(page, 1).getByRole("listitem")).toContainText(/Open large\s*Nora\s/);
  expect(await maine.journal(nora)).toMatchObject([{ day: maine.days[0], stop: null, town: null }]);
});

test("a date outside the Trip, or a Trip without dates, leaves the Day to choose", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const [later, undated] = [
    await Maine.start(nora, { startsOn: "2027-01-01" }),
    await Maine.start(nora, { startsOn: null }),
  ];
  for (const [{ page: address }, why] of [
    [later, "which isn’t a day of this trip"],
    [undated, "and this trip has no dates"],
  ] as const) {
    const page = await open(nora, `${address}/journal`);
    await pick(page, "camera.jpg");
    await ready(page);
    await expect(panel(page)).toContainText(
      `This was taken on 13 September near Stonington, ${why}. Check where it goes:`,
    );
    await expect(panel(page)).toContainText("Day 1, Stonington");
  }
});

test("each photo shows its progress, one that fails doesn't stop the rest, and other tabs can be used meanwhile", async ({
  signIn,
  open,
}) => {
  const nora = await signIn("Nora");
  const maine = await Maine.start(nora);
  const page = await open(nora, `${maine.page}/journal`);
  let letGo = () => {};
  const held = new Promise<void>((resolve) => (letGo = resolve));
  let asked = 0;
  await page.route("**/photos", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const mine = ++asked;
    if (mine === 1) return route.abort();
    if (mine === 2) await held;
    return route.continue();
  });
  await pick(page, "first-day.jpg", "camera.jpg", "no-location.png");
  await ready(page);
  await button(panel(page), "Add to the journal").click();
  await expect(panel(page).getByRole("progressbar", { name: "Sending camera.jpg" })).toBeVisible();
  await expect(panel(page).getByRole("listitem").filter({ hasText: "Not added" })).toHaveCount(1);
  await expect(button(panel(page), /^Adding . of 3/)).toBeDisabled();

  await page.getByRole("link", { name: "Plan" }).click();
  await expect(page.getByRole("heading", { name: "Ideas" })).toBeVisible();
  letGo();
  await expect.poll(async () => (await maine.journal(nora)).length).toBe(2);
  await page.getByRole("link", { name: "Journal" }).click();
  await expect(panel(page).getByRole("alert")).toContainText("1 photo didn’t make it.");
  await button(panel(page), "Try again").click();
  await expect(panel(page)).toBeHidden();
  await expect(day(page, 1).getByRole("listitem")).toHaveCount(1);
  expect(await maine.journal(nora)).toHaveLength(3);
});

test("a photo whose answer was lost is added once", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const maine = await Maine.start(nora);
  const page = await open(nora, `${maine.page}/journal`);
  let lost = false;
  await page.route("**/photos", async (route) => {
    if (lost || route.request().method() !== "POST") return route.fallback();
    lost = true;
    await route.fetch();
    return route.abort();
  });
  await pick(page, "first-day.jpg");
  await ready(page);
  await button(panel(page), "Add to the journal").click();
  await button(panel(page), "Try again").click();
  await expect(panel(page)).toBeHidden();
  await expect(day(page, 1).getByRole("listitem")).toHaveCount(1);
});

test("photos are picked, sent and described with the keyboard alone", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const maine = await Maine.start(nora);
  const page = await open(nora, `${maine.page}/journal`);
  const press = async (name: string | RegExp) => {
    await tabTo(page, button(page, name));
    await page.keyboard.press("Enter");
  };
  const choosing = page.waitForEvent("filechooser");
  await press("Add photos");
  const chooser = await choosing;
  expect(chooser.isMultiple()).toBe(true);
  await chooser.setFiles({ name: "camera.jpg", mimeType: "image/jpeg", buffer: photo("camera.jpg") });
  await ready(page);
  await press("Add to the journal");
  await expect(day(page, 2).getByRole("listitem")).toHaveCount(1);
  await press("More for Photo by Nora, in Stonington");
  await press("Edit");
  await expect(dialog(page).getByLabel("What it shows")).toBeFocused();
  await page.keyboard.type("Blue over orange");
  await press("Save");
  await expect(day(page, 2).getByRole("img", { name: "Blue over orange" })).toBeVisible();
});

test("photos being added stay on the page when the session ends", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const maine = await Maine.start(nora);
  const page = await open(nora, `${maine.page}/journal`, phone);
  await pick(page, "first-day.jpg");
  await ready(page);
  expect((await nora.api.post("/auth/sign-out", { data: { everywhere: true } })).status()).toBe(200);
  await button(panel(page), "Add to the journal").tap();
  await expect(panel(page).getByRole("alert")).toContainText("You’re signed out of Trips. The photos are still here");
  await expect(panel(page).getByRole("img", { name: "first-day.jpg" })).toBeVisible();
});

/** A Journal with three photos, `Red`, one without a description, and `Green`. */
async function album(nora: Parameters<typeof Maine.start>[0]) {
  const maine = await Maine.start(nora);
  await maine.photo(nora, maine.days[0]!, { text: "Red" });
  await maine.note(nora, maine.days[0]!, "Between two photos");
  await maine.photo(nora, maine.days[0]!, {}, photo("print.jpg"));
  await maine.photo(nora, maine.days[2]!, { text: "Green" }, photo("first-day.jpg"));
  return maine;
}
const large = (page: Page, name: string) => dialog(page).getByRole("img", { name, exact: true });

test("photos open large and are stepped through with the keyboard alone", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const page = await open(nora, `${(await album(nora)).page}/journal`);
  const opener = button(page, "Red Open large");
  await tabTo(page, opener);
  await page.keyboard.press("Enter");
  await expect(large(page, "Red")).toBeVisible();
  await expect(dialog(page)).toContainText("1 of 3");
  await page.keyboard.press("ArrowLeft");
  await expect(large(page, "Red")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(large(page, "Photo by Nora")).toBeVisible();
  await tabTo(page, button(dialog(page), "Next photo"));
  await page.keyboard.press("Enter");
  await expect(large(page, "Green")).toBeVisible();
  // It is the large one, and not the small one stretched.
  expect(
    await large(page, "Green").evaluate((image: HTMLImageElement) => image.decode().then(() => image.naturalWidth)),
  ).toBe(1600);
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toContainText("3 of 3");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await expect(opener).toBeFocused();
  // It opens again however soon that is.
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter");
  await expect(large(page, "Red")).toBeVisible();
  await expect(dialog(page)).toContainText("1 of 3");
});

test("photos are stepped through with a swipe or a button by touch, and with the mouse", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const { page: address } = await album(nora);
  const page = await open(nora, `${address}/journal`, phone);
  await button(page, "Red Open large").tap();
  const touch = await page.context().newCDPSession(page);
  const swipe = async (from: number, to: number) => {
    const at = (x: number) => [{ x, y: 250 }];
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(from) });
    for (let step = 1; step <= 8; step++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      const touchPoints = at(from + ((to - from) * step) / 8);
      await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints });
    }
    // A finger that lifts at full speed flings the page, and Chromium spends the next tap on stopping that.
    await new Promise((resolve) => setTimeout(resolve, 150));
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  await button(dialog(page), "Next photo").tap();
  await expect(dialog(page)).toContainText("2 of 3");
  await button(dialog(page), "Previous photo").tap();
  await expect(dialog(page)).toContainText("1 of 3");
  await swipe(280, 60);
  await expect(dialog(page)).toContainText("2 of 3");
  await swipe(60, 280);
  await expect(dialog(page)).toContainText("1 of 3");
  await button(dialog(page), "Close").tap();
  await expect(dialog(page)).toBeHidden();

  const mouse = await open(nora, `${address}/journal`);
  await button(mouse, "Green Open large").click();
  await button(dialog(mouse), "Previous photo").click();
  await expect(large(mouse, "Photo by Nora")).toBeVisible();
});

test("a Viewer sees everything and can change nothing, and an Editor only their own", async ({ signIn, open }) => {
  const [nora, theo, june] = [await signIn("Nora"), await signIn("Theo"), await signIn("June")];
  const maine = await album(nora);
  await maine.share(theo, "viewer");
  await maine.share(june, "editor");
  await maine.note(june, maine.days[1]!, "Mine");
  const viewer = await open(theo, `${maine.page}/journal`);
  await expect(viewer.getByRole("listitem").filter({ hasText: "Nora" })).toHaveCount(4);
  const names = await viewer.getByRole("main").getByRole("button").allTextContents();
  expect(names.map((name) => name.trim())).toEqual(["Itinerary PDF", "Open large", "Open large", "Open large"]);

  const editor = await open(june, `${maine.page}/journal`);
  await expect(button(editor, /^More for (?!this trip)/)).toHaveCount(1);
  await button(editor, "More for the note by June").click();
  await expect(button(editor, "Edit")).toBeVisible();
  const owner = await open(nora, `${maine.page}/journal`);
  await expect(button(owner, /^More for (?!this trip)/)).toHaveCount(5);
  await button(owner, "More for the note by June").click();
  await expect(button(owner, "Remove this note")).toBeVisible();
  await expect(button(owner, "Edit")).toBeHidden();
});

test("others see an entry at once, and whose it is as long as they are there", async ({ signIn, open, hub }) => {
  const [nora, theo, june] = [await signIn("Nora"), await signIn("Theo"), await signIn("June")];
  const maine = await Maine.start(nora);
  for (const person of [theo, june]) await maine.share(person, "editor");
  const page = await open(nora, `${maine.page}/journal`);
  await expect(page.getByText("Nothing in the journal yet")).toBeVisible();
  await maine.note(theo, maine.days[0]!, "Pepper mill");
  await maine.note(june, maine.days[0]!, "Salt mill");
  const entries = day(page, 1).getByRole("listitem");
  await expect(entries).toHaveText([/Pepper mill\s*Theo/, /Salt mill\s*June/]);
  await maine.unshare(theo);
  await hub.sendNotice({ subject: june.id });
  await expect(entries).toHaveText([/Pepper mill\s*Removed user/, /Salt mill\s*Deleted user/]);
  await maine.share(theo, "viewer");
  await expect(entries).toHaveText([/Pepper mill\s*Theo/, /Salt mill\s*Deleted user/]);
});

test("a Day with entries says what is in the way of removing it", async ({ signIn, open }) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const maine = await Maine.start(nora);
  await maine.share(theo, "editor");
  await maine.note(nora, maine.days[0]!, "One");
  await maine.note(theo, maine.days[0]!, "Two");
  await maine.photo(theo, maine.days[0]!);
  const page = await open(nora, maine.page);
  await button(page, "More for Day 1").click();
  await button(page, /^Remove Day 1/).click();
  await expect(page.getByRole("alert")).toContainText(
    "Day 1 can’t be removed yet. It has 2 notes and 1 photo by you and Theo in the Journal",
  );
  await page.getByRole("alert").getByRole("link", { name: "Journal" }).click();
  await expect(day(page, 1).getByRole("listitem")).toHaveCount(3);
});

test("what is typed stays when it can't be saved, and when someone removes the note meanwhile", async ({
  signIn,
  open,
}) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const maine = await Maine.start(nora);
  await maine.share(theo, "editor");
  const id = await maine.note(theo, maine.days[0]!, "Pepper mill");
  const page = await open(theo, `${maine.page}/journal`);
  await button(page, "More for the note by Theo").click();
  await button(page, "Edit").click();
  await dialog(page).getByLabel("Note").fill("Salt mill");
  await lose(page, "PATCH");
  await button(dialog(page), "Save").click();
  await expect(dialog(page).getByRole("alert")).toContainText("What you typed is still here");
  expect(await maine.remove(nora, id)).toBe(204);
  await expect(dialog(page).getByRole("alert")).toContainText("Someone removed this note");
  await expect(dialog(page).getByLabel("Note")).toHaveValue("Salt mill");
  await button(dialog(page), "Add it").click();
  await expect(day(page, 1).getByRole("listitem")).toHaveText(/Salt mill\s*Theo/);
});

test("the Journal, its forms, the photos being added and the large photo fit every screen", async ({
  signIn,
  open,
}) => {
  test.slow();
  const nora = await signIn("Nora");
  const maine = await album(nora);
  await maine.stop(maine.days[0]!, "Lighthouse");
  await maine.note(nora, maine.days[1]!, "Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch".repeat(3));
  const page = await open(nora, `${maine.page}/journal`);
  await expect(page.getByRole("img", { name: "Green" })).toBeVisible();
  await fitsEveryScreen(page);
  await button(page, "Red Open large").click();
  await fitsEveryScreen(page);
  await page.keyboard.press("Escape");
  await button(page, "Add a note").click();
  await fitsEveryScreen(page);
  await page.keyboard.press("Escape");
  await lose(page, "POST", "**/photos");
  await pick(page, "camera.jpg", "first-day.jpg", "phone.webp", "iphone.heic");
  await ready(page);
  await fitsEveryScreen(page);
  await button(panel(page), "Add to the journal").click();
  await expect(panel(page).getByText("Not added")).toBeVisible();
  await expect(button(panel(page), "Try again")).toBeVisible();
  await fitsEveryScreen(page);
});

test("a photo that couldn't be loaded says so, small and large, and can be asked for again", async ({
  signIn,
  open,
}) => {
  const nora = await signIn("Nora");
  const maine = await Maine.start(nora);
  await maine.photo(nora, maine.days[0]!, { text: "Red" });
  const page = await open(nora, "/about");
  let lost = true;
  await page.route("**/api/**/photos/**", (route) => (lost ? route.abort() : route.fallback()));
  await page.goto(`${maine.page}/journal`);
  const problem = page.getByRole("alert");
  await expect(problem).toContainText("This photo couldn’t be loaded.");
  await fitsEveryScreen(page);
  lost = false;
  await button(page, "Try again").click();
  const red = page.getByRole("img", { name: "Red" });
  await expect.poll(() => red.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await expect(problem).toHaveCount(0);
  lost = true;
  await button(page, "Red Open large").click();
  await expect(dialog(page).getByRole("alert")).toContainText("This photo couldn’t be loaded.");
  await fitsEveryScreen(page);
  lost = false;
  await button(dialog(page), "Try again").click();
  await expect(large(page, "Red")).toBeVisible();
  await expect(dialog(page).getByRole("alert")).toHaveCount(0);
});
