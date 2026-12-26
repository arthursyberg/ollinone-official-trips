import { randomBytes, randomUUID } from "node:crypto";
import type { APIResponse } from "@playwright/test";
import { listen } from "./harness/events.ts";
import { expect, test, type Person } from "./harness/index.ts";
import { upload as photo } from "./harness/journal.ts";

/** The start of a file of each kind, and something after it. */
const contents = {
  "application/pdf": Buffer.from("%PDF-1.7\nBoarding pass QX71LM"),
  "image/jpeg": Buffer.from("ffd8ffe000104a46494600010100", "hex"),
  "image/png": Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"),
  "image/webp": Buffer.from("RIFF\x24\0\0\0WEBPVP8 more", "latin1"),
};
const pdf = contents["application/pdf"];

/** A Trip of this Owner's with one Booking. */
async function booked(owner: Person) {
  const trip = await owner.api.post("/api/trips", { data: { name: "Maine", startsOn: "2026-09-12", days: 2 } });
  const at = `/api/trips/${(await trip.json()).id}`;
  const made = await owner.api.post(`${at}/bookings`, {
    data: { kind: "flight", name: "Chicago to Portland", startsOn: "2026-09-12", confirmation: "QX71LM" },
  });
  expect(made.status()).toBe(201);
  return { at, booking: `${at}/bookings/${(await made.json()).id}` };
}
const upload = ({ api }: Person, booking: string, name: string, data: Buffer): Promise<APIResponse> =>
  api.post(`${booking}/files?name=${encodeURIComponent(name)}`, { data });
/** Uploads a file that has to be taken, and gives its address. */
async function add(person: Person, booking: string, name = "Boarding passes.pdf", data = pdf) {
  const response = await upload(person, booking, name, data);
  expect(response.status(), name).toBe(201);
  return `${booking}/files/${(await response.json()).id}`;
}
const share = async (owner: Person, at: string, user: Person, role: string) =>
  expect((await owner.api.put(`${at}/people/${user.id}`, { data: { role } })).status()).toBe(204);
const travels = async (owner: Person, at: string, user: Person, traveling = true) =>
  expect((await owner.api.put(`${at}/travelers/${user.id}`, { data: { traveling } })).status()).toBe(204);
const read = async ({ api }: Person, at: string) => (await api.get(at)).json();
const files = async (person: Person, at: string): Promise<{ name: string; type: string; size: number }[]> =>
  (await read(person, at)).bookings[0].private.files;

