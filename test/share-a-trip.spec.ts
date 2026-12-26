import type { Locator, Page } from "@playwright/test";
import { expect, lose, test, type Person } from "./harness/index.ts";
import { fitsEveryScreen, screens, tabTo } from "./harness/screens.ts";

/** Makes a Trip and gives the address of its page. */
async function make(person: Person, trip: Record<string, unknown> = {}): Promise<string> {
  const response = await person.api.post("/api/trips", { data: { name: "Maine", ...trip } });
  return `/trips/${(await response.json()).id}`;
}
async function share(owner: Person, trip: string, user: Person, role: string) {
  const response = await owner.api.put(`/api${trip}/people/${user.id}`, { data: { role } });
  expect(response.status()).toBe(204);
}

const button = (within: Page | Locator, name: string) => within.getByRole("button", { name, exact: true });
/** The people in the open dialog, in order. */
const rows = (page: Page) => page.getByRole("dialog").getByRole("listitem");
const row = (page: Page, name: string) => rows(page).filter({ has: page.getByText(name, { exact: true }) });

test("the Owner shares a Trip, changes a role and takes it away, with touch alone", async ({ signIn, open, clock }) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  await signIn("June");
  const phone = { hasTouch: true, isMobile: true, viewport: screens["small phone"] };
  const address = await make(nora);
  const page = await open(nora, address, phone);
  await button(page, "Share").tap();
  const dialog = page.getByRole("dialog", { name: "Share Maine" });
  await expect(rows(page)).toHaveText([/Nora\s*Owner/]);
  await expect(dialog).toContainText("Someone missing? Ask them to open Trips once, then they’ll be on the list.");

  await button(dialog, "Add someone").tap();
  await dialog.getByLabel("Who").selectOption("Theo");
  await dialog.getByRole("radio", { name: "Editor" }).check();
  await button(dialog, "Add").tap();
  await expect(rows(page)).toHaveText([/Nora/, /Theo\s*Editor/]);
  await clock.pass(1); // They are in the order they were added.
  await button(dialog, "Add someone").tap();
  await expect(dialog.getByLabel("Who").getByRole("option")).toHaveText(["Choose someone", "June"]);
  await dialog.getByLabel("Who").selectOption("June");
  await button(dialog, "Add").tap();
  // Looking is the least one can give.
  await expect(rows(page)).toHaveText([/Nora/, /Theo\s*Editor/, /June\s*Viewer/]);
  // There is nobody left.
  await expect(button(dialog, "Add someone")).toBeHidden();

  await row(page, "Theo").getByLabel("Going on this trip").tap();
  await expect(row(page, "Theo").getByLabel("Going on this trip")).toBeChecked();
  await expect(row(page, "Nora").getByLabel("Going on this trip")).not.toBeChecked();

  await button(dialog, "Role of Theo: Editor").tap();
  await button(dialog, "Make Theo a viewer").tap();
  await expect(row(page, "Theo")).toContainText("Viewer");
  await button(dialog, "Role of June: Viewer").tap();
  await button(dialog, "Remove June").tap();
  await expect(rows(page)).toHaveText([/Nora/, /Theo\s*Viewer/]);

  // It is all still so after closing.
  await button(dialog, "Close").tap();
  await button(page, "Share").tap();
  await expect(rows(page)).toHaveText([/Nora/, /Theo\s*Viewer/]);
  await expect(row(page, "Theo").getByLabel("Going on this trip")).toBeChecked();
  expect((await (await theo.api.get(`/api${address}`)).json()).role).toBe("viewer");
});

test("a Trip can be shared with the keyboard alone", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  await signIn("Theo");
  const page = await open(nora, await make(nora));
  const dialog = page.getByRole("dialog");
  const press = async (name: string) => {
    await tabTo(page, button(page, name));
    await page.keyboard.press("Enter");
  };
  await press("Share");
  await press("Add someone");
  await expect(dialog.getByLabel("Who")).toBeFocused();
  await page.keyboard.type("Theo");
  await press("Add");
  await expect(row(page, "Theo")).toContainText("Viewer");
  // Whoever has no mouse goes on with the person they added.
  await expect(button(page, "Role of Theo: Viewer")).toBeFocused();
  await press("Role of Theo: Viewer");
  await press("Make Theo an editor");
  await expect(button(page, "Role of Theo: Editor")).toBeFocused();
  await tabTo(page, row(page, "Theo").getByLabel("Going on this trip"));
  await page.keyboard.press("Space");
  await press("Role of Theo: Editor");
  await press("Remove Theo");
  await expect(rows(page)).toHaveCount(1);
  await expect(button(page, "Add someone")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(button(page, "Share")).toBeFocused();
});

