import type { Locator, Page } from "@playwright/test";
import { expect, lose, test, type Person } from "./harness/index.ts";
import { photo } from "./harness/journal.ts";
import { fitsEveryScreen, screens, tabTo } from "./harness/screens.ts";

const phone = { hasTouch: true, isMobile: true, viewport: screens["small phone"] };
const pdf = Buffer.from("%PDF-1.7 a boarding pass");
const png = photo("no-location.png");

const button = (within: Page | Locator, name: string | RegExp) =>
  within.getByRole("button", { name, exact: typeof name === "string" });
const day = (page: Page, number: number) => page.getByRole("region", { name: `Day ${number}`, exact: true });
const card = (page: Page, name: string) => page.getByRole("article", { name, exact: true });
const dialog = (page: Page) => page.getByRole("dialog");

/** A Trip of Nora's from 12 September, on which she and Theo go. Gives the address of its page. */
async function make(nora: Person, theo?: Person, trip: object = {}) {
  const made = await nora.api.post("/api/trips", {
    data: { name: "Maine", days: 4, startsOn: "2026-09-12", ...trip },
  });
  const address = `/trips/${(await made.json()).id}`;
  if (theo) await share(nora, address, theo, "viewer");
  for (const person of theo ? [nora, theo] : [nora]) await travels(nora, address, person);
  return address;
}
async function share(nora: Person, address: string, person: Person, role: string) {
  const response = await nora.api.put(`/api${address}/people/${person.id}`, { data: { role } });
  expect(response.status()).toBe(204);
}
async function travels(nora: Person, address: string, person: Person, traveling = true) {
  const response = await nora.api.put(`/api${address}/travelers/${person.id}`, { data: { traveling } });
  expect(response.status()).toBe(204);
}
async function book({ api }: Person, address: string, booking: object): Promise<string> {
  const response = await api.post(`/api${address}/bookings`, { data: booking });
  expect(response.status()).toBe(201);
  return (await response.json()).id;
}
const flight = {
  ...{ kind: "flight", name: "Chicago to Portland", startsOn: "2026-09-12", startTime: "08:05", town: 4887398 },
  ...{ endsOn: "2026-09-12", endTime: "11:32", endTown: 4975802, confirmation: "QX71LM" },
};
const stay = {
  ...{ kind: "stay", name: "Room in Bristol", startsOn: "2026-09-12", startTime: "18:00" },
  ...{ endsOn: "2026-09-14", endTime: "10:00", address: "45 Main St, Stonington, ME 04681", confirmation: "HB4419" },
};

test("a flight is booked with touch alone, with its ticket, and shows in the plan", async ({ signIn, open }) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const address = await make(nora, theo);
  const page = await open(nora, address, { ...phone, permissions: ["clipboard-read", "clipboard-write"] });
  await page.getByRole("link", { name: "Bookings" }).tap();
  await expect(page.getByText("Nothing booked yet")).toBeVisible();
  await button(page, "Add a booking").tap();
  await dialog(page).getByRole("radio", { name: "Flight" }).tap();
  await page.getByLabel("Name").fill("Chicago to Portland");
  const [from, to] = [page.getByRole("group", { name: "Departure" }), page.getByRole("group", { name: "Arrival" })];
  for (const [end, town] of [
    [from, "Chicago"],
    [to, "Portland, Maine"],
  ] as const) {
    await button(end, "Pick a town").tap();
    await end.getByLabel("Find a town").fill(town);
    await end.getByRole("list", { name: "Towns" }).getByRole("button").first().tap();
    await expect(end.getByText(`Town: ${town.split(",")[0]}`)).toBeVisible();
  }
  await from.getByLabel("Date").fill("2026-09-12");
  await from.getByLabel("Time").fill("08:05");
  // Most arrive on the day they leave.
  await expect(to.getByLabel("Date")).toHaveValue("2026-09-12");
  await to.getByLabel("Time").fill("11:32");
  await dialog(page).getByLabel("Nora").check();
  await dialog(page).getByLabel("Theo").check();
  await page.getByLabel("Confirmation number", { exact: true }).fill("QX71LM");
  await page.getByLabel("Add files").setInputFiles({ name: "Boarding passes.pdf", mimeType: "", buffer: pdf });
  await button(page, "Add it").tap();
  await expect(dialog(page)).toBeHidden();

  const booked = card(page, "Chicago to Portland");
  await expect(booked).toContainText("08:05");
  await expect(booked).toContainText("Departure Sat 12 Sep, Chicago time");
  await expect(booked).toContainText("Arrival Sat 12 Sep, Portland time");
  await expect(booked).toContainText("For Nora and Theo");
  // One tap copies the number.
  await button(booked, "Copy the confirmation number QX71LM").tap();
  await expect(booked.getByRole("status")).toHaveText("Copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("QX71LM");
  const saving = page.waitForEvent("download");
  await booked.getByRole("link", { name: "Boarding passes.pdf" }).tap();
  expect((await saving).suggestedFilename()).toBe("Boarding passes.pdf");

  await page.getByRole("link", { name: "Plan", exact: true }).tap();
  const rows = day(page, 1).getByRole("listitem");
  await expect(rows).toHaveText([
    /08:05\s*Chicago to Portland, departure\s*Flight, Chicago time, for Nora and Theo.*QX71LM/s,
    /11:32\s*Chicago to Portland, arrival\s*Flight, Portland time/,
  ]);
  await button(rows.first(), "Copy the confirmation number QX71LM").tap();
  await expect(rows.first().getByRole("status")).toHaveText("Copied");
  // And from there it is one tap to everything about it.
  await rows.last().getByRole("link").tap();
  await expect(page.getByRole("heading", { name: "Chicago to Portland" })).toBeFocused();
});

