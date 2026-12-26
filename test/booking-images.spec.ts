import { crc32 } from "node:zlib";
import type { Page } from "@playwright/test";
import { expect, test, type Person } from "./harness/index.ts";
import { partsOf, photo } from "./harness/journal.ts";

const u32 = (value: number, littleEndian = false) => {
  const bytes = Buffer.alloc(4);
  if (littleEndian) bytes.writeUInt32LE(value);
  else bytes.writeUInt32BE(value);
  return bytes;
};
const latin1 = (text: string) => Buffer.from(text, "latin1");

/** The chunks of a PNG or WebP, by name. */
interface Chunk {
  name: string;
  data: Buffer;
}
function chunksOf(file: Buffer): Chunk[] {
  const png = file[0] === 0x89;
  const chunks: Chunk[] = [];
  for (let at = png ? 8 : 12; at < file.length;) {
    const length = png ? file.readUInt32BE(at) : file.readUInt32LE(at + 4);
    const name = file.toString("latin1", png ? at + 4 : at, png ? at + 8 : at + 4);
    const data = file.subarray(at + 8, at + 8 + length);
    expect(data.length, name).toBe(length);
    if (png) expect(file.readUInt32BE(at + 8 + length), `checksum of ${name}`).toBe(crc32(data, crc32(latin1(name))));
    chunks.push({ name, data });
    at += png ? 12 + length : 8 + length + (length % 2);
  }
  return chunks;
}
const pngOf = (chunks: Chunk[]) =>
  Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    ...chunks.flatMap(({ name, data }) => [
      ...[u32(data.length), latin1(name), data],
      u32(crc32(data, crc32(latin1(name)))),
    ]),
  ]);
const webpChunks = (chunks: Chunk[]) =>
  Buffer.concat(
    chunks.flatMap(({ name, data }) => [latin1(name), u32(data.length, true), data, Buffer.alloc(data.length % 2)]),
  );
function webpOf(chunks: Chunk[]) {
  const all = webpChunks(chunks);
  return Buffer.concat([latin1("RIFF"), u32(all.length + 4, true), latin1("WEBP"), all]);
}

/** Exif that says to turn the picture a quarter, and where it was taken. */
const turned = Buffer.concat([
  Buffer.from("49492a00080000000200", "hex"),
  // Orientation 6, and a maker's note.
  Buffer.from("120103000100000006000000", "hex"),
  Buffer.from("7c9207000d00000026000000", "hex"),
  Buffer.alloc(4),
  latin1("SECRET-Harbor"),
]);
const secret = latin1("SECRET-Town 44.1562, -68.6667");

/** A Booking of a new Trip. Gives where its files go. */
async function booked({ api }: Person) {
  const { id } = await (await api.post("/api/trips", { data: { name: "Maine" } })).json();
  const at = `/api/trips/${id}`;
  const booking = { kind: "ticket", name: "Sail", startsOn: "2026-09-12" };
  const made = await (await api.post(`${at}/bookings`, { data: booking })).json();
  const files = `${at}/bookings/${made.id}/files`;
  return {
    send: (data: Buffer) => api.post(`${files}?name=Ticket`, { data }),
    /** Adds it, and gives it as it comes back. */
    async stored(data: Buffer): Promise<Buffer> {
      const response = await api.post(`${files}?name=Ticket`, { data });
      expect(response.status()).toBe(201);
      const { id: file } = await response.json();
      const back = await (await api.get(`${files}/${file}`)).body();
      const { bookings } = await (await api.get(at)).json();
      const [{ size }] = bookings[0].private.files.filter((one: { id: string }) => one.id === file);
      expect(size).toBe(back.length);
      return back;
    },
  };
}

/** How a browser shows it: its size as it stands, and every pixel. */
const shown = (page: Page, file: Buffer) =>
  page.evaluate(async (file) => {
    const bytes = Uint8Array.from(atob(file), (byte) => byte.charCodeAt(0));
    const image = new Image();
    image.src = URL.createObjectURL(new Blob([bytes]));
    await image.decode();
    const canvas = new OffscreenCanvas(image.naturalWidth, image.naturalHeight);
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const hash = await crypto.subtle.digest("SHA-256", data);
    return `${canvas.width} × ${canvas.height} ${[...new Uint8Array(hash)].join(" ")}`;
  }, file.toString("base64"));

