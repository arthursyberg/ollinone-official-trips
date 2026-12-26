import type { Locator, Page } from "@playwright/test";
import { expect, test, type Person } from "./harness/index.ts";
import { fitsEveryScreen, screens, tabTo } from "./harness/screens.ts";

const phone = { hasTouch: true, isMobile: true, viewport: screens["small phone"] };
const INN = "45 Main St, Stonington, ME 04681";

/** A Trip with these Ideas. Gives the address of its page. */
async function make(person: Person, ...ideas: Record<string, unknown>[]) {
  const made = await person.api.post("/api/trips", { data: { name: "Maine" } });
  const address = `/trips/${(await made.json()).id}`;
  for (const idea of ideas)
    expect((await person.api.post(`/api${address}/stops`, { data: { day: null, ...idea } })).status()).toBe(201);
  return address;
}
const button = (within: Page | Locator, name: string | RegExp) =>
  within.getByRole("button", { name, exact: typeof name === "string" });
const row = (page: Page, stop: string) =>
  page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: stop, exact: true }) });

test("a pasted address shows its Town, which is corrected with touch alone", async ({ signIn, open }) => {
  const ana = await signIn("ana");
  const page = await open(ana, await make(ana), phone);
  await button(page, "Add an idea").tap();
  const form = page.getByRole("dialog");
  await form.getByLabel("Name").fill("Inn on the Harbor");
  const town = form.getByRole("status").filter({ hasText: "Town:" });
  await expect(town).toHaveText("Town: none");
  await form.getByLabel("Address").fill(INN);
  await expect(town).toHaveText("Town: Stonington, Maine, United States");

  // One of the others it could be.
  await button(form, "Change").tap();
  const offered = form.getByRole("list", { name: "Towns" });
  await expect(offered.getByRole("listitem").first()).toContainText("Stonington");
  await button(offered, /^Stonington .*Connecticut/).tap();
  await expect(town).toHaveText("Town: Stonington, Connecticut, United States");

  // Any other in the list, which an address then leaves alone.
  await button(form, "Change").tap();
  await form.getByLabel("Find a town").fill("Bath, Maine");
  await button(offered, /^Bath/).tap();
  await expect(town).toHaveText("Town: Bath, Maine, United States");
  await form.getByLabel("Address").fill("Place d'Armes, 78000 Versailles");
  await button(form, "Change").tap();
  await expect(button(offered, /^Versailles .*France/)).toBeVisible();
  await expect(town).toHaveText("Town: Bath, Maine, United States");
  await button(form, "Keep it").tap();
  await button(form, "Add it").tap();
  await expect(form).toBeHidden();
  await expect(row(page, "Inn on the Harbor")).toContainText("Bath");

  await button(page, "More for Inn on the Harbor").tap();
  await button(page, "Edit").tap();
  await button(form, "Change").tap();
  await button(form, "No town").tap();
  await expect(town).toHaveText("Town: none");
  await button(form, "Save").tap();
  await expect(form).toBeHidden();
  await expect(row(page, "Inn on the Harbor")).toContainText("Versailles");
  await expect(row(page, "Inn on the Harbor")).not.toContainText("Bath");
});

test("a corrected Town stays when the address is edited later", async ({ signIn, open }) => {
  const ana = await signIn("ana");
  const address = await make(ana, { name: "Inn", address: INN });
  const page = await open(ana, address);
  const form = page.getByRole("dialog");
  const town = form.getByRole("status").filter({ hasText: "Town:" });
  const edit = async (name: string) => {
    await button(page, `More for ${name}`).click();
    await button(page, "Edit").click();
  };
  const correct = async () => {
    await button(form, "Change").click();
    await form.getByLabel("Find a town").fill("Bangor, Maine");
    await button(form.getByRole("list", { name: "Towns" }), /^Bangor/).click();
    await button(form, "Save").click();
    await expect(form).toBeHidden();
  };
  const move = async () => {
    await expect(town).toHaveText("Town: Bangor, Maine, United States");
    const guessing = page.waitForResponse("**/towns/guess");
    await form.getByLabel("Address").fill(INN.replace("45", "47"));
    await guessing;
    await expect(town).toHaveText("Town: Bangor, Maine, United States");
    await button(form, "Save").click();
    await expect(form).toBeHidden();
  };
  await edit("Inn");
  await correct();
  await edit("Inn");
  await move();
  await expect(row(page, "Inn")).toContainText("Bangor");

  const table = { kind: "restaurant", name: "Lobster dinner", startsOn: "2026-09-12", address: INN };
  expect((await ana.api.post(`/api${address}/bookings`, { data: table })).status()).toBe(201);
  await page.getByRole("link", { name: "Bookings" }).click();
  await edit("Lobster dinner");
  await correct();
  await edit("Lobster dinner");
  await move();
  const { ideas, bookings } = await (await ana.api.get(`/api${address}`)).json();
  for (const one of [...ideas, ...bookings])
    expect(one).toMatchObject({ address: INN.replace("45", "47"), town: { name: "Bangor" } });
});