test("a stay is booked, changed and deleted with the keyboard alone", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const page = await open(nora, `${await make(nora)}/bookings`);
  const press = async (target: Locator) => {
    await tabTo(page, target);
    await page.keyboard.press("Enter");
  };
  const type = async (label: string, text: string) => {
    await tabTo(page, page.getByLabel(label, { exact: true }));
    await page.keyboard.type(text);
  };
  await press(button(page, "Add a booking"));
  await expect(page.getByRole("radio", { name: "Flight" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("radio", { name: "Stay" })).toBeChecked();
  await type("Name", "Harbor inn");
  await type("Address", "45 Main St, Stonington, ME 04681");
  await expect(page.getByText("Town: Stonington")).toBeVisible();
  await type("Check in", "09122026");
  await type("Check in time", "0300PM");
  await type("Check out", "09142026");
  await type("Confirmation number", "HB4419");
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeHidden();
  await expect(card(page, "Harbor inn")).toContainText("Check in Sat 12 Sep");
  await expect(card(page, "Harbor inn")).toContainText("Check out Mon 14 Sep");

  await press(button(page, "More for Harbor inn"));
  await press(button(page, "Edit"));
  await tabTo(page, page.getByLabel("Name"));
  await page.keyboard.press("End");
  await page.keyboard.type(" and spa");
  await press(button(page, "Save"));
  await expect(card(page, "Harbor inn and spa")).toContainText("HB4419");
  await press(button(page, "More for Harbor inn and spa"));
  await press(button(page, "Delete this booking"));
  await press(button(page, "Delete it"));
  await expect(page.getByText("Nothing booked yet")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Bookings" })).toBeFocused();
});

test("a stay shows on every Day it touches, among the Stops, which move around it", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const address = await make(nora);
  await book(nora, address, stay);
  const { days } = await (await nora.api.get(`/api${address}`)).json();
  for (const [i, name] of [
    [0, "Walk"],
    [1, "Swim"],
    [1, "Read"],
  ] as const) {
    await nora.api.post(`/api${address}/stops`, { data: { day: days[i].id, name } });
  }
  const page = await open(nora, address);
  const reads = (number: number, names: string[]) =>
    expect(day(page, number).getByRole("heading", { level: 3 })).toHaveText(names);
  await reads(1, ["Room in Bristol, check in", "Walk"]);
  await expect(day(page, 1)).toContainText("2 nights");
  await reads(2, ["Swim", "Read", "Room in Bristol"]);
  await expect(day(page, 2)).toContainText("Night 2 of 2");
  await reads(3, ["Room in Bristol, check out"]);

  await button(page, "Move Walk up").click();
  await reads(1, ["Walk", "Room in Bristol, check in"]);
  await expect(button(page, "Move Walk up")).toBeDisabled();
  // The night is no place to go behind.
  await expect(button(page, "Move Read down")).toBeDisabled();
  await button(page, "Move Swim down").click();
  await reads(2, ["Read", "Swim", "Room in Bristol"]);
  await expect(page.locator("p[role=status]").last()).toHaveText("Swim is now 2 of 2 on Day 2.");

  // Dropped right on the check-in, past its middle, it lands behind that.
  const grip = page.getByRole("listitem").filter({ hasText: "Read" }).getByTitle("Drag to move");
  const target = (await day(page, 1).getByRole("listitem").last().boundingBox())!;
  await grip.hover();
  await page.mouse.down();
  await page.mouse.move(target.x + 40, target.y + target.height - 4, { steps: 5 });
  await page.mouse.up();
  await reads(1, ["Walk", "Room in Bristol, check in", "Read"]);
});

test("a Day with a Booking stays, and the message says what to move", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const address = await make(nora);
  await book(nora, address, stay);
  const page = await open(nora, address);
  await button(page, "More for Day 2").click();
  await button(page, "Remove Day 2").click();
  await expect(page.getByRole("alert")).toContainText(
    "Day 2 can’t be removed yet. Room in Bristol is on it: give it other dates",
  );
  await expect(day(page, 4)).toBeVisible();

  // With a note on it too, it says both at once.
  const { days } = await (await nora.api.get(`/api${address}`)).json();
  await nora.api.post(`/api${address}/journal`, { data: { day: days[1].id, text: "Fog" } });
  await button(page, "More for Day 2").click();
  await button(page, "Remove Day 2").click();
  await expect(page.getByRole("alert")).toContainText(
    /Room in Bristol\s+is on it.*It has 1 note by you in the Journal/s,
  );
  await page.getByRole("alert").getByRole("link", { name: "Bookings" }).click();
  await expect(card(page, "Room in Bristol")).toBeVisible();
});

