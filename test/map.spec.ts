import type { Locator, Page } from "@playwright/test";
import { expect, lose, test, type Person } from "./harness/index.ts";
import { Maine } from "./harness/journal.ts";
import { pictureOf } from "./harness/pictures.ts";
import { towns } from "./harness/route.ts";
import { fitsEveryScreen, screens, tabTo } from "./harness/screens.ts";

const coral = { sea: "#58aaa0", land: "#ffd9c2", route: "#c13424" };
const plum = { sea: "#e58fb4", land: "#ffe0cd" };
/** Views change at once, so that a test needn't wait for them. */
const calm = { reducedMotion: "reduce" } as const;

const map = (page: Page) => page.getByRole("application", { name: "Map of the trip" });
const marker = (page: Page, name: string) => map(page).getByRole("button", { name, exact: true });
/** A Town in the list, which has the same name as its marker. */
const row = (page: Page, name: string) =>
  page.getByRole("listitem").filter({ has: page.getByRole("heading", { name }) });
const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();

async function middle(part: Locator) {
  const { x, y, width, height } = (await part.boundingBox())!;
  return { x: x + width / 2, y: y + height / 2 };
}
/** How far apart two markers are, in pixels, which tells the zoom. */
async function between(page: Page, one: string, other: string) {
  const [a, b] = [await middle(marker(page, one)), await middle(marker(page, other))];
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Six days in four Towns, as in the design, in the colors of Coral. */
async function maine(nora: Person) {
  const trip = await Maine.start(nora, { days: 6 });
  await wear(nora, trip, "coral");
  const stops: [number, string, number, string?][] = [
    [0, "Lobster by the pier", towns.portland, "18:00"],
    [1, "Head Light", towns.portland],
    [2, "Pemaquid Point", towns.bristol],
    [3, "Two-hour schooner sail", towns.camden, "11:30"],
    [3, "Breakfast by the harbor", towns.camden, "09:00"],
    [4, "Camden Hills State Park", towns.camden],
    [5, "Granite Museum", towns.stonington],
  ];
  for (const [day, name, town, time] of stops) await trip.stop(trip.days[day]!, name, { town, time: time ?? null });
  return trip;
}
async function wear(nora: Person, trip: Maine, colors: string) {
  const response = await nora.api.patch(`${trip.at}/look`, { data: { colors, background: "sun" } });
  expect(response.status()).toBe(204);
}
async function fly(nora: Person, trip: Maine, town: number, endTown: number, date = "2026-09-12") {
  const data = { kind: "flight", name: "Our flight", startsOn: date, endsOn: date, town, endTown };
  expect((await nora.api.post(`${trip.at}/bookings`, { data })).status()).toBe(201);
}

test("each Town has a marker, and opening it lists what happens there by Day", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const trip = await maine(nora);
  const inn = { kind: "stay", name: "Harbor inn", startsOn: "2026-09-15", startTime: "16:00", endsOn: "2026-09-17" };
  expect((await nora.api.post(`${trip.at}/bookings`, { data: { ...inn, town: towns.camden } })).status()).toBe(201);
  const page = await open(nora, trip.page, calm);
  await page.getByRole("link", { name: "Map" }).click();
  await expect(page.getByRole("heading", { name: "Four towns" })).toBeVisible();
  for (const name of ["1 Portland", "2 Bristol", "3 Camden", "4 Stonington"])
    await expect(marker(page, name)).toBeInViewport();

  await expect(row(page, "Portland")).toContainText("Days 1 and 2, 2 stops");
  await expect(row(page, "Camden")).toContainText("Days 4 to 6, 3 stops, 1 booking");
  await marker(page, "3 Camden").click();
  await expect(marker(page, "3 Camden")).toHaveAttribute("aria-expanded", "true");
  await expect(row(page, "Camden").getByRole("listitem")).toHaveText([
    "09:00 Breakfast by the harbor",
    "11:30 Two-hour schooner sail",
    "16:00 Harbor inn, check in",
    "Camden Hills State Park",
    "Harbor inn, night",
    "Harbor inn, check out",
  ]);
  await expect(row(page, "Camden").getByRole("heading", { level: 4 })).toHaveText([
    "Day 4, Tue 15 Sep",
    "Day 5, Wed 16 Sep",
    "Day 6, Thu 17 Sep",
  ]);
  // One at a time, and a second press closes it.
  await marker(page, "1 Portland").click();
  await expect(page.getByText("Lobster by the pier")).toBeVisible();
  await expect(page.getByText("Two-hour schooner sail")).toBeHidden();
  await marker(page, "1 Portland").click();
  await expect(page.getByText("Lobster by the pier")).toBeHidden();
});

