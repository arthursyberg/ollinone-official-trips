import { expect, lose, test } from "./harness/index.ts";
import { fitsEveryScreen } from "./harness/screens.ts";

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

test("a page is checked for accessibility once nothing on it moves or fades", async ({ signIn, open }) => {
  const page = await open(await signIn("ana"), "/parts");
  // Its fade begins now, and takes 2 seconds.
  await page.getByText("Loading…").evaluate((element) => {
    for (const fade of element.getAnimations()) Object.assign(fade, { currentTime: 600, playbackRate: 0.1 });
  });
  await fitsEveryScreen(page);
});
