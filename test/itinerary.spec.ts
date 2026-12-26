import { readFileSync } from "node:fs";
import { expect, test, type Person } from "./harness/index.ts";
import { readPdf } from "./harness/pdf.ts";

const pdf = async ({ api }: Person, at: string, options = "") =>
  readPdf(await api.get(`${at}/itinerary.pdf${options}`));

/** Asks for something that has to work, and gives the answer. */
async function ask({ api }: Person, method: string, path: string, data?: unknown) {
  const response = await api.fetch(path, { method, data });
  expect(response.ok(), `${method} ${path}: ${response.status()}`).toBe(true);
  return response.status() === 204 ? undefined : response.json();
}

/** Makes a Trip, and gives its address and the ids of its Days. */
async function trip(owner: Person, data: Record<string, unknown> = {}) {
  const { id } = await ask(owner, "POST", "/api/trips", { name: "Maine", startsOn: "2026-09-12", days: 6, ...data });
  const at = `/api/trips/${id}`;
  const { days } = await ask(owner, "GET", at);
  return { at, days: days.map(({ id }: { id: string }) => id) as string[] };
}

/** The Trip in docs/design/itinerary-pdf.webp. */
async function maine(nora: Person, theo: Person) {
  const { at, days } = await trip(nora);
  await ask(nora, "PUT", `${at}/people/${theo.id}`, { role: "viewer" });
  for (const { id } of [nora, theo]) await ask(nora, "PUT", `${at}/travelers/${id}`, { traveling: true });
  const travelers = [nora.id, theo.id];
  const stop = (day: number, name: string, time?: string, more = {}) =>
    ask(nora, "POST", `${at}/stops`, { day: days[day - 1], name, time, ...more });
  await stop(3, "Pemaquid Point Lighthouse", "09:30", { address: "3115 Bristol Rd, Bristol, ME 04554" });
  await stop(3, "Look for sea glass", undefined, { note: "Nora says the small cove is best" });
  await stop(3, "Lobster roll on the dock");
  const inn = await ask(nora, "POST", `${at}/bookings`, {
    kind: "stay",
    name: "Room in Bristol",
    startsOn: "2026-09-14",
    startTime: "18:00",
    endsOn: "2026-09-15",
    endTime: "10:00",
    confirmation: "HB4419",
    travelers,
  });
  await stop(4, "Breakfast by the harbor", "09:00", { address: "Public Landing, Camden, ME 04843" });
  await ask(nora, "POST", `${at}/bookings`, {
    kind: "ticket",
    name: "Two-hour schooner sail",
    startsOn: "2026-09-15",
    startTime: "11:30",
    address: "Public Landing, Camden, ME 04843",
    confirmation: "K7Q2MX",
    travelers,
  });
  await stop(4, "Camden Hills State Park", "15:00", { address: "280 Belfast Rd, Camden, ME 04843" });
  await stop(4, "Blueberry pie", undefined, { note: "Anywhere that has some left" });
  return { at, days, inn: `${at}/bookings/${inn.id}` };
}

test("the Days someone picked, with everything on them in order", async ({ signIn }) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const { at, days } = await maine(nora, theo);
  const { pages, title } = await pdf(nora, at, `?days=${days[3]},${days[2]}&confirmations=true`);
  expect(title).toBe("Maine");
  expect(pages).toEqual([
    [
      "Maine",
      "Days 3 and 4 of 6, for Nora and Theo",
      "Day 3 Monday 14 September 2026, Bristol",
      "09:30 Pemaquid Point Lighthouse",
      "3115 Bristol Rd, Bristol, ME 04554",
      "Any time Look for sea glass",
      "Nora says the small cove is best",
      "Any time Lobster roll on the dock",
      "18:00 Room in Bristol, check in",
      "1 night, for Nora and Theo",
      "Confirmation number: HB4419",
      "Day 4 Tuesday 15 September 2026, Camden",
      "09:00 Breakfast by the harbor",
      "Public Landing, Camden, ME 04843",
      "10:00 Room in Bristol, check out",
      "11:30 Two-hour schooner sail",
      "Public Landing, Camden, ME 04843",
      "Ticket, for Nora and Theo",
      "Confirmation number: K7Q2MX",
      "15:00 Camden Hills State Park",
      "280 Belfast Rd, Camden, ME 04843",
      "Any time Blueberry pie",
      "Anywhere that has some left",
      "All times are local Page 1 of 1",
    ],
  ]);
});