test("the map is drawn in the colors of the Look, with the Route on it", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const trip = await maine(nora);
  const page = await open(nora, `${trip.page}/map`, calm);
  await expect(async () => {
    const picture = await pictureOf(page, map(page));
    expect(picture.share(coral.sea)).toBeGreaterThan(0.2);
    expect(picture.share(coral.land)).toBeGreaterThan(0.2);
    expect(picture.share(coral.route)).toBeGreaterThan(0.003);
  }).toPass();
  // Someone else changes it.
  await wear(nora, trip, "plum");
  await expect(async () => {
    const picture = await pictureOf(page, map(page));
    expect(picture.share(plum.sea)).toBeGreaterThan(0.2);
    expect(picture.share(plum.land)).toBeGreaterThan(0.2);
    expect(picture.share(coral.sea)).toBeLessThan(0.01);
  }).toPass();
  // It has them from the start too.
  await page.reload();
  await expect(marker(page, "1 Portland")).toBeVisible();
  await expect(async () => {
    expect((await pictureOf(page, map(page))).share(plum.sea)).toBeGreaterThan(0.2);
  }).toPass();
});

test("a page loads only the part of the map it shows, in the detail it shows", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const trip = await maine(nora);
  const page = await open(nora, trip.page, calm);
  const asked: string[] = [];
  let bytes = 0;
  page.on("response", async (response) => {
    if (!response.url().includes("/api/map/")) return;
    asked.push(response.url());
    bytes += Number(response.headers()["content-length"] ?? 0);
  });
  await page.getByRole("link", { name: "Map" }).click();
  await expect(marker(page, "1 Portland")).toBeVisible();
  await page.waitForLoadState("networkidle");
  // All of it is 5.5 MB, in 2,500 pieces.
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.length).toBeLessThanOrEqual(12);
  expect(bytes).toBeLessThan(300_000);
  // The same part isn't asked for twice.
  await press(page, "Zoom in");
  await press(page, "Zoom out");
  await page.waitForLoadState("networkidle");
  expect(new Set(asked).size).toBe(asked.length);
});

test("a Trip over the Pacific goes the short way round", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const trip = await Maine.start(nora);
  await wear(nora, trip, "coral");
  await fly(nora, trip, towns.tokyo, towns.sanFrancisco);
  const page = await open(nora, `${trip.page}/map`, calm);
  const [tokyo, sanFrancisco] = [marker(page, "1 Tokyo"), marker(page, "2 San Francisco")];
  await expect(tokyo).toBeInViewport();
  const [west, east] = [await middle(tokyo), await middle(sanFrancisco)];
  // Asia is on the left and America on the right.
  expect(west.x).toBeLessThan(east.x);
  const box = (await map(page).boundingBox())!;
  await expect(async () => {
    const picture = await pictureOf(page, map(page));
    /** Where the Route is, halfway between the two. */
    const x = Math.round((west.x + east.x) / 2 - box.x);
    const found = Array.from({ length: picture.height }, (_, y) => y).filter((y) =>
      Array.from({ length: 12 }, (_, i) => picture.at(x + i, y)).includes(coral.route),
    );
    // It is there, and curves up from the straight line, as it is flown.
    expect(found.length).toBeGreaterThan(0);
    expect(Math.max(...found)).toBeLessThan(Math.min(west.y, east.y) - box.y - 40);
  }).toPass();
  // In words too.
  await expect(page.getByText("The route goes from Tokyo, by flight to San Francisco.")).toBeAttached();
});