test("a Booking that was flagged when the Trip moved is confirmed", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const address = await make(nora);
  await book(nora, address, flight);
  await book(nora, address, { ...stay, startsOn: "2026-09-13" });
  const page = await open(nora, address);
  await button(page, "Move the trip").click();
  await expect(dialog(page)).toContainText("Bookings stay on their own dates.");
  await page.getByLabel("Starts on").fill("2026-09-13");
  await button(page, "Save").click();
  await expect(day(page, 1)).toContainText("Is this booking still right?");
  await page.getByRole("link", { name: "Bookings", exact: true }).click();
  await expect(card(page, "Room in Bristol")).toContainText("The plan moved by a day. Is this booking still right?");
  await expect(card(page, "Chicago to Portland")).toContainText(
    "The plan moved by a day, and this booking is outside the trip’s dates. Is it still right?",
  );
  await lose(page, "PUT");
  await button(card(page, "Room in Bristol"), /^It’s right/).click();
  await expect(card(page, "Room in Bristol").getByRole("alert")).toContainText("wasn’t saved");
  await button(page, "Try again").click();
  await expect(card(page, "Room in Bristol")).not.toContainText("Is this booking still right?");
  await expect(page.getByRole("heading", { name: "Room in Bristol" })).toBeFocused();
  await expect(card(page, "Chicago to Portland")).toContainText("still right");
});

test("adding a Booking to a Trip without dates offers to start on its date", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const page = await open(nora, `${await make(nora, undefined, { startsOn: null })}/bookings`);
  await button(page, "Add a booking").click();
  await dialog(page).getByRole("radio", { name: "Ticket" }).click();
  await page.getByLabel("Name").fill("Schooner sail");
  await page.getByLabel("Date").fill("2026-09-15");
  await button(page, "Add it").click();
  await expect(page.getByText("Bookings wait here until the trip has dates.")).toBeVisible();
  await button(page, "Set the start date").click();
  await expect(page.getByLabel("Starts on")).toHaveValue("2026-09-15");
  await button(page, "Save").click();
  await expect(page.getByText("Bookings wait here")).toBeHidden();
  await page.getByRole("link", { name: "Plan", exact: true }).click();
  await expect(day(page, 1)).toContainText("Schooner sail");
});

test("a file that can't be added says why, and the Booking and the other files are kept", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const address = await make(nora);
  const page = await open(nora, `${address}/bookings`);
  await button(page, "Add a booking").click();
  await page.getByLabel("Name").fill("Chicago to Portland");
  await page.getByRole("group", { name: "Departure" }).getByLabel("Date").fill("2026-09-12");
  await page.getByLabel("Add files").setInputFiles([
    { name: "Photo.heic", mimeType: "image/heic", buffer: Buffer.from("\0\0\0\x18ftypheic more") },
    { name: "Seat.png", mimeType: "image/png", buffer: png },
    { name: "Pass.pdf", mimeType: "application/pdf", buffer: pdf },
  ]);
  await lose(page, "POST", "**/files?name=Pass.pdf");
  await button(page, "Add it").click();
  await expect(dialog(page).getByRole("alert").filter({ hasText: "It isn’t a PDF, JPEG, PNG or WebP." })).toBeVisible();
  await expect(dialog(page).getByRole("alert").filter({ hasText: "wasn’t saved" })).toBeVisible();
  await expect(button(dialog(page), /^Remove.*Photo.heic/)).toBeVisible();
  await button(page, "Try again").click();
  await expect(dialog(page)).toBeHidden();
  await expect(card(page, "Chicago to Portland").getByRole("link")).toHaveText(["Seat.png", "Pass.pdf"]);

  // It was added once, though saving took more than one try.
  await expect(page.getByRole("article")).toHaveCount(1);
  await button(page, "More for Chicago to Portland").click();
  await button(page, "Edit").click();
  await button(page, /^Remove.*Seat.png/).click();
  await button(page, "Save").click();
  await expect(card(page, "Chicago to Portland").getByRole("link")).toHaveText(["Pass.pdf"]);
});