test("confirmation numbers only for those who may see them, and only if they ask", async ({ signIn }) => {
  const [nora, theo, june] = [await signIn("Nora"), await signIn("Theo"), await signIn("June")];
  const { at } = await maine(nora, theo);
  await ask(nora, "PUT", `${at}/people/${june.id}`, { role: "viewer" });
  const text = async (person: Person, options: string) => (await pdf(person, at, options)).lines.join("\n");

  for (const person of [nora, theo]) {
    expect(await text(person, "?confirmations=true")).toMatch(/HB4419[^]*K7Q2MX/);
    for (const options of ["", "?confirmations=false"]) {
      const without = await text(person, options);
      expect(without).toContain("Room in Bristol, check in\n1 night, for Nora and Theo\nDay 4");
      expect(without).not.toMatch(/HB4419|K7Q2MX|Confirmation/);
    }
  }
  // June can look at the Trip but isn't going, so she isn't told who is either.
  for (const options of ["", "?confirmations=true"]) {
    const hers = await text(june, options);
    expect(hers).toContain("Room in Bristol, check in\n1 night\nDay 4");
    expect(hers).not.toMatch(/HB4419|K7Q2MX|Confirmation|Theo/);
  }
  await ask(nora, "PUT", `${at}/travelers/${june.id}`, { traveling: true });
  expect(await text(june, "?confirmations=true")).toContain("Confirmation number: HB4419");
});

test("a Day that comes without the start of a Booking still says all about it, once", async ({ signIn }) => {
  const nora = await signIn("Nora");
  const { at, days } = await trip(nora, { days: 4 });
  await ask(nora, "PUT", `${at}/travelers/${nora.id}`, { traveling: true });
  const address = "18 Main St, Stonington, ME 04681";
  await ask(nora, "POST", `${at}/bookings`, {
    kind: "stay",
    name: "Harbor inn",
    startsOn: "2026-09-12",
    endsOn: "2026-09-15",
    endTime: "10:00",
    address,
    confirmation: "HB4419",
    travelers: [nora.id],
  });
  const { lines } = await pdf(nora, at, `?confirmations=true&days=${days[1]},${days[2]},${days[3]}`);
  expect(lines.slice(1)).toEqual([
    "Days 2 to 4 of 4, for Nora",
    "Day 2 Sunday 13 September 2026, Stonington",
    "Night Harbor inn",
    address,
    "Night 2 of 3, for Nora",
    "Confirmation number: HB4419",
    "Day 3 Monday 14 September 2026, Stonington",
    "Night Harbor inn",
    "Night 3 of 3",
    "Day 4 Tuesday 15 September 2026, Stonington",
    "10:00 Harbor inn, check out",
  ]);
});

/** From Chicago to Portland, Maine. */
const flight = {
  kind: "flight",
  name: "Chicago to Portland",
  startsOn: "2026-09-12",
  startTime: "08:05",
  endsOn: "2026-09-12",
  endTime: "11:40",
  town: 4887398,
  endTown: 4975802,
  confirmation: "QX71LM",
};

test("times are those of the place, and what was skipped or is empty says so", async ({ signIn }) => {
  const nora = await signIn("Nora");
  const { at, days } = await trip(nora, { days: 2 });
  await ask(nora, "POST", `${at}/bookings`, flight);
  const stop = { day: days[0], name: "Lighthouse", time: "15:00", town: 4975802 };
  const { id } = await ask(nora, "POST", `${at}/stops`, stop);
  await ask(nora, "PATCH", `${at}/stops/${id}`, { skipped: true });
  await ask(nora, "POST", `${at}/stops`, { day: null, name: "Whale watching" });
  expect((await pdf(nora, at)).lines).toEqual([
    "Maine",
    "2 days",
    "Day 1 Saturday 12 September 2026, Portland",
    "08:05 Chicago to Portland, departure",
    "Flight, Chicago time",
    "11:40 Chicago to Portland, arrival",
    "Flight, Portland time",
    "15:00 Lighthouse",
    "Skipped",
    "Portland",
    "Day 2 Sunday 13 September 2026",
    "Nothing planned yet",
  ]);
});

test("a Trip without dates, with its Bookings at the end", async ({ signIn }) => {
  const nora = await signIn("Nora");
  const { at, days } = await trip(nora, { days: 2, startsOn: null });
  await ask(nora, "POST", `${at}/bookings`, flight);
  await ask(nora, "POST", `${at}/bookings`, { kind: "restaurant", name: "Fore Street", startsOn: "2026-09-13" });
  await ask(nora, "POST", `${at}/stops`, { day: days[0], name: "Lighthouse", town: 4975802 });
  const planned = ["Day 1 Portland", "Any time Lighthouse", "Portland"];
  expect((await pdf(nora, at, "?confirmations=true")).lines).toEqual([
    "Maine",
    "2 days",
    ...planned,
    "Day 2",
    "Nothing planned yet",
    "Other bookings",
    "12 Sep Chicago to Portland",
    "Flight",
    "Departure: Saturday 12 September 2026, 08:05, Chicago time",
    "Arrival: Saturday 12 September 2026, 11:40, Portland time",
    "Confirmation number: QX71LM",
    "13 Sep Fore Street",
    "Restaurant",
    "Sunday 13 September 2026",
  ]);
  // Who asks for one Day gets that Day.
  expect((await pdf(nora, at, `?days=${days[0]}`)).lines).toEqual(["Maine", "Day 1 of 2", ...planned]);
});

