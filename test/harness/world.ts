import { expect, type Page } from "@playwright/test";
import type { Person } from "./index.ts";
import { Maine, photo } from "./journal.ts";
import { coast, writeCard } from "./postcards.ts";
import { towns } from "./route.ts";

export const LONG = "maximiliana-konstantinopolitanskaya-von-und-zu-hohenlohe";
export const VILLAGE = "Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch";

export interface World {
  /** Four Days from 12 September 2026, with much on every one. Nora's. */
  full: Maine;
  /** A Trip with a name, one Day, and nothing else. Nora's. */
  bare: Maine;
  /** Someone with a long name who may change `full` and is on their way. */
  editor: Person;
  /** Someone who only looks. */
  viewer: Person;
}

/** What a household has after a while: Trips of every kind, one of them full of long names, notes and photos. */
export async function world(nora: Person, signIn: (who: string) => Promise<Person>): Promise<World> {
  const [editor, viewer, removed] = [await signIn(LONG), await signIn("June"), await signIn("Theo")];
  const post = async (path: string, data: unknown) => {
    const response = await nora.api.post(path, { data });
    expect(response.ok(), path).toBe(true);
    return response.status() === 204 ? undefined : response.json();
  };

  for (const [name, startsOn, days] of [
    ["Bahamas", "2025-03-02", 7],
    ["Île-de-Bréhat", "2024-08-02", 3],
    ["北京", "2027-04-01", 9],
  ] as const)
    await post("/api/trips", { name, startsOn, days });
  const gone = await post("/api/trips", { name: "Somewhere we never went after all", days: 2 });
  await nora.api.delete(`/api/trips/${gone.id}`);
  const bare = await Maine.start(nora, { name: "Japan, some day", days: 1, startsOn: null });

  const full = await coast(nora, { name: `${VILLAGE} and Maine` });
  const [one, two, three, four] = full.days as [string, string, string, string];
  await full.share(editor, "editor");
  await full.share(viewer, "viewer");
  await full.share(removed, "editor");
  for (const { id } of [nora, editor]) {
    expect((await nora.api.put(`${full.at}/travelers/${id}`, { data: { traveling: true } })).status()).toBe(204);
  }
  const long = `Walk from ${VILLAGE} to the harbor and back`;
  const note =
    "Low tide is at 10:40, so go early and bring boots. ".repeat(6) + "https://example.com/" + "x".repeat(90);
  const address = "45 Main St, Stonington, ME 04681";
  await full.stop(one, "Breakfast", { time: "08:15", address });
  await full.stop(two, long, { time: "09:30", address: `${"Harbor road ".repeat(12)}\n${address}`, note });
  const skipped = await full.stop(three, "Whale watching", { time: "13:00", note: "Bring a jacket" });
  await nora.api.patch(`${full.at}/stops/${skipped}`, { data: { skipped: true } });
  for (const day of [one, two, three, four])
    for (const name of ["Coffee", "Second hand books", "Ice cream"]) await full.stop(day, name);
  await full.stop(null, long, { address, note, time: "10:00" });
  for (const name of ["Lobster rolls", "Acadia", "Kayaks"]) await full.stop(null, name);

  const booking = async (data: Record<string, unknown>) => (await post(`${full.at}/bookings`, data)).id as string;
  const flight = await booking({
    ...{ kind: "flight", name: `UA 1234 with ${VILLAGE} Airways`, startsOn: "2026-09-12", startTime: "06:10" },
    ...{ endsOn: "2026-09-12", endTime: "09:55", town: towns.chicago, endTown: towns.portland, address: "" },
    ...{ endAddress: "Portland International Jetport, 1001 Westbrook St, Portland, ME 04102" },
    ...{ confirmation: "QX71LM".repeat(9), travelers: [nora.id, editor.id] },
  });
  const pass = Buffer.from("%PDF-1.7 a pass");
  await nora.api.post(`${full.at}/bookings/${flight}/files?name=${"Boarding".repeat(12)}.pdf`, { data: pass });
  await booking({
    ...{ kind: "stay", name: "Harbor inn", startsOn: "2026-09-12", startTime: "15:00", endsOn: "2026-09-15" },
    ...{ endTime: "10:00", address: "18 Main St, Camden, ME 04843", confirmation: "HB4419" },
  });
  await booking({ kind: "restaurant", name: "Primo", startsOn: "2026-09-13", startTime: "19:30", town: towns.camden });
  await booking({ kind: "car", name: "Small car", startsOn: "2026-09-12", endsOn: "2026-09-20", town: towns.portland });

  await full.note(nora, one, "Fog all morning, and then the whole bay at once.");
  await full.note(editor, two, `${VILLAGE.repeat(2)}\n\n${"We walked until dark. ".repeat(30)}`);
  await full.note(removed, two, "The best pie of my life.");
  await full.unshare(removed);
  const pictures: string[] = [];
  for (const [day, name, text] of [
    [one, "plain.jpg", ""],
    [two, "first-day.jpg", "A white lighthouse on a rock"],
    [two, "plain.jpg", `Everyone at ${VILLAGE}`],
    [three, "first-day.jpg", ""],
  ] as const)
    pictures.push(await full.photo(nora, day, { text, town: towns.camden }, photo(name)));
  await writeCard(full, nora, {
    ...{ message: "Eleven sails came round the point. ".repeat(10), to: `${LONG}\nThe kitchen fridge` },
    ...{ photos: pictures.slice(0, 2) },
  });
  await writeCard(full, editor, { message: "Phở in Kraków", to: "Grandma", photos: pictures.slice(0, 1) });
  return { full, bare, editor, viewer };
}