test("a Town is picked without an address, with the keyboard alone", async ({ signIn, open }) => {
  const ana = await signIn("ana");
  const page = await open(ana, await make(ana));
  const press = async (name: string | RegExp) => {
    await tabTo(page, button(page, name));
    await page.keyboard.press("Enter");
  };
  await press("Add an idea");
  await page.keyboard.type("Somewhere to eat");
  await press("Pick a town");
  await expect(page.getByLabel("Find a town")).toBeFocused();
  await page.keyboard.type("Lisbo");
  await expect(button(page, /^Lisbon \(Lisboa\)/)).toBeVisible();
  await page.keyboard.press("Enter");
  await press(/^Lisbon \(Lisboa\)/);
  await expect(button(page, "Change")).toBeFocused();
  // An address added later, which names no Town, doesn't take it away.
  await tabTo(page, page.getByLabel("Address"));
  await page.keyboard.type("by the river");
  await press("Add it");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(row(page, "Somewhere to eat")).toContainText("Lisbon");
  await expect(row(page, "Somewhere to eat")).toContainText("by the river");
});

test("an address without a Town is kept, and one saved at once gets its Town all the same", async ({
  signIn,
  open,
}) => {
  const ana = await signIn("ana");
  const page = await open(ana, await make(ana));
  const add = async (name: string, address: string) => {
    await button(page, "Add an idea").click();
    await page.getByRole("dialog").getByLabel("Name").fill(name);
    await page.getByRole("dialog").getByLabel("Address").fill(address);
  };
  await add("Picnic", "by the big tree");
  await expect(page.getByRole("status").filter({ hasText: "Town:" })).toHaveText("Town: none found");
  await button(page, "Add it").click();
  await expect(row(page, "Picnic")).toContainText("by the big tree");

  // The list is slow to answer, or doesn't.
  await page.route("**/towns/guess", (route) => route.abort());
  await add("Inn", INN);
  await expect(page.getByRole("status").filter({ hasText: "Town:" })).toHaveText("Town: worked out when you save");
  await button(page, "Add it").click();
  await expect(row(page, "Inn").getByText("Stonington", { exact: true })).toBeVisible();
});

const agents: Record<string, [agent: string, link: string]> = {
  iPhone: [
    "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1",
    "https://maps.apple.com/?q=45%20Main%20St%2C%20Stonington%2C%20ME%2004681",
  ],
  "iPad or Mac": [
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15",
    "https://maps.apple.com/?q=45%20Main%20St%2C%20Stonington%2C%20ME%2004681",
  ],
  "Android phone": [
    "Mozilla/5.0 (Linux; Android 16; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36",
    "geo:0,0?q=45%20Main%20St%2C%20Stonington%2C%20ME%2004681",
  ],
  "Windows computer": [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
    "https://www.openstreetmap.org/search?query=45%20Main%20St%2C%20Stonington%2C%20ME%2004681",
  ],
};
for (const [device, [userAgent, link]] of Object.entries(agents)) {
  test(`on ${/^[AEIOU]/i.test(device) ? "an" : "a"} ${device}, an address opens in its map app`, async ({
    signIn,
    open,
  }) => {
    const ana = await signIn("ana");
    // Pasted on two lines, which the link has on one.
    const address = await make(ana, { name: "Inn", address: "45 Main St\nStonington, ME 04681" });
    const page = await open(ana, address, { userAgent });
    await expect(page.getByRole("link", { name: /^45 Main St/ })).toHaveAttribute("href", link);
  });
}

test("only the address that is tapped leaves Trips, only then, and without where it came from", async ({
  signIn,
  open,
  outside,
}) => {
  const ana = await signIn("ana");
  const page = await open(
    ana,
    await make(ana, { name: "Inn", address: INN }, { name: "Bakery", address: "1 Front St" }),
  );
  let referrer: string | undefined = "not asked yet";
  const asked: string[] = [];
  await page.context().route("https://www.openstreetmap.org/**", async (route) => {
    asked.push(route.request().url());
    referrer = (await route.request().allHeaders()).referer;
    await route.fulfill({ body: "<title>A map</title>", contentType: "text/html" });
  });
  const link = page.getByRole("link", { name: INN });
  await link.hover();
  await link.focus();
  expect([outside, asked]).toEqual([[], []]);

  const opening = page.context().waitForEvent("page");
  await link.click();
  const map = await opening;
  await expect(map).toHaveTitle("A map");
  expect(asked).toEqual([`https://www.openstreetmap.org/search?query=${encodeURIComponent(INN)}`]);
  expect(referrer).toBeUndefined();
  expect(await map.evaluate(() => [document.referrer, window.opener])).toEqual(["", null]);
  expect(outside).toEqual(asked);
  outside.length = 0;
});

