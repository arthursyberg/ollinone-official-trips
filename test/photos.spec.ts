import { randomUUID } from "node:crypto";
import { request } from "node:http";
import { expect, test, type Person } from "./harness/index.ts";
import { expectNoMetadata, Maine, partsOf, photo, upload } from "./harness/journal.ts";

/** Both sizes of a photo, as files. */
async function both(person: Person, maine: Maine, id: string) {
  const [large, small] = await Promise.all(
    ["", "/small"].map(async (size) => {
      const response = await person.api.get(`${maine.at}/photos/${id}${size}`);
      expect(response.status()).toBe(200);
      expect(response.headers()["content-type"]).toBe("image/jpeg");
      return response.body();
    }),
  );
  return { large: large!, small: small! };
}

/** A JPEG that says it has this many pixels. */
function claiming(jpeg: Buffer, width: number, height: number) {
  const at = jpeg.indexOf(Buffer.from([0xff, 0xc0]));
  const changed = Buffer.from(jpeg);
  changed.writeUInt16BE(height, at + 5);
  changed.writeUInt16BE(width, at + 7);
  return changed;
}

test("a photo is an entry with a description, a Town and two sizes", async ({ signIn }) => {
  const [nora, theo] = [await signIn("nora"), await signIn("theo")];
  const maine = await Maine.start(nora);
  await maine.share(theo, "viewer");
  const [day] = maine.days as [string];
  const stop = await maine.stop(day);
  const id = await maine.photo(nora, day, { stop, text: " A lighthouse ", town: 4979975 }, photo("first-day.jpg"));
  expect(await maine.journal(theo)).toMatchObject([
    {
      ...{ id, day, stop, text: "A lighthouse", town: { id: 4979975 }, author: "nora", mine: false },
      photo: { width: 1600, height: 1200 },
    },
  ]);
  const { large, small } = await both(theo, maine, id);
  expect(partsOf(large)).toMatchObject({ width: 1600, height: 1200 });
  expect(partsOf(small)).toMatchObject({ width: 1024, height: 768 });
  expect(small.length).toBeLessThan(large.length);

  // Words are optional, and what is small already doesn't grow.
  const plain = await maine.photo(nora, day);
  expect((await maine.journal(nora))[1]).toMatchObject({ text: "", town: null, stop: null });
  expect(partsOf((await both(nora, maine, plain)).small)).toMatchObject({ width: 800, height: 600 });
  expect(await maine.change(nora, plain, { text: { was: "", now: "Red and gray" } })).toBe(204);
  expect(await maine.change(nora, plain, { text: { was: "Red and gray", now: "" } })).toBe(204);
});

test("no stored photo holds any metadata, whatever was sent", async ({ signIn }) => {
  const nora = await signIn("nora");
  const maine = await Maine.start(nora);
  const sent = photo("first-day.jpg");
  // All of it is there before.
  for (const secret of ["Exif", "SECRET-Camera", "SECRET-Comment", "SECRET-Town", "adobe", "ICC_PROFILE"])
    expect(sent.includes(secret), secret).toBe(true);
  const hidden = Buffer.concat([sent, Buffer.from("SECRET after the end"), sent]);
  for (const jpeg of [sent, hidden]) {
    const { large, small } = await both(nora, maine, await maine.photo(nora, maine.days[0]!, {}, jpeg));
    expectNoMetadata(large);
    expectNoMetadata(small);
  }
});

test("a photo keeps its colors, also one in gray or for print", async ({ signIn, open }) => {
  const nora = await signIn("nora");
  const maine = await Maine.start(nora);
  const page = await open(nora);
  const colors = async (name: string) => {
    const id = await maine.photo(nora, maine.days[0]!, {}, photo(name));
    return page.evaluate(
      async (paths) => {
        const found: number[][] = [];
        for (const path of paths) {
          const image = await createImageBitmap(await (await fetch(path)).blob());
          const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
          context.drawImage(image, 0, 0);
          for (const at of [0.25, 0.75])
            found.push([...context.getImageData(image.width / 2, image.height * at, 1, 1).data.slice(0, 3)]);
        }
        return found;
      },
      [`${maine.at}/photos/${id}`, `${maine.at}/photos/${id}/small`],
    );
  };
  const near = (found: number[][], top: number[], bottom: number[]) => {
    for (const [i, color] of [top, bottom, top, bottom].entries())
      for (const [j, part] of color.entries()) expect(Math.abs(found[i]![j]! - part)).toBeLessThan(6);
  };
  near(await colors("plain.jpg"), [0xa0, 0x30, 0x50], [0xd0, 0xd0, 0xe0]);
  near(await colors("gray.jpg"), [0x77, 0x77, 0x77], [0x77, 0x77, 0x77]);
  near(await colors("print.jpg"), [0x77, 0x77, 0x77], [0x22, 0x77, 0x77]);
});

