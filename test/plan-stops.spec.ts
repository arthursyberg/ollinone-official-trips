import type { Locator, Page } from "@playwright/test";
import { expect, lose, test, type Person } from "./harness/index.ts";
import { fitsEveryScreen, screens, tabTo } from "./harness/screens.ts";

const phone = { hasTouch: true, isMobile: true, viewport: screens["small phone"] };

/**
 * Makes a Trip with these Stops on its Days, each written as `name` or
 * `09:30 name`, and these Ideas. Gives the address of its page.
 */
async function make(person: Person, days: string[][], ideas: string[] = [], trip: Record<string, unknown> = {}) {
  const made = await person.api.post("/api/trips", { data: { name: "Maine", days: days.length, ...trip } });
  const address = `/trips/${(await made.json()).id}`;
  const { days: real } = await (await person.api.get(`/api${address}`)).json();
  const all = [...days.map((stops, i) => [real[i].id, stops] as const), [null, ideas] as const];
  for (const [day, stops] of all) {
    for (const stop of stops) {
      const [, time, name] = /^(?:(\d\d:\d\d) )?(.*)$/.exec(stop)!;
      const response = await person.api.post(`/api${address}/stops`, { data: { day, name, time } });
      expect(response.status()).toBe(201);
    }
  }
  return address;
}

const button = (within: Page | Locator, name: string | RegExp) =>
  within.getByRole("button", { name, exact: typeof name === "string" });
/** A Day of the plan, or `Ideas`. */
const list = (page: Page, name: string) => page.getByRole("region", { name });
const rows = (page: Page, name: string) => list(page, name).getByRole("listitem");
const row = (page: Page, stop: string) =>
  page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: stop, exact: true }) });
/** Checks the names on a Day, or of the Ideas, in order. */
const reads = (page: Page, name: string, stops: string[]) =>
  expect(list(page, name).getByRole("heading", { level: 3 })).toHaveText(stops);

test("a Day is filled with touch alone, without dragging", async ({ signIn, open }) => {
  const ana = await signIn("ana");
  const page = await open(ana, await make(ana, [[], []]), phone);
  await button(list(page, "Day 1"), "Add a stop").tap();
  const adding = page.getByRole("dialog", { name: "Add a stop to Day 1" });
  await adding.getByLabel("Name").fill("Look for sea glass");
  await button(adding, "Add it").tap();
  await expect(adding).toBeHidden();
  await expect(rows(page, "Day 1")).toHaveText([/Any time\s*Look for sea glass/]);

  await button(list(page, "Day 1"), "Add a stop").tap();
  await adding.getByLabel("Name").fill("Lighthouse");
  await adding.getByLabel("Time").fill("09:30");
  await adding.getByLabel("Note").fill("Bring a coat");
  await button(adding, "Add it").tap();
  await expect(rows(page, "Day 1")).toHaveText([/Look for sea glass/, /09:30\s*Lighthouse\s*Bring a coat/]);

  await button(page, "Move Look for sea glass down").tap();
  await reads(page, "Day 1", ["Lighthouse", "Look for sea glass"]);
  await button(page, "Move Look for sea glass up").tap();
  await reads(page, "Day 1", ["Look for sea glass", "Lighthouse"]);

  await button(page, "More for Look for sea glass").tap();
  await button(page, "Move to another day").tap();
  const choosing = page.getByRole("dialog", { name: "Move to another day" });
  await choosing.getByLabel("Day", { exact: true }).selectOption("Day 2");
  await button(choosing, "Move it").tap();
  await reads(page, "Day 2", ["Look for sea glass"]);
  await reads(page, "Day 1", ["Lighthouse"]);

  await button(page, "More for Lighthouse").tap();
  await button(page, "Move to Ideas").tap();
  await reads(page, "Ideas", ["Lighthouse"]);
  await expect(rows(page, "Ideas")).toHaveText([/09:30/]);
  await expect(rows(page, "Day 1")).toHaveCount(0);

  await button(page, "Add an idea").tap();
  await page.getByRole("dialog", { name: "Add an idea" }).getByLabel("Name").fill("Stargazing");
  await button(page, "Add it").tap();
  await reads(page, "Ideas", ["Lighthouse", "Stargazing"]);
  await button(row(page, "Stargazing"), /^Add to a day/).tap();
  await page.getByRole("dialog").getByLabel("Day", { exact: true }).selectOption("Day 2");
  await button(page, "Add it").tap();
  await reads(page, "Day 2", ["Look for sea glass", "Stargazing"]);
  await reads(page, "Ideas", ["Lighthouse"]);
});