test("sharing with everyone says what it means, and who keeps access when it stops", async ({
  signIn,
  open,
  clock,
}) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  await signIn("June");
  const address = await make(nora);
  await share(nora, address, theo, "editor");
  const page = await open(nora, address);
  await button(page, "Share").click();
  const everyone = page.getByRole("dialog").getByRole("region", { name: /everyone/ });
  await expect(everyone).toContainText("Everyone on this Hub can look, including people who join later.");
  await button(everyone, "Share with everyone").click();
  await expect(everyone.getByRole("heading")).toHaveText("Shared with everyone");
  await expect(everyone).toContainText("including people who join later");
  await expect(rows(page)).toHaveText([/Nora/, /Theo\s*Editor/, /June\s*Viewer/]);
  await expect(everyone).toContainText("If you stop, only you and Theo keep access.");
  // Someone everyone includes can still get a role of their own, but not be left out.
  await clock.pass(1);
  await button(page, "Role of June: Viewer").click();
  await expect(button(page, "Remove June")).toBeHidden();
  await button(page, "Make June an editor").click();
  await expect(everyone).toContainText("If you stop, only you, Theo and June keep access.");

  const kim = await signIn("Kim");
  expect((await kim.api.get(`/api${address}`)).status()).toBe(200);
  await button(everyone, "Stop sharing with everyone").click();
  await expect(everyone.getByRole("heading")).toHaveText("Share with everyone");
  await expect(rows(page)).toHaveText([/Nora/, /Theo/, /June\s*Editor/]);
  expect((await kim.api.get(`/api${address}`)).status()).toBe(404);
});

test("an Editor changes the plan and says who is going, but doesn't share", async ({ signIn, open, clock }) => {
  const [nora, theo, june] = [await signIn("Nora"), await signIn("Theo"), await signIn("June")];
  const address = await make(nora);
  await share(nora, address, theo, "editor");
  await clock.pass(1);
  await share(nora, address, june, "viewer");
  const page = await open(theo, address);
  await expect(button(page, "Share")).toBeHidden();
  await expect(button(page, "Change the look")).toBeVisible();
  await button(page, "Add a day").click();
  await expect(page.getByRole("heading", { name: "Day 2" })).toBeVisible();

  await button(page, "Who’s going").click();
  const dialog = page.getByRole("dialog", { name: "Who’s going" });
  await expect(rows(page)).toHaveText([/Nora\s*Owner/, /Theo\s*Editor/, /June\s*Viewer/]);
  await expect(button(dialog, "Add someone")).toBeHidden();
  await expect(dialog.getByRole("button", { name: /^Role/ })).toHaveCount(0);
  await expect(dialog.getByRole("region")).toHaveCount(0);
  await row(page, "June").getByLabel("Going on this trip").check();
  await row(page, "Theo").getByLabel("Going on this trip").check();
  await button(dialog, "Close").click();
  await button(page, "Who’s going").click();
  await expect(row(page, "June").getByLabel("Going on this trip")).toBeChecked();
  await expect(row(page, "Theo").getByLabel("Going on this trip")).toBeChecked();
});

test("a Viewer sees the plan without anything that changes it", async ({ signIn, open }) => {
  const [nora, june] = [await signIn("Nora"), await signIn("June")];
  const address = await make(nora, { days: 2, startsOn: "2026-09-12" });
  await share(nora, address, june, "viewer");
  const page = await open(june);
  await page.getByRole("link", { name: "Maine" }).click();
  await expect(page.getByRole("heading", { name: "Day 2" })).toBeVisible();
  await expect(page.getByText("Sunday 13 September")).toBeVisible();
  await expect(page.getByRole("main").getByRole("button")).toHaveText(["Itinerary PDF"]);
  await fitsEveryScreen(page);
});