test("a Viewer who isn't a Traveler gets no confirmation number, file or name of a Traveler from any route", async ({
  signIn,
  trips,
}) => {
  const [nora, theo, june] = [await signIn("Nora"), await signIn("Theo-the-traveler"), await signIn("June")];
  const { at, booking } = await booked(nora);
  await share(nora, at, theo, "viewer");
  await share(nora, at, june, "viewer");
  await travels(nora, at, theo);
  expect((await nora.api.patch(booking, { data: { travelers: [theo.id, june.id] } })).status()).toBe(204);
  const file = await add(nora, booking);
  const id = file.split("/").at(-1)!;

  // What it is and when, she does see.
  const seen = await read(june, at);
  expect(seen).toMatchObject({ traveling: false, travelers: null });
  expect(seen.bookings).toMatchObject([{ name: "Chicago to Portland", startsOn: "2026-09-12", private: null }]);
  expect(seen.days[0].items).toMatchObject([{ booking: booking.split("/").at(-1), moment: "start" }]);
  const news = await listen(june, `${trips.url}${at}/events`);
  const wrong = { data: { confirmation: { was: "", now: "guess" } } };
  const answers = [
    await june.api.get(at),
    await june.api.get("/api/trips"),
    await june.api.get(file),
    await june.api.get(`${booking}/files`),
    await june.api.get(`${booking}/files/${randomUUID()}`),
    await june.api.patch(booking, wrong),
    await june.api.put(`${booking}/right`, { data: { moved: 1 } }),
    await june.api.delete(file),
    await upload(june, booking, "a.pdf", pdf),
    await june.api.get(`${at}/people`),
  ];
  // Someone else changes it while she watches.
  expect((await nora.api.patch(booking, { data: { startTime: "08:05" } })).status()).toBe(204);
  await expect.poll(news.changes).toBe(2);
  news.close();
  const told = [...(await Promise.all(answers.map((answer) => answer.text()))), news.heard()].join("\n");
  for (const secret of ["QX71LM", "Boarding", id, theo.username, theo.id]) expect(told, secret).not.toContain(secret);
  // It says no more about a file that is there than about one that isn't.
  expect([answers[2]!.status(), await answers[2]!.text()]).toEqual([answers[4]!.status(), await answers[4]!.text()]);

  // A Traveler gets all of it, though only a Viewer.
  const his = await read(theo, at);
  expect(his).toMatchObject({ role: "viewer", traveling: true });
  expect(his.travelers).toEqual([{ id: theo.id, username: theo.username }]);
  expect(his.bookings[0].private).toEqual({
    confirmation: "QX71LM",
    travelers: [theo.id],
    files: [{ id, name: "Boarding passes.pdf", type: "application/pdf", size: pdf.length }],
  });
  expect(await (await theo.api.get(file)).body()).toEqual(pdf);

  // And nothing from the moment he no longer is one, whatever address he kept.
  await travels(nora, at, theo, false);
  expect((await theo.api.get(file)).status()).toBe(403);
  expect((await read(theo, at)).bookings[0].private).toBe(null);
  // The Booking isn't for him any more either, also once he goes again.
  await travels(nora, at, theo);
  expect((await read(theo, at)).bookings[0].private.travelers).toEqual([]);
});

test("a file is taken by what is in it, whatever it is called", async ({ signIn, files: storage }) => {
  const nora = await signIn("Nora");
  const { at, booking } = await booked(nora);
  for (const [type, data] of Object.entries(contents)) {
    const file = await add(nora, booking, "page.html", data);
    const response = await nora.api.get(file);
    expect(response.headers()["content-type"]).toBe(type);
    expect(await response.body()).toEqual(data);
  }
  // None can be saved as something that runs, and the usual endings stay as they are.
  await add(nora, booking, "Pass.JPEG", contents["image/jpeg"]);
  await add(nora, booking, "../../etc/\u202Epasswd\n", pdf);
  await add(nora, booking, "", pdf);
  expect((await files(nora, at)).map(({ name }) => name)).toEqual([
    "page.html.pdf",
    "page.html.jpg",
    "page.html.png",
    "page.html.webp",
    "Pass.JPEG",
    "-..-etc-passwd.pdf",
    "File.pdf",
  ]);
  const count = await storage.count();
  const refused = [
    "<!doctype html><script>alert(1)</script>",
    "<svg xmlns='http://www.w3.org/2000/svg'/>",
    " %PDF-1.7",
    "GIF89a too old",
    "%PD",
    "",
  ];
  for (const content of refused) {
    const response = await upload(nora, booking, "Ticket.pdf", Buffer.from(content));
    expect([response.status(), await response.json()], content).toEqual([409, { error: "not_a_file_we_take" }]);
  }
  // Nothing is left of them.
  expect(await storage.count()).toBe(count);
});

