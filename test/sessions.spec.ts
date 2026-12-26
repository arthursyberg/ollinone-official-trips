import { ACCESS_TOKEN_LASTS, expect, test } from "./harness/index.ts";

const RUNS_OUT = ACCESS_TOKEN_LASTS / 60_000;

test("a session is renewed at the Hub once its 15 minutes are over, and not before", async ({ signIn, hub, clock }) => {
  const ana = await signIn("ana");
  await clock.pass(RUNS_OUT - 1);
  expect((await ana.api.get("/api/me")).status()).toBe(200);
  expect(hub.renewalsAsked).toBe(0);

  await clock.pass(1);
  expect((await ana.api.get("/api/me")).status()).toBe(200);
  expect(hub.renewalsAsked).toBe(1);

  // The Hub's new token is the one that counts from now on.
  await clock.pass(RUNS_OUT);
  expect((await ana.api.get("/api/me")).status()).toBe(200);
  expect(hub.renewalsAsked).toBe(2);
});

test("requests at the same time cause one renewal", async ({ signIn, hub, clock }) => {
  const ana = await signIn("ana");
  await clock.pass(RUNS_OUT);
  hub.renewalTakes = 200;

  const answers = await Promise.all(Array.from({ length: 8 }, () => ana.api.get("/api/me")));
  expect(answers.map((answer) => answer.status())).toEqual(Array(8).fill(200));
  expect(hub.renewalsAsked).toBe(1);
});

test("a browser that hangs up during a renewal stays signed in", async ({ signIn, hub, clock }) => {
  const ana = await signIn("ana");
  await clock.pass(RUNS_OUT);
  hub.renewalTakes = 300;
  await expect(ana.api.get("/api/me", { timeout: 100 })).rejects.toThrow();

  expect((await ana.api.get("/api/me")).status()).toBe(200);
  expect(hub.renewalsAsked).toBe(1);
});

for (const gone of ["restrict", "delete"] as const) {
  test(`a User the Hub ${gone}s is out at the next renewal`, async ({ signIn, hub, clock, trips }) => {
    const ana = await signIn("ana");
    const ben = await signIn("ben");
    hub[gone](ana.id);
    await clock.pass(RUNS_OUT);

    const refused = await ana.api.get("/api/me");
    expect(refused.status()).toBe(401);
    expect(await refused.json()).toEqual({ error: "signed_out" });
    // Opening Trips leads to the Hub, which has the last word.
    expect(new URL((await ana.api.get("/")).url()).origin).toBe(hub.origin);

    expect((await ben.api.get("/api/me")).status()).toBe(200);
    expect((await ben.api.get("/")).url()).toBe(`${trips.url}/`);
  });
}

for (const failure of ["error", "silent"] as const) {
  test(`a Hub that answers a renewal with ${failure === "error" ? "an error" : "nothing"} signs nobody out`, async ({
    signIn,
    hub,
    clock,
  }) => {
    const ana = await signIn("ana");
    await clock.pass(RUNS_OUT);
    hub.renewals = failure;
    for (let i = 0; i < 2; i++) {
      const answer = await ana.api.get("/api/me");
      expect(answer.status()).toBe(503);
      expect(await answer.json()).toEqual({ error: "hub_unavailable" });
    }

    hub.renewals = "answered";
    expect((await ana.api.get("/api/me")).status()).toBe(200);
  });
}

test("a renewal whose answer got lost only means signing in again", async ({ signIn, hub, clock, trips }) => {
  const ana = await signIn("ana");
  await clock.pass(RUNS_OUT);
  hub.renewals = "lost";
  expect((await ana.api.get("/api/me")).status()).toBe(503);

  // The old token is used up, so the Hub refuses it, and signs the User in again without asking anything.
  hub.renewals = "answered";
  expect((await ana.api.get("/")).url()).toBe(`${trips.url}/`);
  expect((await ana.api.get("/api/me")).status()).toBe(200);
});

test("a page says when the Hub isn't answering, and goes on by itself", async ({ signIn, open, hub, clock }) => {
  const ana = await signIn("ana");
  await clock.pass(RUNS_OUT);
  hub.renewals = "silent";
  const page = await open(ana);
  await expect(page.getByRole("heading")).toHaveText("Your Hub isn’t answering");

  hub.renewals = "answered";
  await expect(page.getByRole("banner")).toContainText("ana", { timeout: 10_000 });
});

test("sessions outlive a restart of Trips", async ({ signIn, trips, clock }) => {
  const ana = await signIn("ana");
  expect(await trips.stop()).toBe(0);
  await trips.start();
  await clock.pass(1);
  expect((await ana.api.get("/api/me")).status()).toBe(200);
});
