import { expect, lose, test } from "./harness/index.ts";

test("changes can be lost right after each other", async ({ signIn, open }) => {
  const page = await open(await signIn("ana"));
  const post = () =>
    page.evaluate(() =>
      fetch("/api/trips", { method: "POST", body: "{}" }).then(
        () => "answered",
        () => "lost",
      ),
    );
  for (let i = 0; i < 10; i++) {
    await lose(page, "POST");
    expect(await post(), `change ${i}`).toBe("lost");
  }
  expect(await post()).toBe("answered");
});
