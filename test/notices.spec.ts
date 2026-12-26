import { randomBytes } from "node:crypto";
import { expect, test } from "./harness/index.ts";

test("User Deletion erases the User, and the same notice again succeeds", async ({ signIn, hub }) => {
  const ana = await signIn("ana");
  const ben = await signIn("ben");
  expect(await hub.sendNotice({ subject: ana.id })).toBe(204);
  expect((await ana.api.get("/api/me")).status()).toBe(401);
  expect((await ben.api.get("/api/me")).status()).toBe(200);

  expect(await hub.sendNotice({ subject: ana.id })).toBe(204);
});

test("a kind of notice Trips doesn't know is confirmed, and changes nothing", async ({ signIn, hub }) => {
  const ana = await signIn("ana");
  expect(await hub.sendNotice({ type: "user.renamed", subject: ana.id })).toBe(204);
  expect((await ana.api.get("/api/me")).status()).toBe(200);
});

const forgeries = {
  "without a signature": { signature: null },
  "with a signature that isn't one": { signature: "not a signature" },
  "signed with another key": { signature: randomBytes(64).toString("base64") },
  "changed after it was signed": { tamper: (body: string) => body.replace(/"id":"/, '"id":"x') },
};
for (const [how, forgery] of Object.entries(forgeries)) {
  test(`a notice ${how} is refused`, async ({ signIn, hub }) => {
    const ana = await signIn("ana");
    expect(await hub.sendNotice({ subject: ana.id }, forgery)).toBe(401);
    expect((await ana.api.get("/api/me")).status()).toBe(200);
  });
}

test("a notice for another App is refused", async ({ signIn, hub }) => {
  const ana = await signIn("ana");
  expect(await hub.sendNotice({ subject: ana.id, app: "fyi.ollinone.calendar" })).toBe(403);
  expect((await ana.api.get("/api/me")).status()).toBe(200);
});

test("a User Deletion that names nobody isn't confirmed", async ({ hub }) => {
  expect(await hub.sendNotice({ subject: undefined })).toBe(400);
});