const traces = ["SECRET", "GPS", "Photoshop", "adobe", "xmp", "XMP", "2026", "44.15"];

test("an image of a Booking keeps nothing of who took it and where, and looks exactly the same", async ({
  signIn,
  open,
}) => {
  test.slow();
  const nora = await signIn("nora");
  const booking = await booked(nora);
  const page = await open(nora);

  const [header, , ...pixels] = chunksOf(photo("no-location.png"));
  const png = pngOf([
    header!,
    { name: "tEXt", data: Buffer.concat([latin1("Comment\0"), secret]) },
    { name: "eXIf", data: turned },
    { name: "gAMA", data: u32(45455) },
    { name: "tIME", data: Buffer.from("07ea090d0a0000", "hex") },
    { name: "iTXt", data: Buffer.concat([latin1("XML:com.adobe.xmp\0\0\0\0\0"), secret]) },
    ...pixels,
  ]);
  const [vp8x, vp8] = chunksOf(photo("phone.webp"));
  const flags = (value: number) => ({
    name: "VP8X",
    data: Buffer.concat([Buffer.from([value]), vp8x!.data.subarray(1)]),
  });
  const webp = webpOf([
    flags(0x0c),
    vp8!,
    { name: "EXIF", data: turned },
    { name: "XMP ", data: secret },
    { name: "SECR", data: secret },
  ]);
  const sent = {
    "a JPEG with all that a camera writes": Buffer.concat([photo("camera.jpg"), secret]),
    another: photo("first-day.jpg"),
    "one in the colors of a printer": photo("print.jpg"),
    "a turned PNG": Buffer.concat([png, secret]),
    "a PNG that is upright": photo("no-location.png"),
    "a turned WebP": Buffer.concat([webp, secret]),
    "a WebP that is upright": photo("phone.webp"),
  };
  for (const [what, file] of Object.entries(sent)) {
    const back = await booking.stored(file);
    for (const trace of traces) expect(back.includes(trace), `${trace} in ${what}`).toBe(false);
    expect(await shown(page, back), what).toBe(await shown(page, file));
  }
  // It isn't only the pixels that are turned: the browser was told how.
  expect(await shown(page, await booking.stored(sent["a turned PNG"]))).toMatch(/^1200 × 900 /);
  const jpeg = await booking.stored(sent["a JPEG with all that a camera writes"]);
  expect(partsOf(jpeg).after).toBe(0);
  expect(await shown(page, jpeg)).toMatch(/^2100 × 2800 /);

  // What is left are the pixels, their colors and which way is up.
  expect(chunksOf(await booking.stored(png)).map(({ name }) => name)).toEqual(["IHDR", "eXIf", "gAMA", "IDAT", "IEND"]);
  const bare = chunksOf(await booking.stored(webp));
  expect(bare.map(({ name }) => name)).toEqual(["VP8X", "VP8 ", "EXIF"]);
  expect(bare[0]!.data[0]).toBe(0x08);
  expect(chunksOf(await booking.stored(photo("phone.webp"))).map(({ name }) => name)).toEqual(["VP8X", "VP8 "]);
  // One without any comes back as it was sent.
  expect(await booking.stored(photo("plain.jpg"))).toEqual(photo("plain.jpg"));
});