test("the map moves and zooms with buttons, keys and the mouse", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  // All of the map and its buttons, so that the page needn't scroll.
  const page = await open(nora, `${(await maine(nora)).page}/map`, {
    ...calm,
    viewport: { width: 1280, height: 1100 },
  });
  await expect(marker(page, "2 Bristol")).toBeVisible();
  const start = { at: await middle(marker(page, "2 Bristol")), far: await between(page, "2 Bristol", "3 Camden") };
  const at = () => middle(marker(page, "2 Bristol"));
  const far = () => between(page, "2 Bristol", "3 Camden");
  const back = async () => {
    await press(page, "Whole route");
    await expect.poll(async () => Math.round((await at()).x - start.at.x)).toBe(0);
    expect(await far()).toBeCloseTo(start.far, 0);
  };

  await press(page, "Zoom out");
  await expect.poll(far).toBeCloseTo(start.far / 2, 0);
  await press(page, "Zoom in");
  await expect.poll(far).toBeCloseTo(start.far, 0);
  await press(page, "Left");
  await expect.poll(async () => (await at()).x).toBeGreaterThan(start.at.x + 100);
  await press(page, "Up");
  await expect.poll(async () => (await at()).y).toBeGreaterThan(start.at.y + 100);
  await back();

  await map(page).focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await at()).x).toBeLessThan(start.at.x - 100);
  await page.keyboard.press("-");
  await expect.poll(far).toBeCloseTo(start.far / 2, 0);
  await page.keyboard.press("0");
  await expect.poll(far).toBeCloseTo(start.far, 0);
  await back();

  // What is under the mouse stays there, whether it is dragged or its wheel is turned.
  await page.mouse.move(start.at.x, start.at.y);
  await page.mouse.wheel(0, -200);
  await expect.poll(far).toBeGreaterThan(start.far * 1.3);
  expect((await at()).x).toBeCloseTo(start.at.x, 0);
  await page.mouse.down();
  await page.mouse.move(start.at.x + 30, start.at.y + 20);
  await page.mouse.move(start.at.x - 60, start.at.y + 40);
  await page.mouse.up();
  expect((await at()).x).toBeCloseTo(start.at.x - 60, 0);
  expect((await at()).y).toBeCloseTo(start.at.y + 40, 0);
  // Dragging a marker is no press.
  await expect(marker(page, "2 Bristol")).toHaveAttribute("aria-expanded", "false");
});

test("the map moves, zooms and opens a Town with fingers alone", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const phone = { hasTouch: true, isMobile: true, viewport: screens.phone };
  const page = await open(nora, `${(await maine(nora)).page}/map`, phone);
  await expect(marker(page, "2 Bristol")).toBeVisible();
  const far = await between(page, "1 Portland", "4 Stonington");
  const from = await middle(map(page));
  const browser = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", ...points: [number, number][]) =>
    browser.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: points.map(([x, y], id) => ({ x: from.x + x, y: from.y + y, id })),
    });

  const before = await middle(marker(page, "2 Bristol"));
  await touch("touchStart", [0, 60]);
  await touch("touchMove", [-20, 60]);
  await touch("touchMove", [-50, 40]);
  await touch("touchEnd");
  const bristol = () => middle(marker(page, "2 Bristol"));
  await expect.poll(async () => (await bristol()).x - before.x).toBeCloseTo(-50, 0);
  expect((await bristol()).y - before.y).toBeCloseTo(-20, 0);
  // The page stayed where it was.
  expect(await page.evaluate(() => scrollY)).toBe(0);

  await touch("touchStart", [-30, 60], [30, 60]);
  await touch("touchMove", [-35, 60], [35, 60]);
  await touch("touchMove", [-20, 60], [20, 60]);
  await touch("touchEnd");
  await expect.poll(() => between(page, "1 Portland", "4 Stonington")).toBeCloseTo((far * 40) / 60, 0);

  await page.getByRole("button", { name: "Whole route" }).tap();
  await expect.poll(() => between(page, "1 Portland", "4 Stonington")).toBeCloseTo(far, 0);
  await marker(page, "4 Stonington").tap();
  // The list is under the map here, so the page brings it into view.
  await expect(page.getByText("Granite Museum")).toBeInViewport();
});