test("someone whose role changed meanwhile is told, and sees what they still can", async ({ signIn, open }) => {
  const [nora, theo] = [await signIn("Nora"), await signIn("Theo")];
  const address = await make(nora);
  await share(nora, address, theo, "editor");
  const page = await open(theo, address);
  /** Holds back what the page asks about the Trip, so that a press comes before the news. Gives what lets it through. */
  const deafen = async () => {
    let hear!: () => void;
    const heard = new Promise<void>((resolve) => (hear = resolve));
    const url = `**/api${address}`;
    await page.unroute(url);
    await page.route(url, async (route) => {
      await heard;
      await route.continue();
    });
    return hear;
  };
  await expect(button(page, "Add a day")).toBeVisible();
  let hear = await deafen();
  await share(nora, address, theo, "viewer");
  await button(page, "Add a day").click();
  hear();
  await expect(page.getByRole("alert")).toHaveText("That wasn’t saved, because you can only look at this trip now.");
  await expect(button(page, "Add a day")).toBeHidden();

  await share(nora, address, theo, "editor");
  await page.reload();
  await button(page, "Change the look").click();
  hear = await deafen();
  await share(nora, address, theo, "viewer");
  await button(page, "Surprise me").click();
  await button(page, "Use this look").click();
  hear();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByRole("alert")).toContainText("you can only look");

  await share(nora, address, theo, "editor");
  await page.reload();
  await button(page, "Who’s going").click();
  await expect(rows(page)).toHaveCount(2);
  hear = await deafen();
  await nora.api.delete(`/api${address}/people/${theo.id}`);
  await row(page, "Nora").getByLabel("Going on this trip").click();
  hear();
  await expect(page.getByRole("heading", { name: "This trip is gone" })).toBeVisible();
});

test("a change to who sees a Trip that wasn't saved says so, and can be tried again", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  await signIn("Theo");
  const page = await open(nora, await make(nora));
  const alert = page.getByRole("dialog").getByRole("alert");
  await expect(button(page, "Share")).toBeVisible();
  await lose(page, "GET", "**/people");
  await button(page, "Share").click();
  await expect(alert).toBeVisible();
  await button(alert, "Try again").click();
  const going = row(page, "Nora").getByLabel("Going on this trip");
  await expect(going).toBeVisible();

  await lose(page, "PUT");
  await going.click();
  await expect(alert).toContainText("wasn’t saved");
  await expect(alert).toBeInViewport();
  await expect(going).not.toBeChecked();
  await button(alert, "Try again").click();
  await expect(going).toBeChecked();

  await button(page, "Add someone").click();
  await page.getByLabel("Who").selectOption("Theo");
  await lose(page, "PUT");
  await button(page, "Add").click();
  await expect(alert).toBeVisible();
  await expect(page.getByLabel("Who").locator("option:checked")).toHaveText("Theo");
  await button(alert, "Try again").click();
  await expect(row(page, "Theo")).toBeVisible();
});

test("ticks made quickly after each other are all kept", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const address = await make(nora);
  const names = ["Ben", "Cleo", "Dan"];
  for (const name of names) await share(nora, address, await signIn(name), "viewer");
  const page = await open(nora, address);
  await button(page, "Share").click();
  await expect(rows(page)).toHaveCount(4);
  await page.route("**/travelers/**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 200));
    await route.continue();
  });
  for (const name of names) await row(page, name).getByLabel("Going on this trip").click();
  await expect
    .poll(async () => {
      const { people } = await (await nora.api.get(`/api${address}/people`)).json();
      return people.map(({ traveling }: { traveling: boolean }) => traveling);
    })
    .toEqual([false, true, true, true]);
  for (const name of names) await expect(row(page, name).getByLabel("Going on this trip")).toBeChecked();
});

test("sharing fits every screen", async ({ signIn, open }) => {
  const nora = await signIn("Nora");
  const longest = "Three weeks through Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch!!";
  const address = await make(nora, { name: longest });
  const long = await signIn("maximiliana-konstantinopolitanskaya-von-und-zu-hohenlohe");
  await share(nora, address, long, "editor");
  await signIn("Theo");
  const page = await open(nora, address);
  await button(page, "Share").click();
  await button(page, "Add someone").click();
  await fitsEveryScreen(page);
  await button(page, `Role of ${long.username}: Editor`).click();
  await fitsEveryScreen(page);
  await page.keyboard.press("Escape");
  await button(page, "Share with everyone").click();
  await expect(rows(page)).toHaveCount(3);
  await fitsEveryScreen(page);
});