test("it has nothing of the Journal, and leaves nothing behind", async ({ signIn, fullTrip, files }) => {
  const nora = await signIn("Nora");
  const at = await fullTrip(nora);
  const before = await files.count();
  const response = await nora.api.get(`${at}/itinerary.pdf`);
  expect(response.headers()["cache-control"]).toBe("no-store");
  expect(response.headers()["content-disposition"]).toBe("attachment; filename*=UTF-8''Maine.pdf");
  const { lines } = await readPdf(response);
  expect(lines).toContain("09:30 Lighthouse");
  expect(lines.join("\n")).not.toContain("First lighthouse before lunch");
  expect((await response.body()).includes("/Subtype/Image")).toBe(false);
  expect(await files.count()).toBe(before);
});

test("Days that aren't in the Trip are refused", async ({ signIn }) => {
  const nora = await signIn("Nora");
  const [one, other] = [await trip(nora), await trip(nora)];
  const status = async (days: string) => (await nora.api.get(`${one.at}/itinerary.pdf?days=${days}`)).status();
  expect(await status(`${one.days[0]},${other.days[0]}`)).toBe(404);
  expect(await status("")).toBe(400);
  expect(await status("1")).toBe(400);
});

test("what someone typed is never taken for a program", async ({ signIn }) => {
  const nora = await signIn("Nora");
  const name = '#panic("no") *a* $x$ `b`';
  const { at, days } = await trip(nora, { name, days: 1, startsOn: null });
  const tricks = [
    '#read("/etc/passwd") #import "@preview/cetz:0.3.4"',
    "= Heading *bold* _it_ $sum_(x)^2$ `raw` <label> @ref // gone /* gone */",
    '\\u{41} \\ ~ -- --- ... \'quoted\' "quoted" https://example.org [link] {code} ]} ")',
    "- a list + of 1. things",
    "<script>alert(1)</script> &amp; %PDF (a) Tj",
  ];
  const [title, address, ...notes] = tricks;
  await ask(nora, "POST", `${at}/stops`, { day: days[0], name: title, address, town: null, note: notes.join("\n") });
  const booking = { kind: "ticket", name: title, startsOn: "2026-09-12", confirmation: "#sys.version" };
  await ask(nora, "POST", `${at}/bookings`, booking);
  const { lines, title: called } = await pdf(nora, at, "?confirmations=true");
  expect(called).toBe(name);
  expect(lines[0]).toBe(name);
  expect(lines.slice(3, 8)).toEqual([`Any time ${title}`, address, ...notes]);
  expect(lines).toContain("Confirmation number: #sys.version");
});

test("nothing runs off the page or gets lost between two, however long", async ({ signIn }) => {
  const nora = await signIn("Nora");
  const word = "Llanfair".repeat(10);
  const { at, days } = await trip(nora, { name: word, days: 1, startsOn: null });
  const paragraph = Array.from({ length: 560 }, (_, i) => `w${i}`).join(" ");
  const short = Array.from({ length: 150 }, (_, i) => `Line ${i} of it`);
  const wiki = `https://ru.wikipedia.org/wiki/${"Очень_длинное_название_".repeat(5)}`;
  const web = `https://example.org/${"a-long-path/".repeat(12)}?of=${"0123456789abcdef".repeat(3)}`;
  await ask(nora, "POST", `${at}/stops`, { day: days[0], name: word, note: [paragraph, ...short].join("\n") });
  await ask(nora, "POST", `${at}/stops`, { day: days[0], name: "W".repeat(120), address: web, note: wiki, town: null });
  await ask(nora, "POST", `${at}/stops`, { day: days[0], name: "The last" });
  const { pages, lines, title } = await pdf(nora, at);
  expect(title).toBe(word);
  expect(pages.length).toBeGreaterThan(4);
  expect(pages.map((page) => page.at(-1))).toEqual(
    pages.map((_, i) => `All times are local Page ${i + 1} of ${pages.length}`),
  );
  const together = lines.join(" ");
  expect(together).toContain(paragraph);
  expect(lines.filter((line) => line.startsWith("Line "))).toEqual(short);
  const letters = lines.join("");
  expect(letters.split(word)).toHaveLength(3);
  expect(letters).toContain("W".repeat(120));
  expect(letters).toContain(web);
  expect(letters).toContain(wiki);
  expect(lines.at(-1)).toBe("Any time The last");
});

