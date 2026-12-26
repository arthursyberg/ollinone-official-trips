import { expect, test } from "./harness/index.ts";

test("signing out ends the session in this browser only", async ({ signIn, open, hub }) => {
  const laptop = await signIn("ana");
  const phone = await signIn(laptop);
  const page = await open(laptop);
  await page.getByRole("button", { name: "ana" }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();

  await expect(page.getByRole("heading")).toHaveText("You’re signed out of Trips");
  await expect(page.getByRole("main")).toContainText("You’re still signed in to your Hub");
  expect((await laptop.api.get("/api/me")).status()).toBe(401);
  expect((await phone.api.get("/api/me")).status()).toBe(200);
  // The Hub forgets that sign-in too, soon after.
  await expect.poll(() => hub.signInsKept(laptop.id)).toBe(1);
});

test("signing out everywhere ends every session of this User, and nobody else's", async ({ signIn, open, hub }) => {
  const laptop = await signIn("ana");
  const phone = await signIn(laptop);
  const ben = await signIn("ben");
  const page = await open(laptop);
  await page.getByRole("button", { name: "ana" }).click();
  await page.getByRole("button", { name: "Sign out in every browser" }).click();

  await expect(page.getByRole("heading")).toHaveText("You’re signed out of Trips");
  expect((await laptop.api.get("/api/me")).status()).toBe(401);
  expect((await phone.api.get("/api/me")).status()).toBe(401);
  expect((await ben.api.get("/api/me")).status()).toBe(200);
  expect(hub.signInsKept(laptop.id)).toBe(0);
});

test("someone who signed out stays out until they choose to sign in, and then returns to the same page", async ({
  signIn,
  open,
}) => {
  const ana = await signIn("ana");
  const page = await open(ana);
  await page.getByRole("button", { name: "ana" }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("heading")).toHaveText("You’re signed out of Trips");

  await page.goto("/trips/12");
  await expect(page.getByRole("heading")).toHaveText("You’re signed out of Trips");
  await page.getByRole("link", { name: "Sign in again" }).click();
  await expect(page).toHaveURL("/trips/12");
  await expect(page.getByRole("banner")).toContainText("ana");
});

test("signing out works while the Hub is unreachable", async ({ signIn, hub, clock }) => {
  const ana = await signIn("ana");
  hub.up = false;
  await clock.pass(20);
  const response = await ana.api.post("/auth/sign-out", { data: { everywhere: true } });
  expect(response.status()).toBe(200);

  hub.up = true;
  expect((await ana.api.get("/api/me")).status()).toBe(401);
});

test("signing out says whether that is everywhere, and anything else is refused", async ({ signIn }) => {
  const ana = await signIn("ana");
  const headers = { "content-type": "application/json" };
  for (const data of ["{", "{}", '{"everywhere":"yes"}']) {
    const response = await ana.api.post("/auth/sign-out", { data: Buffer.from(data), headers });
    expect([response.status(), await response.json()], data).toEqual([400, { error: "invalid" }]);
  }
  expect((await ana.api.get("/api/me")).status()).toBe(200);
});

test("signing out during a renewal leaves nothing behind at the Hub", async ({ signIn, hub, clock }) => {
  const ana = await signIn("ana");
  await clock.pass(15);
  hub.renewalTakes = 300;
  const waiting = ana.api.get("/api/me");
  await expect.poll(() => hub.renewalsAsked).toBe(1);
  await ana.api.post("/auth/sign-out", { data: { everywhere: false } });

  expect((await waiting).status()).toBe(401);
  await expect.poll(() => hub.signInsKept(ana.id)).toBe(0);
});