test("a Stop is changed and moved with the keyboard alone", async ({ signIn, open }) => {
  const ana = await signIn("ana");
  const page = await open(ana, await make(ana, [["Walk", "09:30 Lighthose", "Sea glass", "18:00 Dinner"], []]));
  const press = async (name: string | RegExp, key = "Enter") => {
    await tabTo(page, button(page, name));
    await page.keyboard.press(key);
  };

  // The focus stays with the Stop, so that it can be pressed again and again.
  await press("Move Sea glass up");
  await reads(page, "Day 1", ["Walk", "Sea glass", "Lighthose", "Dinner"]);
  await expect(button(page, "Move Sea glass up")).toBeFocused();
  await expect(page.getByRole("status")).toHaveText("Sea glass is now 2 of 4 on Day 1.");
  await page.keyboard.press("Space");
  await reads(page, "Day 1", ["Sea glass", "Walk", "Lighthose", "Dinner"]);
  await expect(button(page, "Move Sea glass up")).toBeDisabled();
  await expect(button(page, "Move Sea glass down")).toBeFocused();

  // One with a time has no arrows, and offers only the moves its time allows.
  await expect(button(page, "Move Lighthose up")).toBeHidden();
  await press("More for Lighthose");
  await expect(button(page, "Move down")).toBeHidden();
  await press("Move up");
  await reads(page, "Day 1", ["Sea glass", "Lighthose", "Walk", "Dinner"]);
  await expect(button(page, "More for Lighthose")).toBeFocused();

  await press("More for Lighthose");
  await press("Edit");
  const editing = page.getByRole("dialog", { name: "Edit this stop" });
  await expect(editing.getByLabel("Name")).toBeFocused();
  await expect(editing.getByLabel("Name")).toHaveValue("Lighthose");
  await expect(editing.getByLabel("Time")).toHaveValue("09:30");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Lighthouse");
  await editing.getByLabel("Time").fill("20:00");
  await page.keyboard.press("Enter");
  await reads(page, "Day 1", ["Sea glass", "Walk", "Dinner", "Lighthouse"]);
  await expect(button(page, "More for Lighthouse")).toBeFocused();

  await press("More for Lighthouse");
  await press("Move to Ideas");
  await reads(page, "Ideas", ["Lighthouse"]);
  await expect(page.getByRole("heading", { name: "Day 1" })).toBeFocused();
  await expect(page.getByRole("status")).toHaveText("Lighthouse is now in Ideas.");

  await press("More for Lighthouse");
  await press("Edit");
  await page.getByRole("dialog", { name: "Edit this idea" }).getByLabel("Time").fill("");
  await tabTo(page, button(page, "Save"));
  await page.keyboard.press("Enter");
  await expect(rows(page, "Ideas")).not.toContainText("20:00");
  await press(/^Add to a day/);
  await expect(page.getByRole("dialog").getByLabel("Day", { exact: true })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await press("Add it");
  await reads(page, "Day 2", ["Lighthouse"]);
  await expect(page.getByRole("heading", { name: "Ideas" })).toBeFocused();
});

/** The middle of what a Stop is dragged by. */
async function grip(page: Page, stop: string) {
  const handle = row(page, stop).getByTitle("Drag to move");
  // Away from the edges, where dragging scrolls the page.
  await handle.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const { x, y, width, height } = (await handle.boundingBox())!;
  return { x: x + width / 2, y: y + height / 2 };
}

/** The place just inside the top or bottom of something. */
async function edge(target: Locator, side: "top" | "bottom") {
  const { x, y, width, height } = (await target.boundingBox())!;
  return { x: x + width / 2, y: side === "top" ? y + 4 : y + height - 4 };
}

test("a Stop is dragged with the mouse", async ({ signIn, open }) => {
  const ana = await signIn("ana");
  const days = [["Walk", "09:30 Lighthouse", "Sea glass", "18:00 Dinner"], []];
  const page = await open(ana, await make(ana, days, ["Stargazing"]), { viewport: { width: 1440, height: 1200 } });
  const drag = async (stop: string, target: Locator, side: "top" | "bottom", drop = true) => {
    const from = await grip(page, stop);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    const to = await edge(target, side);
    await page.mouse.move(to.x, to.y, { steps: 5 });
    if (drop) await page.mouse.up();
  };

  await drag("Sea glass", row(page, "Walk"), "top");
  await reads(page, "Day 1", ["Sea glass", "Walk", "Lighthouse", "Dinner"]);
  // One with a time stops where its time ends, wherever it is let go.
  await drag("Lighthouse", list(page, "Day 1"), "top");
  await reads(page, "Day 1", ["Lighthouse", "Sea glass", "Walk", "Dinner"]);
  await drag("Lighthouse", list(page, "Day 1"), "bottom");
  await expect(page.getByRole("status")).toHaveText("Lighthouse is now 3 of 4 on Day 1.");
  await drag("Dinner", row(page, "Sea glass"), "top");
  await reads(page, "Day 1", ["Sea glass", "Walk", "Lighthouse", "Dinner"]);
  // Onto a Day with nothing on it, to the Ideas and back.
  await drag("Sea glass", list(page, "Day 2"), "bottom");
  await reads(page, "Day 2", ["Sea glass"]);
  await drag("Walk", list(page, "Ideas"), "bottom");
  await reads(page, "Ideas", ["Stargazing", "Walk"]);
  await drag("Stargazing", row(page, "Dinner"), "top");
  await reads(page, "Day 1", ["Lighthouse", "Stargazing", "Dinner"]);

  // Nothing happens when it is let go nowhere, or Escape is pressed.
  await drag("Dinner", page.getByRole("banner").first(), "top");
  await drag("Dinner", list(page, "Ideas"), "bottom", false);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await page.reload();
  await reads(page, "Day 1", ["Lighthouse", "Stargazing", "Dinner"]);
  await reads(page, "Ideas", ["Walk"]);
});

test("a Stop is dragged with a finger, and the page scrolls along", async ({ signIn, open }) => {
  const ana = await signIn("ana");
  const page = await open(ana, await make(ana, [["Walk", "Sea glass", "Lobster roll"], [], [], ["Dinner"]]), phone);
  const browser = await page.context().newCDPSession(page);
  const touch = (type: string, ...touchPoints: { x: number; y: number }[]) =>
    browser.send("Input.dispatchTouchEvent", { type: type as "touchStart", touchPoints });

  let from = await grip(page, "Lobster roll");
  await touch("touchStart", from);
  await touch("touchMove", { x: from.x - 10, y: from.y - 20 });
  const to = await edge(row(page, "Sea glass"), "top");
  await touch("touchMove", to);
  await touch("touchEnd");
  await reads(page, "Day 1", ["Walk", "Lobster roll", "Sea glass"]);

  from = await grip(page, "Walk");
  await touch("touchStart", from);
  await touch("touchMove", { x: from.x, y: from.y + 20 });
  await touch("touchMove", { x: from.x, y: phone.viewport.height - 5 });
  await expect(row(page, "Dinner")).toBeInViewport({ ratio: 1 });
  await touch("touchMove", await edge(row(page, "Dinner"), "top"));
  await touch("touchEnd");
  await reads(page, "Day 4", ["Walk", "Dinner"]);
});

test("removing a Day keeps its Stops as Ideas, and says so beforehand", async ({ signIn, open }) => {
  const ana = await signIn("ana");
  const page = await open(ana, await make(ana, [["Walk"], ["Lunch", "Dinner"]], ["Stargazing"]));
  await button(page, "More for Day 2").click();
  await button(page, /Remove Day 2\s*Its stops go to Ideas/).click();
  await reads(page, "Ideas", ["Stargazing", "Lunch", "Dinner"]);
  await expect(page.getByRole("region", { name: "Day 2" })).toBeHidden();
});

test("after a Trip, a Stop is marked as skipped and another is added", async ({ signIn, open }) => {
  const ana = await signIn("ana");
  const page = await open(ana, await make(ana, [["Lighthouse"]], [], { startsOn: "2025-09-12" }));
  await page.getByRole("link", { name: "Plan" }).click();
  await button(page, "More for Lighthouse").click();
  await button(page, "Mark as skipped").click();
  await expect(row(page, "Lighthouse")).toContainText("Skipped");
  await button(page, "Add a stop").click();
  await page.getByLabel("Name").fill("Ice cream in the rain");
  await page.keyboard.press("Enter");
  await reads(page, "Day 1", ["Lighthouse", "Ice cream in the rain"]);
  await button(page, "More for Lighthouse").click();
  await button(page, "Mark as not skipped").click();
  await expect(row(page, "Lighthouse")).not.toContainText("Skipped");
});

test("a Stop that wasn't saved stays in the form, and one that didn't move can be moved again", async ({
  signIn,
  open,
}) => {
  const ana = await signIn("ana");
  const page = await open(ana, await make(ana, [["Walk", "Lunch"]]));
  await button(page, "Add a stop").click();
  await page.getByLabel("Name").fill("Lighthouse");
  await page.getByLabel("Note").fill("Bring a coat");
  await lose(page, "POST");
  await button(page, "Add it").click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("wasn’t saved");
  await expect(page.getByLabel("Note")).toHaveValue("Bring a coat");
  await button(page, "Try again").click();
  await reads(page, "Day 1", ["Walk", "Lunch", "Lighthouse"]);

  await lose(page, "PUT");
  await button(page, "Move Lunch up").click();
  await expect(page.getByRole("alert")).toContainText("wasn’t saved");
  await button(page, "Try again").click();
  await reads(page, "Day 1", ["Lunch", "Walk", "Lighthouse"]);
});

test("the plan fits every screen, with whatever is written in it", async ({ signIn, open }) => {
  const ana = await signIn("ana");
  const long = "Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch and back";
  const days = [[`09:30 ${long}`, long, "Lobster roll"], [], ["18:00 Dinner"]];
  const address = await make(ana, days, [`10:00 ${long}`, "Stargazing"], { startsOn: "2026-09-12" });
  const { days: real } = await (await ana.api.get(`/api${address}`)).json();
  const note = `Bring:\n- a coat\n- ${"x".repeat(200)}`;
  await ana.api.patch(`/api${address}/stops/${real[0].items[0].id}`, {
    data: { note: { was: "", now: note }, skipped: true },
  });
  const page = await open(ana, address);
  await expect(rows(page, "Day 1")).toHaveCount(3);
  await fitsEveryScreen(page);
  await button(page, "More for Lobster roll").click();
  await fitsEveryScreen(page);
  await button(page, "Move to another day").click();
  await fitsEveryScreen(page);
  await page.keyboard.press("Escape");
  await button(list(page, "Day 1"), "Add a stop").click();
  await fitsEveryScreen(page);
});

test("a Viewer reads the Stops and Ideas, and finds nothing to change them with", async ({ signIn, open }) => {
  const [ana, ben] = [await signIn("ana"), await signIn("ben")];
  const address = await make(ana, [["09:30 Lighthouse", "Sea glass"]], ["Stargazing"]);
  expect((await ana.api.put(`/api${address}/people/${ben.id}`, { data: { role: "viewer" } })).status()).toBe(204);
  const page = await open(ben, address);
  await expect(rows(page, "Day 1")).toHaveText([/09:30\s*Lighthouse/, /Any time\s*Sea glass/]);
  await reads(page, "Ideas", ["Stargazing"]);
  await expect(page.getByRole("main").getByRole("button")).toHaveText(["Itinerary PDF"]);
  await expect(page.getByTitle("Drag to move")).toHaveCount(0);
  await fitsEveryScreen(page);
});