test("what isn't a photo of at most 2560 pixels is refused, and nothing of it is kept", async ({ signIn, files }) => {
  const nora = await signIn("nora");
  const maine = await Maine.start(nora);
  const [day] = maine.days as [string];
  const plain = photo("plain.jpg");
  const wrong: Record<string, Buffer> = {
    "too large": photo("camera.jpg"),
    "a bomb": claiming(plain, 65_500, 65_500),
    "one pixel too wide": claiming(plain, 2561, 100),
    "no height": claiming(plain, 800, 0),
    "a WebP": photo("phone.webp"),
    "a PNG": photo("no-location.png"),
    "a HEIC": photo("iphone.heic"),
    "a page": Buffer.from("<script>alert(1)</script>"),
    "only a start": plain.subarray(0, 300),
    nothing: Buffer.alloc(0),
    "too many bytes": Buffer.concat([plain, Buffer.alloc(11 * 1024 * 1024)]),
  };
  for (const [what, jpeg] of Object.entries(wrong)) {
    const response = await maine.sendPhoto(nora, { day }, jpeg);
    expect([response.status(), await response.json()], what).toEqual([400, { error: "invalid" }]);
  }
  const { entry, photo: file } = upload({ day });
  const forms: Record<string, typeof file>[] = [{ entry }, { photo: file }, { photo: file, entry }];
  for (const multipart of forms) {
    expect((await nora.api.post(`${maine.at}/photos`, { multipart })).status()).toBe(400);
  }
  expect((await maine.sendPhoto(nora, { day, text: "a".repeat(1001) })).status()).toBe(400);
  expect((await maine.sendPhoto(nora, { day, town: 1 })).status()).toBe(400);
  expect((await maine.sendPhoto(nora, { day: randomUUID() })).status()).toBe(404);
  expect(await maine.journal(nora)).toEqual([]);
  expect(await files.count()).toBe(0);
});

test("a photo sent again because its answer was lost is there once, and nobody's is replaced", async ({
  signIn,
  files,
}) => {
  const [nora, theo] = [await signIn("nora"), await signIn("theo")];
  const maine = await Maine.start(nora);
  await maine.share(theo, "editor");
  const [day] = maine.days as [string];
  const headers = { "idempotency-key": randomUUID() };
  const send = async (person: Person, jpeg?: Buffer) => {
    const response = await person.api.post(`${maine.at}/photos`, { multipart: upload({ day }, jpeg), headers });
    expect(response.status()).toBe(201);
    return (await response.json()).id;
  };
  const [id, ...again] = await Promise.all([send(nora), send(nora), send(nora)]);
  expect(again).toEqual([id, id]);
  expect(await maine.journal(nora)).toHaveLength(1);
  expect(await files.count()).toBe(2);
  const before = (await both(nora, maine, id)).large;
  // The same key from someone else is another photo.
  expect(await send(theo, photo("first-day.jpg"))).not.toBe(id);
  expect((await both(nora, maine, id)).large.equals(before)).toBe(true);
  expect(await maine.journal(nora)).toHaveLength(2);
});

test("many photos at once from several Users all arrive", async ({ signIn }) => {
  test.slow();
  const nora = await signIn("nora");
  const maine = await Maine.start(nora);
  const people = [nora, ...(await Promise.all(["theo", "june", "ana"].map((name) => signIn(name))))];
  for (const person of people.slice(1)) await maine.share(person, "editor");
  const gray = photo("gray.jpg");
  const ids = await Promise.all(
    Array.from({ length: 12 }, (_, i) => maine.photo(people[i % people.length]!, maine.days[i % 4]!, {}, gray)),
  );
  expect((await maine.journal(nora)).map(({ id }) => id).sort()).toEqual(ids.sort());
});

test("a photo is only for who can see the Trip now, also if the browser has it already", async ({ signIn }) => {
  const [nora, theo] = [await signIn("nora"), await signIn("theo")];
  const [maine, tokyo] = [await Maine.start(nora), await Maine.start(nora)];
  await maine.share(theo, "viewer");
  const id = await maine.photo(nora, maine.days[0]!);
  const note = await maine.note(nora, maine.days[0]!, "No photo");
  const path = `${maine.at}/photos/${id}`;
  const first = (await theo.api.get(path)).headers();
  // It may be kept, but has to be asked about each time.
  expect(first["cache-control"]).toBe("private, no-cache");
  const known = { headers: { "if-modified-since": first["last-modified"]! } };
  expect((await theo.api.get(path, known)).status()).toBe(304);
  await maine.unshare(theo);
  for (const at of [path, `${path}/small`]) expect((await theo.api.get(at, known)).status()).toBe(404);
  // Nor is it in another Trip, and a note has none.
  for (const at of [`${tokyo.at}/photos/${id}`, `${maine.at}/photos/${note}`, `${maine.at}/photos/${randomUUID()}`])
    expect((await nora.api.get(at)).status()).toBe(404);
});