test("a WebP that moves still does, without what else is in it", async ({ signIn, open }) => {
  const nora = await signIn("nora");
  const booking = await booked(nora);
  const [vp8x, vp8] = chunksOf(photo("phone.webp"));
  const frame = Buffer.concat([
    // At the top left, as large as the whole, for 100 milliseconds.
    Buffer.alloc(6),
    vp8x!.data.subarray(4, 10),
    Buffer.from([100, 0, 0, 0]),
    webpChunks([vp8!, { name: "NOTE", data: secret }]),
  ]);
  const file = webpOf([
    { name: "VP8X", data: Buffer.concat([Buffer.from([0x06]), vp8x!.data.subarray(1)]) },
    { name: "ANIM", data: Buffer.alloc(6) },
    { name: "ANMF", data: frame },
    { name: "ANMF", data: frame },
    { name: "XMP ", data: secret },
  ]);
  const back = await booking.stored(file);
  expect(back.includes("SECRET")).toBe(false);
  expect(chunksOf(back).map(({ name }) => name)).toEqual(["VP8X", "ANIM", "ANMF", "ANMF"]);
  const page = await open(nora);
  expect(await shown(page, back)).toBe(await shown(page, file));
});

test("an image that is broken is refused, and one that stops early is taken as far as it goes", async ({
  signIn,
  open,
  files,
}) => {
  const nora = await signIn("nora");
  const booking = await booked(nora);
  const [jpeg, png, webp] = ["camera.jpg", "no-location.png", "phone.webp"].map(photo) as [Buffer, Buffer, Buffer];
  const broken = {
    "nothing but its start": jpeg.subarray(0, 20),
    "no pixels": Buffer.from("ffd8ffd9", "hex"),
    "half a PNG": png.subarray(0, 3000),
    "a PNG without pixels": pngOf(chunksOf(png).filter(({ name }) => name !== "IDAT")),
    "a chunk longer than the file": Buffer.concat([
      png.subarray(0, 8),
      Buffer.from("ffffffff", "hex"),
      png.subarray(12),
    ]),
    "half a WebP": webp.subarray(0, 1000),
    "a WebP without pixels": webpOf(chunksOf(webp).filter(({ name }) => name !== "VP8 ")),
  };
  for (const [what, data] of Object.entries(broken)) {
    const response = await booking.send(data);
    expect([response.status(), await response.json()], what).toEqual([409, { error: "not_a_file_we_take" }]);
  }
  expect(await files.count()).toBe(0);
  const page = await open(nora);
  const early = jpeg.subarray(0, jpeg.length - 20_000);
  const back = await booking.stored(early);
  expect(back.includes("SECRET")).toBe(false);
  expect(await shown(page, back)).toBe(await shown(page, early));
});

test("a large image is taken however it arrives, as it was except for its metadata", async ({ signIn, trips }) => {
  const nora = await signIn("nora");
  const booking = await booked(nora);
  const [start, end] = [photo("camera.jpg").subarray(0, -2), Buffer.from("ffd9", "hex")];
  // Pixels that go on, with every byte that means something in them.
  const more = Buffer.alloc(20 * 1024 * 1024, Buffer.from("00ff00ffd0a5ff00", "hex"));
  const back = await booking.stored(Buffer.concat([start, more, end, secret]));
  expect(back.includes("SECRET")).toBe(false);
  expect(back.subarray(-more.length - 2).equals(Buffer.concat([more, end]))).toBe(true);

  // In pieces that end anywhere.
  const { cookies } = await nora.api.storageState();
  const { id } = await (await nora.api.post("/api/trips", { data: { name: "Bath" } })).json();
  const ticket = { kind: "ticket", name: "Sail", startsOn: "2026-09-12" };
  const other = await (await nora.api.post(`/api/trips/${id}/bookings`, { data: ticket })).json();
  const files = `/api/trips/${id}/bookings/${other.id}/files`;
  const whole = photo("first-day.jpg");
  let at = 0;
  const response = await fetch(`${trips.url}${files}`, {
    method: "POST",
    headers: { origin: trips.url, cookie: cookies.map(({ name, value }) => `${name}=${value}`).join("; ") },
    body: new ReadableStream({
      async pull(to) {
        if (at >= whole.length) return to.close();
        to.enqueue(new Uint8Array(whole.subarray(at, (at += 97))));
        await new Promise((resolve) => setImmediate(resolve));
      },
    }),
    duplex: "half",
  } as RequestInit);
  expect(response.status).toBe(201);
  const { id: file } = (await response.json()) as { id: string };
  expect(await (await nora.api.get(`${files}/${file}`)).body()).toEqual(await booking.stored(whole));
});