test("Towns too close to tell apart share a marker that zooms in on them", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const trip = await Maine.start(nora, { days: 6 });
  await fly(nora, trip, towns.lisbon, towns.portland);
  await trip.stop(trip.days[1]!, "Pemaquid Point", { town: towns.bristol });
  await trip.stop(trip.days[2]!, "Harbor", { town: towns.camden });
  const page = await open(nora, `${trip.page}/map`);
  await expect(marker(page, "1 Lisbon")).toBeVisible();
  await marker(page, "Zoom in on Portland, Bristol and Camden").click();
  for (const name of ["2 Portland", "3 Bristol", "4 Camden"]) await expect(marker(page, name)).toBeInViewport();
  await expect(marker(page, "1 Lisbon")).toBeHidden();
  // The list brings a Town into view wherever the map is.
  await row(page, "Lisbon").getByRole("button").click();
  await expect(marker(page, "1 Lisbon")).toBeInViewport();
  await expect(marker(page, "1 Lisbon")).toHaveAttribute("aria-expanded", "true");
});

test("a Trip in one Town has a map, and one without any says how to get one", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const trip = await Maine.start(nora);
  const page = await open(nora, `${trip.page}/map`, calm);
  await expect(page.getByText("No towns to show yet")).toBeVisible();
  // It appears as soon as someone adds one.
  await trip.stop(trip.days[1]!, "Head Light", { town: towns.portland });
  await expect(page.getByRole("heading", { name: "One town" })).toBeVisible();
  await expect(marker(page, "1 Portland")).toBeInViewport();
});

test("the map says when a part of it can't be loaded, and tries again", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const page = await open(nora, (await maine(nora)).page, calm);
  await lose(page, "GET", "**/api/map/**");
  await page.getByRole("link", { name: "Map" }).click();
  await expect(page.getByText("Part of the map couldn’t be loaded.")).toBeVisible();
  await press(page, "Try again");
  await expect(page.getByText("Part of the map couldn’t be loaded.")).toBeHidden();
});

test("the map fits every screen, and works with the keyboard alone", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const page = await open(nora, `${(await maine(nora)).page}/map`, calm);
  await tabTo(page, map(page));
  await tabTo(page, marker(page, "3 Camden"));
  await page.keyboard.press("Enter");
  await expect(page.getByText("Two-hour schooner sail")).toBeVisible();
  await tabTo(page, row(page, "Bristol").getByRole("button"));
  await page.keyboard.press("Enter");
  await expect(page.getByText("Pemaquid Point")).toBeVisible();
  await fitsEveryScreen(page);
});

test("a small map is a picture of the Route in words", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const trip = await maine(nora);
  const page = await open(nora, `/parts/map?trip=${trip.page.split("/").at(-1)}`, calm);
  const picture = page.getByRole("img", { name: "Map of Portland, Bristol and Camden" });
  for (const name of ["Portland", "Bristol", "Camden", "Stonington"])
    await expect(picture.getByText(name)).toBeInViewport();
  await expect(page.getByRole("main").getByRole("button")).toHaveCount(0);
  await expect(async () => {
    const drawn = await pictureOf(page, picture);
    expect(drawn.share(coral.sea)).toBeGreaterThan(0.1);
    expect(drawn.share(coral.land)).toBeGreaterThan(0.2);
  }).toPass();
  await fitsEveryScreen(page);
});