/** Something to look at in that world: a page, or what a button on it opens. */
interface Sight {
  name: string;
  /** Nora, unless it says otherwise. */
  who?: "nora" | "editor" | "viewer" | "newcomer";
  path: (world: World) => string;
  act?: (page: Page) => Promise<unknown>;
  /** The colors outside a Trip are always the same. */
  outside?: true;
}

const press = async (page: Page, ...names: (string | RegExp)[]) => {
  for (const name of names)
    await page
      .getByRole("button", { name, exact: typeof name === "string" })
      .first()
      .click();
};
const sight = (name: string, tab: string, act?: Sight["act"], who?: Sight["who"]): Sight => ({
  ...{ name, act, who },
  path: ({ full }) => `${full.page}/${tab}`,
});
const outside = (name: string, path: string, who?: Sight["who"], act?: Sight["act"]): Sight => ({
  ...{ name, who, act, outside: true },
  path: () => path,
});
const bare = (name: string, tab: string): Sight => ({ name, path: ({ bare }) => `${bare.page}/${tab}` });
const dialog = (page: Page) => page.getByRole("dialog");

/** Every page and dialog, by when it is there. */
export const sights: { when: string; at: string; seen: Sight[] }[] = [
  {
    when: "outside a Trip",
    at: "2026-06-15T09:00:00Z",
    seen: [
      outside("all Trips", "/"),
      outside("no Trips", "/", "newcomer"),
      outside("a new Trip", "/", "nora", (page) => press(page, "Plan a trip")),
      outside("the account menu", "/", "editor", (page) => press(page, LONG)),
      outside("about", "/about"),
      outside("Recently deleted", "/recently-deleted"),
      outside("nothing deleted", "/recently-deleted", "newcomer"),
      outside("no Postcards", "/postcards", "newcomer"),
      outside("nothing here", "/nothing"),
    ],
  },
  {
    when: "planning a Trip",
    at: "2026-06-15T09:00:00Z",
    seen: [
      sight("the plan", "plan"),
      sight("the plan for a Viewer", "plan", undefined, "viewer"),
      bare("an empty plan", "plan"),
      sight("a new Stop", "plan", (page) => press(page, "Add a stop")),
      sight("a Stop", "plan", (page) => press(page, /^More for Walk/, "Edit")),
      sight("the menu of a Stop", "plan", (page) => press(page, /^More for Walk/)),
      sight("deleting a Stop", "plan", (page) => press(page, /^More for Walk/, "Delete this stop")),
      sight("an Idea for a Day", "plan", (page) => press(page, /^Add to a day.*Walk/)),
      sight("a Day in use", "plan", async (page) => {
        await press(page, "More for Day 1", /^Remove Day 1/);
        await expect(page.getByRole("alert")).toContainText("whoever added them");
      }),
      sight("moving the Trip", "plan", (page) => press(page, "Move the trip")),
      sight("sharing", "plan", (page) => press(page, "Share", "Add someone")),
      sight("who is going", "plan", (page) => press(page, "Who’s going"), "editor"),
      sight("renaming", "plan", (page) => press(page, "More for this trip", "Rename this trip")),
      sight("the Look", "plan", (page) => press(page, "Change the look")),
      sight("the PDF", "plan", async (page) => {
        await press(page, "Itinerary PDF");
        await page.getByRole("radio", { name: "Some days" }).check();
      }),
      sight("deleting", "plan", (page) => press(page, "More for this trip", "Delete this trip")),
    ],
  },
  {
    when: "Bookings and the map",
    at: "2026-06-15T09:00:00Z",
    seen: [
      sight("Bookings", "bookings"),
      sight("Bookings for a Viewer", "bookings", undefined, "viewer"),
      bare("no Bookings", "bookings"),
      sight("a new Booking", "bookings", (page) => press(page, "Add a booking")),
      sight("a Booking", "bookings", (page) => press(page, /^More for UA/, "Edit")),
      sight("deleting a Booking", "bookings", (page) => press(page, /^More for UA/, "Delete this booking")),
      sight("the map", "map", (page) => page.getByRole("listitem").getByRole("button", { name: "Camden" }).click()),
      bare("no map", "map"),
      bare("a Trip's Postcards before it", "postcards"),
      bare("an empty Journal", "journal"),
    ],
  },
  {
    when: "during a Trip",
    at: "2026-09-13T16:00:00Z",
    seen: [
      outside("all Trips with one happening", "/"),
      sight("today", "today"),
      sight("today for a Viewer", "today", undefined, "viewer"),
      sight("a note from today", "today", (page) => press(page, "Add a note")),
    ],
  },
  {
    when: "after a Trip",
    at: "2026-10-01T12:00:00Z",
    seen: [
      sight("the Keepsake", "keepsake", (page) => page.getByText("Four bookings").click()),
      sight("the Keepsake for a Viewer", "keepsake", undefined, "viewer"),
      sight("the Journal", "journal"),
      sight("the Journal for a Viewer", "journal", undefined, "viewer"),
      sight("a photo", "journal", (page) => press(page, /lighthouse.*Open large/)),
      sight("editing a photo", "journal", (page) => press(page, "More for A white lighthouse on a rock", "Edit")),
      sight("moving a note", "journal", (page) => press(page, /^More for the note by Removed/, "Move to another day")),
      sight("removing a note", "journal", (page) => press(page, /^More for the note by Removed/, "Remove this note")),
      sight("adding photos", "journal", async (page) => {
        const names = ["camera.jpg", "first-day.jpg", "phone.webp", "iphone.heic"];
        const files = names.map((name) => ({ name, mimeType: "image/jpeg", buffer: photo(name) }));
        await page.getByLabel("Photos", { exact: true }).setInputFiles(files);
        await expect(page.getByRole("button", { name: "Add to the journal" })).toBeEnabled();
      }),
      sight("choosing photos for the letters", "journal", async (page) => {
        await press(page, "Choose the photos");
        await expect(dialog(page).getByRole("checkbox")).toHaveCount(4);
      }),
    ],
  },
  {
    when: "Postcards",
    at: "2026-10-01T12:00:00Z",
    seen: [
      outside("all Postcards", "/postcards"),
      sight("a Trip's Postcards", "postcards"),
      sight("a Postcard", "postcards", (page) => press(page, "Postcard from Camden, from Nora")),
      sight("the back of a Postcard", "postcards", (page) =>
        press(page, "Postcard from Camden, from Nora", "Turn it over"),
      ),
      sight("writing a Postcard", "postcards", async (page) => {
        await press(page, "Postcard from Camden, from Nora", "Edit");
        await expect(dialog(page).getByRole("checkbox")).toHaveCount(4);
      }),
      sight("removing a Postcard", "postcards", (page) => press(page, "Postcard from Camden, from Nora", "Remove")),
    ],
  },
];
