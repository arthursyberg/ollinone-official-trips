import { expect, test } from "./harness/index.ts";

test("opening Trips from the Hub signs a User in without typing, and shows their username", async ({ open, hub }) => {
  const page = await open(null, hub.signInUrl(hub.addUser("ana")));
  await page.goto("/");

  await expect(page).toHaveURL("/");
  await expect(page.getByRole("banner")).toContainText("ana");
});

test("someone who isn't signed in to the Hub ends at the Hub", async ({ stranger, hub }) => {
  const page = await stranger.get("/");
  expect(page.url()).toContain(`${hub.origin}/oidc/authorize`);
});

test("signing in opens the page that was asked for", async ({ stranger, hub, trips }) => {
  await stranger.get(hub.signInUrl(hub.addUser("ana")));
  const page = await stranger.get("/trips/12?day=3&note=a%26b%20c");
  expect(page.url()).toBe(`${trips.url}/trips/12?day=3&note=a%26b%20c`);
});

for (const elsewhere of [
  "https://example.com/",
  "//example.com",
  "/\\example.com",
  "/.//example.com",
  "/auth/sign-in",
]) {
  test(`signing in never leads on to ${elsewhere}`, async ({ signIn, trips }) => {
    const ana = await signIn("ana");
    const response = await ana.api.get("/auth/sign-in", { params: { to: elsewhere } });
    expect(new URL(response.url()).origin).toBe(trips.url);
    expect(new URL(response.url()).pathname).not.toBe("/auth/sign-in");
  });
}

test("two tabs can sign in at once", async ({ stranger, hub, trips }) => {
  const start = async (to: string) => {
    const response = await stranger.get("/auth/sign-in", { params: { to }, maxRedirects: 0 });
    return response.headers().location!;
  };
  await stranger.get(hub.signInUrl(hub.addUser("ana")));
  const [one, other] = [await start("/one"), await start("/other")];
  expect((await stranger.get(one)).url()).toBe(`${trips.url}/one`);
  expect((await stranger.get(other)).url()).toBe(`${trips.url}/other`);
});

test("a sign-in that another browser started is refused", async ({ stranger, signIn, hub }) => {
  const ana = await signIn("ana");
  const started = await ana.api.get("/auth/sign-in", { maxRedirects: 0 });
  const back = await ana.api.get(started.headers().location!, { maxRedirects: 0 });

  const response = await stranger.get(back.headers().location!);
  expect(response.url()).toContain("/signed-out?problem=sign-in");
  expect((await stranger.get("/api/me")).status()).toBe(401);
  expect(hub.signInsKept(ana.id)).toBe(1);
});

test("a changed username shows after the next sign-in", async ({ signIn, hub }) => {
  const ana = await signIn("ana");
  hub.rename(ana.id, "anna");
  const again = await signIn(ana);
  expect(await (await again.api.get("/api/me")).json()).toEqual({ username: "anna" });
});

test("while the Hub is unreachable, signing in says so and works once it's back", async ({ open, hub }) => {
  hub.up = false;
  const page = await open(null, hub.signInUrl(hub.addUser("ana")));
  await page.goto("/");
  await expect(page.getByRole("heading")).toHaveText("Your Hub isn’t answering");

  hub.up = true;
  await page.getByRole("link", { name: "Try again" }).click();
  await expect(page.getByRole("banner")).toContainText("ana");
});