test("the form with its Towns, and the plan, fit every screen", async ({ signIn, open }) => {
  const ana = await signIn("ana");
  const long = "Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch-station-road-".repeat(3);
  const address = await make(ana, { name: "Inn", address: INN }, { name: "Station", address: long });
  const page = await open(ana, address);
  await expect(row(page, "Station")).toBeVisible();
  await fitsEveryScreen(page);
  await button(page, "More for Inn").click();
  await button(page, "Edit").click();
  await button(page, "Change").click();
  await expect(page.getByRole("list", { name: "Towns" }).getByRole("listitem").first()).toBeVisible();
  await fitsEveryScreen(page);
});

test("the About page credits the towns, the map and the fonts", async ({ signIn, open }) => {
  const page = await open(await signIn("ana"));
  await button(page, "ana").click();
  await page.getByRole("link", { name: "About Trips" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("About Trips");
  await expect(page.getByRole("link", { name: "GeoNames" })).toHaveAttribute("href", "https://www.geonames.org");
  await expect(page.getByRole("link", { name: "CC BY 4.0" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Natural Earth" })).toBeVisible();
  for (const font of ["Bowlby One", "Yellowtail", "Figtree", "Be Vietnam Pro", "Nanum Pen Script"])
    await expect(page.getByRole("listitem").filter({ hasText: `${font} by` })).toBeVisible();
  await page.locator("summary", { hasText: "of Figtree" }).click();
  await expect(page.getByRole("region", { name: "License of Figtree" })).toContainText("Copyright 2022");
  await page.locator("summary", { hasText: "of Noto" }).click();
  await expect(page.getByRole("region", { name: "License of Noto" })).toContainText("SIL OPEN FONT LICENSE");
  await fitsEveryScreen(page);
});

test("whoever keeps someone else's address keeps its Town too", async ({ signIn, open }) => {
  const ana = await signIn("ana");
  const address = await make(ana, { name: "Inn", address: INN });
  const page = await open(ana, address);
  const change = async (was: string, now: string) => {
    const [{ id }] = (await (await ana.api.get(`/api${address}`)).json()).ideas;
    const answer = await ana.api.patch(`/api${address}/stops/${id}`, { data: { address: { was, now } } });
    expect(answer.status()).toBe(204);
  };
  const form = page.getByRole("dialog");
  const theirs = "Place d'Armes, 78000 Versailles";

  await button(page, "More for Inn").click();
  await button(page, "Edit").click();
  await form.getByLabel("Address").fill("Piazzale degli Uffizi 6, 50122 Firenze FI");
  await expect(form.getByRole("status").filter({ hasText: "Town:" })).toContainText("Florence");
  await change(INN, theirs);
  await expect(row(page, "Inn")).toContainText("Versailles");
  await button(form, "Save").click();
  await expect(form.getByRole("group", { name: "Address" })).toContainText(theirs);
  await form.getByRole("radio", { name: "Theirs" }).check();
  await button(form, "Keep this").click();
  await expect(form).toBeHidden();
  await expect(row(page, "Inn").getByText("Versailles", { exact: true })).toBeVisible();
  await expect(row(page, "Inn").getByRole("link", { name: theirs })).toBeVisible();
});

test("a Stop that was deleted while someone edited it is added again with its address and Town", async ({
  signIn,
  open,
}) => {
  const ana = await signIn("ana");
  const address = await make(ana, { name: "Inn", address: INN, town: null });
  const page = await open(ana, address);
  const form = page.getByRole("dialog");
  await button(page, "More for Inn").click();
  await button(page, "Edit").click();
  await button(form, "Pick a town").click();
  await form.getByLabel("Find a town").fill("Bath, Maine");
  await button(form, /^Bath/).first().click();

  const [{ id }] = (await (await ana.api.get(`/api${address}`)).json()).ideas;
  expect((await ana.api.delete(`/api${address}/stops/${id}`)).status()).toBe(204);
  await button(form, "Add it").click();
  await expect(form).toBeHidden();
  await expect(row(page, "Inn").getByText("Bath", { exact: true })).toBeVisible();
  await expect(row(page, "Inn").getByRole("link", { name: INN })).toBeVisible();
});