test("nothing in a file can run at Trips' own address", async ({ signIn, open, trips }) => {
  const nora = await signIn("Nora");
  const { booking } = await booked(nora);
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  );
  const hostile = Buffer.concat([png, Buffer.from("<script>document.title = 'ran'</script>")]);
  const image = await add(nora, booking, 'a"; filename=b.html\r\nX: é.png', hostile);
  const headers = (await nora.api.get(image)).headers();
  expect(headers).toMatchObject({
    "content-type": "image/png",
    "content-disposition": "inline; filename*=UTF-8''a%22%3B%20filename%3Db.htmlX%3A%20%C3%A9.png",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    "x-content-type-options": "nosniff",
    "cross-origin-resource-policy": "same-origin",
    "cache-control": "no-store",
  });
  const page = await open(nora, image);
  await expect(page.locator("img")).toBeVisible();
  expect(await page.title()).not.toContain("ran");
  // It has no address of its own, so it could reach nothing of Trips.
  expect(await page.evaluate(() => origin)).toBe("null");

  // A PDF is saved and never shown here.
  const file = await add(nora, booking);
  const attached = await nora.api.get(file);
  expect(attached.headers()["content-disposition"]).toBe("attachment; filename*=UTF-8''Boarding%20passes.pdf");
  // Another App can't put a page of Trips' around it, or send one in someone's name.
  const foreign = await nora.api.post(`${booking}/files`, { data: pdf, headers: { origin: `${trips.url}.example` } });
  expect(foreign.status()).toBe(403);
});

test("a file of 25 MB is taken and a larger one refused, also when it doesn't say how large it is", async ({
  signIn,
  files: storage,
  trips,
}) => {
  test.slow();
  const nora = await signIn("Nora");
  const { at, booking } = await booked(nora);
  const largest = Buffer.concat([pdf, randomBytes(25 * 1024 * 1024 - pdf.length)]);
  const file = await add(nora, booking, "Large.pdf", largest);
  expect((await (await nora.api.get(file)).body()).equals(largest)).toBe(true);
  // More than `/tmp` holds, if any of it went there.
  await Promise.all([1, 2, 3].map(() => add(nora, booking, "Large.pdf", largest)));
  const response = await upload(nora, booking, "Larger.pdf", Buffer.concat([largest, Buffer.from("!")]));
  expect([response.status(), await response.json()]).toEqual([409, { error: "too_large" }]);

  const { cookies } = await nora.api.storageState();
  // More than Trips takes in to say why. It may hang up in the middle.
  let left = 60;
  const unannounced = await fetch(`${trips.url}${booking}/files`, {
    method: "POST",
    headers: { origin: trips.url, cookie: cookies.map(({ name, value }) => `${name}=${value}`).join("; ") },
    body: new ReadableStream({
      start: (to) => to.enqueue(new Uint8Array(pdf)),
      pull: (to) => (left-- ? to.enqueue(new Uint8Array(1024 * 1024)) : to.close()),
    }),
    duplex: "half",
  } as RequestInit).then(
    ({ status }) => status,
    () => "cut off",
  );
  expect([409, "cut off"]).toContain(unannounced);
  expect(await files(nora, at)).toHaveLength(4);
  await expect.poll(storage.count).toBe(4);
});

test("a Booking has 20 files at most, and removing one or the Booking erases them", async ({
  signIn,
  files: storage,
}) => {
  const nora = await signIn("Nora");
  const { at, booking } = await booked(nora);
  const all = [];
  for (let i = 0; i < 20; i++) all.push(await add(nora, booking, `${i}.pdf`));
  const response = await upload(nora, booking, "One more.pdf", pdf);
  expect([response.status(), await response.json()]).toEqual([409, { error: "too_many_files" }]);
  expect(await storage.count()).toBe(20);

  expect((await nora.api.delete(all[3]!)).status()).toBe(204);
  expect((await nora.api.get(all[3]!)).status()).toBe(404);
  expect((await nora.api.delete(all[3]!)).status()).toBe(404);
  expect(await storage.count()).toBe(19);
  // A file is only found with its own Booking.
  const other = await booked(nora);
  const elsewhere = all[0]!.replace(booking, other.booking);
  expect((await nora.api.get(elsewhere)).status()).toBe(404);
  expect((await nora.api.delete(elsewhere)).status()).toBe(404);
  expect((await nora.api.delete(booking)).status()).toBe(204);
  expect(await storage.count()).toBe(0);
  expect((await read(nora, at)).bookings).toEqual([]);
});