test("two people who change a confirmation number choose which to keep", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const address = await make(nora);
  const id = await book(nora, address, flight);
  const page = await open(nora, `${address}/bookings`);
  await button(page, "More for Chicago to Portland").click();
  await button(page, "Edit").click();
  await page.getByLabel("Confirmation number", { exact: true }).fill("MINE11");
  await page.getByRole("group", { name: "Departure" }).getByLabel("Time").fill("09:00");
  const change = (data: object) => nora.api.patch(`/api${address}/bookings/${id}`, { data });
  expect((await change({ confirmation: { was: "QX71LM", now: "THEIRS" }, endTime: "12:00" })).status()).toBe(204);
  await button(page, "Save").click();
  await dialog(page).getByRole("radio", { name: "Theirs" }).check();
  await button(page, "Keep this").click();
  await expect(dialog(page)).toBeHidden();
  // The rest of what each changed is there too.
  await expect(card(page, "Chicago to Portland")).toHaveText(/09:00.*12:00.*THEIRS/s);

  await button(page, "More for Chicago to Portland").click();
  await button(page, "Edit").click();
  await page.getByLabel("Name").fill("Home");
  await nora.api.delete(`/api${address}/bookings/${id}`);
  await expect(dialog(page).getByRole("alert")).toContainText("Someone deleted this booking");
  await button(page, "Add it").click();
  await expect(card(page, "Home")).toContainText("THEIRS");
});

test("a Viewer sees no confirmation number or file until they are a Traveler", async ({ signIn, open }) => {
  const [nora, june] = [await signIn("Nora"), await signIn("June")];
  const address = await make(nora);
  await share(nora, address, june, "viewer");
  const id = await book(nora, address, { ...flight, travelers: [nora.id] });
  await nora.api.post(`/api${address}/bookings/${id}/files?name=Pass.pdf`, { data: pdf });
  const page = await open(june, `${address}/bookings`);
  await expect(card(page, "Chicago to Portland")).toContainText("Chicago time");
  await expect(page.getByText(/QX71LM|Pass|For Nora/)).toHaveCount(0);
  await expect(page.getByRole("main").getByRole("button")).toHaveText(["Itinerary PDF"]);
  await fitsEveryScreen(page);
  await travels(nora, address, june);
  await expect(button(page, "Copy the confirmation number QX71LM")).toBeVisible();
  await expect(page.getByRole("link", { name: "Pass.pdf" })).toBeVisible();
  await travels(nora, address, june, false);
  await expect(page.getByText(/QX71LM|Pass/)).toHaveCount(0);
});

test("Bookings fit every screen, with whatever is written in them", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const address = await make(nora);
  const long = "Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch and back";
  const id = await book(nora, address, { ...flight, name: long, confirmation: "X".repeat(60), travelers: [nora.id] });
  await nora.api.post(`/api${address}/bookings/${id}/files?name=${"n".repeat(140)}.pdf`, { data: pdf });
  await book(nora, address, { ...stay, endsOn: "2026-09-20" });
  const page = await open(nora, address);
  await expect(day(page, 1).getByRole("listitem")).toHaveCount(3);
  await fitsEveryScreen(page);
  await page.getByRole("link", { name: "Bookings", exact: true }).click();
  await expect(page.getByRole("article")).toHaveCount(2);
  await fitsEveryScreen(page);
  await button(page, `More for ${long}`).click();
  await button(page, "Edit").click();
  await page.getByLabel("Add files").setInputFiles({ name: "Seat.png", mimeType: "image/png", buffer: png });
  await fitsEveryScreen(page);
  await dialog(page).getByRole("radio", { name: "Stay" }).click();
  await fitsEveryScreen(page);
  await page.keyboard.press("Escape");
  await button(page, "More for Room in Bristol").click();
  await button(page, "Delete this booking").click();
  await fitsEveryScreen(page);
});