test("addresses in every script can be read", async ({ signIn }) => {
  const nora = await signIn("Nora");
  const { at, days } = await trip(nora, { name: "Kraków und Đà Nẵng", days: 1, startsOn: null });
  const addresses: [string, number | null][] = [
    ["Διονυσίου Αρεοπαγίτου 15, Αθήνα 117 42", null],
    ["ул. Арбат, 10, Москва, 119002", null],
    ["북촌로 11길, 종로구, 서울특별시 03055", null],
    ["東京都台東区浅草2丁目3−1 〒111-0032", 1850147],
    ["台北市信義區信義路五段7號", 1668341],
    ["香港中環皇后大道中99號", 1819729],
    ["北京市东城区景山前街4号", 1816670],
    ["12 Phố Hàng Bạc, Hoàn Kiếm, Hà Nội ❤️ 🚢", null],
  ];
  // The letters of these are joined or turned around, so only some can be read back in order.
  const others = ["شارع المعز 12، القاهرة", "רחוב דיזנגוף 50, תל אביב", "ถนนมหาราช แขวงพระบรมมหาราชวัง กรุงเทพฯ 10200"];
  const more = ["რუსთაველის 12, თბილისი", "Աբովյան 1, Երևան", "ढाका মিরপুর சென்னை ភ្នំពេញ"];
  for (const [address, town] of [...addresses, ...[...others, ...more].map((address) => [address, null] as const)])
    await ask(nora, "POST", `${at}/stops`, { day: days[0], name: address, address, town });
  const { lines, boxes, fonts } = await pdf(nora, at);
  for (const [address] of addresses) expect(lines).toContain(address);
  expect(lines.join("\n")).toContain("דיזנגוף");
  expect(boxes).toBe(0);
  // Han letters take the form of the country they are in.
  for (const form of ["jp", "kr", "sc", "tc", "hk"]) expect(fonts).toContain(`NotoSansCJK${form}`);
  for (const script of ["Arabic", "Hebrew", "Thai", "Georgian", "Armenian"])
    expect(fonts).toContain(`NotoSans${script}`);

  // No font for this one, which also shows that the boxes above would have been noticed.
  await ask(nora, "POST", `${at}/stops`, { day: days[0], name: "አዲስ" });
  expect((await pdf(nora, at)).boxes).toBeGreaterThan(0);
});

test("the stripe wears the Trip's colors", async ({ signIn }) => {
  const nora = await signIn("Nora");
  const { at } = await trip(nora);
  const css = readFileSync(new URL("../web/src/looks.css", import.meta.url), "utf8");
  const sets = [...css.matchAll(/data-colors="(\w+)"\] {\s*--ground: (#\w+);\s*--second: (#\w+);/g)];
  expect(sets).toHaveLength(8);
  for (const [, colors, ground, second] of sets) {
    await ask(nora, "PATCH", `${at}/look`, { colors });
    expect((await pdf(nora, at)).colors, colors).toEqual(expect.arrayContaining([ground, second]));
  }
});

test("many who want a PDF at once all get theirs, but one that would fill the memory is refused", async ({
  signIn,
}) => {
  const nora = await signIn("Nora");
  const trips = await Promise.all(["Maine", "Japan", "Bath"].map((name) => trip(nora, { name, days: 30 })));
  const wanted = Array.from({ length: 24 }, (_, i) => trips[i % 3]!);
  const names = await Promise.all(wanted.map(async ({ at }) => (await pdf(nora, at)).lines[0]));
  expect(names).toEqual(wanted.map((_, i) => ["Maine", "Japan", "Bath"][i % 3]));

  const [{ at, days }] = trips as [{ at: string; days: string[] }];
  const note = "It was a dark and stormy night. ".repeat(150);
  for (let made = 0; made < 210; made += 30)
    await Promise.all(days.map((day) => ask(nora, "POST", `${at}/stops`, { day, name: "Lighthouse", note })));
  const refused = await nora.api.get(`${at}/itinerary.pdf`);
  expect(refused.status()).toBe(409);
  expect(await refused.json()).toEqual({ error: "itinerary_too_long" });
  // Fewer Days fit.
  expect((await pdf(nora, at, `?days=${days[0]}`)).pages.length).toBeGreaterThan(5);
});