/** Sends a photo in two halves, with `between` in the middle. Gives the status, or nothing if `between` hung up. */
async function inHalves(url: string, person: Person, entry: Record<string, unknown>, between: () => Promise<boolean>) {
  const { cookies } = await person.api.storageState();
  const form = new FormData();
  form.set("entry", JSON.stringify(entry));
  form.set("photo", new Blob([photo("first-day.jpg")]));
  const whole = new Response(form);
  const type = whole.headers.get("content-type")!;
  const body = Buffer.from(await whole.arrayBuffer());
  const headers = {
    cookie: cookies.map(({ name, value }) => `${name}=${value}`).join("; "),
    origin: new URL(url).origin,
    "content-type": type,
    "content-length": body.length,
  };
  const sending = request(url, { method: "POST", headers, host: "127.0.0.1", port: new URL(url).port });
  const answered = new Promise<number | undefined>((resolve) => {
    sending.on("response", (response) => resolve(response.statusCode));
    sending.on("error", () => resolve(undefined));
  });
  await new Promise((resolve) => sending.write(body.subarray(0, body.length / 2), resolve));
  if (await between()) sending.end(body.subarray(body.length / 2));
  else sending.destroy();
  return answered;
}

test("an upload that breaks off leaves nothing", async ({ signIn, trips, files }) => {
  const nora = await signIn("nora");
  const maine = await Maine.start(nora);
  const url = `${trips.url}${maine.at}/photos`;
  expect(await inHalves(url, nora, { day: maine.days[0] }, async () => false)).toBe(undefined);
  // The next one isn't held up by it.
  expect(await inHalves(url, nora, { day: maine.days[0] }, async () => true)).toBe(201);
  expect(await maine.journal(nora)).toHaveLength(1);
  expect(await files.count()).toBe(2);
});

test("someone who loses access or their role during an upload adds nothing", async ({ signIn, trips, files }) => {
  const [nora, theo] = [await signIn("nora"), await signIn("theo")];
  const maine = await Maine.start(nora);
  const url = `${trips.url}${maine.at}/photos`;
  const during = async (what: () => Promise<void>) => {
    await maine.share(theo, "editor");
    return inHalves(url, theo, { day: maine.days[0] }, async () => {
      await what();
      return true;
    });
  };
  expect(await during(() => maine.unshare(theo))).toBe(404);
  expect(await during(() => maine.share(theo, "viewer"))).toBe(403);
  const deleted = async () => expect((await nora.api.delete(maine.at)).status()).toBe(204);
  expect(await during(deleted)).toBe(404);
  expect(await files.count()).toBe(0);
});

test("a removed photo is erased, and so is a file that a crash left in a Trip", async ({ signIn, trips, files }) => {
  const nora = await signIn("nora");
  const maine = await Maine.start(nora);
  const [first, second] = [await maine.photo(nora, maine.days[0]!), await maine.photo(nora, maine.days[0]!)];
  expect(await files.count()).toBe(4);
  expect(await maine.remove(nora, first)).toBe(204);
  expect((await nora.api.get(`${maine.at}/photos/${first}`)).status()).toBe(404);
  expect(await files.count()).toBe(2);

  await files.add(maine.at);
  expect(await files.count()).toBe(3);
  await trips.stop();
  await trips.start();
  await expect.poll(files.count).toBe(2);
  await both(nora, maine, second);
});

test("the Town nearest to a photo is found, and where it was taken is kept nowhere", async ({ signIn, trips }) => {
  const nora = await signIn("nora");
  const maine = await Maine.start(nora);
  const near = async (data: unknown) => {
    const response = await nora.api.post(`${maine.at}/towns/nearest`, { data });
    return [response.status(), response.status() === 200 ? (await response.json())?.name : undefined];
  };
  expect(await near({ lat: 44.1562, lon: -68.6667 })).toEqual([200, "Stonington"]);
  expect(await near({ lat: 43.6591, lon: -70.2568 })).toEqual([200, "Portland"]);
  for (const nowhere of [{ lat: 91, lon: 0 }, { lat: 0, lon: -181 }, { lat: "44", lon: 1 }, { lat: 44 }, {}])
    expect(await near(nowhere)).toEqual([400, undefined]);
  await maine.photo(nora, maine.days[0]!, {}, photo("first-day.jpg"));
  for (const secret of ["44.15", "68.66", "43.65", "70.25"]) expect(trips.log).not.toContain(secret);
});