test("a file that a crash left in a Trip is swept away, and the others stay", async ({
  signIn,
  trips,
  clock,
  files: storage,
}) => {
  const nora = await signIn("Nora");
  const { at, booking } = await booked(nora);
  const file = await add(nora, booking);
  const { days } = await (await nora.api.get(at)).json();
  expect((await nora.api.post(`${at}/photos`, { multipart: photo({ day: days[0].id }) })).status()).toBe(201);
  // A photo is stored in two sizes.
  expect(await storage.count()).toBe(3);
  await storage.add(at);
  await trips.kill();
  await trips.start();
  await expect.poll(storage.count).toBe(3);
  await clock.set(clock.now);
  expect(await (await nora.api.get(file)).body()).toEqual(pdf);
  // The one that runs each hour as well.
  await storage.add(at);
  await clock.pass(1);
  await expect.poll(storage.count).toBe(3);
  expect(await (await nora.api.get(file)).body()).toEqual(pdf);
});

test("a sweep leaves alone what is being uploaded", async ({ signIn, trips, clock, files: storage }) => {
  const nora = await signIn("Nora");
  const { at, booking } = await booked(nora);
  const { cookies } = await nora.api.storageState();
  let more!: ReadableStreamDefaultController<Uint8Array>;
  const answer = fetch(`${trips.url}${booking}/files?name=Slow.pdf`, {
    method: "POST",
    headers: { origin: trips.url, cookie: cookies.map(({ name, value }) => `${name}=${value}`).join("; ") },
    body: new ReadableStream({ start: (to) => (more = to).enqueue(new Uint8Array(pdf)) }),
    duplex: "half",
  } as RequestInit);
  await expect.poll(storage.count).toBe(1);
  // A stray shows that the sweep was here.
  await storage.add(at);
  await clock.pass(1);
  await expect.poll(storage.count).toBe(1);
  more.enqueue(new Uint8Array(Buffer.from(" and the rest")));
  more.close();
  expect((await answer).status).toBe(201);
  expect(await files(nora, at)).toMatchObject([{ size: pdf.length + 13 }]);
});

test("an Editor who is taken off the Trip during an upload adds nothing", async ({ signIn, trips, files: storage }) => {
  const [nora, june] = [await signIn("Nora"), await signIn("June")];
  const { at, booking } = await booked(nora);
  expect((await nora.api.put(`${at}/people/${june.id}`, { data: { role: "editor" } })).status()).toBe(204);
  const { cookies } = await june.api.storageState();
  let more!: ReadableStreamDefaultController<Uint8Array>;
  const answer = fetch(`${trips.url}${booking}/files?name=Late.pdf`, {
    method: "POST",
    headers: { origin: trips.url, cookie: cookies.map(({ name, value }) => `${name}=${value}`).join("; ") },
    body: new ReadableStream({ start: (to) => (more = to).enqueue(new Uint8Array(pdf)) }),
    duplex: "half",
  } as RequestInit);
  await expect.poll(storage.count).toBe(1);
  expect((await nora.api.delete(`${at}/people/${june.id}`)).status()).toBe(204);
  more.close();
  expect((await answer).status).toBe(404);
  await expect.poll(storage.count).toBe(0);
  expect(await files(nora, at)).toEqual([]);
});

test("an upload that breaks off leaves nothing", async ({ signIn, trips, files: storage }) => {
  const nora = await signIn("Nora");
  const { at, booking } = await booked(nora);
  const { cookies } = await nora.api.storageState();
  const breaking = new AbortController();
  const answer = fetch(`${trips.url}${booking}/files?name=Lost.pdf`, {
    method: "POST",
    headers: { origin: trips.url, cookie: cookies.map(({ name, value }) => `${name}=${value}`).join("; ") },
    body: new ReadableStream({ start: (to) => to.enqueue(new Uint8Array(pdf)) }),
    duplex: "half",
    signal: breaking.signal,
  } as RequestInit).catch(() => "broken off");
  await expect.poll(storage.count).toBe(1);
  breaking.abort();
  expect(await answer).toBe("broken off");
  await expect.poll(storage.count).toBe(0);
  expect(await files(nora, at)).toEqual([]);
});
