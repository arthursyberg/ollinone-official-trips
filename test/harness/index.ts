import { randomUUID } from "node:crypto";
import {
  test as base,
  type APIRequestContext,
  type BrowserContext,
  type BrowserContextOptions,
  type Page,
} from "@playwright/test";
import { upload } from "./journal.ts";
import { StandInHub } from "./stand-in-hub.ts";
import { Trips } from "./trips.ts";

export { expect } from "@playwright/test";
export { ACCESS_TOKEN_LASTS } from "./stand-in-hub.ts";

/** A User signed in to Trips. `api` sends requests as their browser would. */
export interface Person {
  id: string;
  username: string;
  api: APIRequestContext;
}

/** The time in Trips, at the Hub and in every open page. It stands still until a test moves it. */
export interface Clock {
  now: Date;
  set(to: string | Date): Promise<void>;
  /** Moves the clock on by so many minutes. */
  pass(minutes: number): Promise<void>;
}

interface Fixtures {
  /** The image to run, or none for the binary that `cargo build` made. */
  image: string | undefined;
  /** The Hub that Trips is installed on. */
  hub: StandInHub;
  /** The running Trips, on its own database. */
  trips: Trips;
  clock: Clock;
  /** Opens Trips from the Hub in a new browser, as a new User or one who is there already. */
  signIn: (who: string | Person) => Promise<Person>;
  /** Someone on the internet with no Hub account. */
  stranger: APIRequestContext;
  /** Opens a page in a real browser, as someone who is signed in or as a stranger. */
  open: (person: Person | null, path?: string, options?: BrowserContextOptions) => Promise<Page>;
  /** Every address outside Trips that a page asked for or tried to. The test fails if any is left here. */
  outside: string[];
  /**
   * Makes a Trip that has one of everything a Trip can hold, and gives its
   * address. The tests of erasing use it, so what is new in a Trip goes here.
   */
  fullTrip: (owner: Person, name?: string) => Promise<string>;
  /** File storage. `add` leaves a file in the folder of the Trip at this address that nothing knows of, as a crash can. */
  files: { add(trip: string): Promise<void>; count(): Promise<number> };
  /** For `clock`: the browsers `open` opened. */
  browsers: BrowserContext[];
}

export const test = base.extend<Fixtures>({
  hub: async ({}, use) => {
    const hub = await StandInHub.start();
    await use(hub);
    await hub.stop();
  },

  image: [process.env.TRIPS_IMAGE, { option: true }],

  trips: async ({ hub, image }, use, info) => {
    const trips = await Trips.start(hub, image);
    await use(trips);
    await trips.remove();
    if (info.status !== info.expectedStatus) await info.attach("Trips' log", { body: trips.log });
  },

  browsers: async ({}, use) => use([]),

  fullTrip: async ({}, use) => {
    await use(async (owner, name = "Maine") => {
      const ask = async (method: "get" | "post" | "put", path: string, data?: unknown) => {
        const response = await owner.api[method](path, { data, headers: { "idempotency-key": randomUUID() } });
        if (!response.ok()) throw new Error(`${method} ${path}: ${response.status()}`);
        return response.status() === 204 ? undefined : response.json();
      };
      const { id } = await ask("post", "/api/trips", { name, days: 3, startsOn: "2026-09-12" });
      const trip = `/api/trips/${id}`;
      const { days } = await ask("get", trip);
      await ask("post", `${trip}/stops`, {
        day: days[1].id,
        name: "Lighthouse",
        time: "09:30",
        address: "45 Main St, Stonington, ME 04681",
      });
      await ask("post", `${trip}/stops`, { day: null, name: "Whale watching", address: "", town: 4979975 });
      await ask("put", `${trip}/travelers/${owner.id}`, { traveling: true });
      const booking = await ask("post", `${trip}/bookings`, {
        kind: "stay",
        name: "Harbor inn",
        startsOn: "2026-09-12",
        startTime: "15:00",
        endsOn: "2026-09-14",
        endTime: "10:00",
        address: "18 Main St, Stonington, ME 04681",
        confirmation: "HB4419",
        travelers: [owner.id],
      });
      await ask("post", `${trip}/bookings/${booking.id}/files?name=Confirmation.pdf`, Buffer.from("%PDF-1.7 a room"));
      await ask("post", `${trip}/journal`, { day: days[0].id, text: "First lighthouse before lunch" });
      const sent = await owner.api.post(`${trip}/photos`, { multipart: upload({ day: days[1].id, town: 4979975 }) });
      if (!sent.ok()) throw new Error(`a photo: ${sent.status()}`);
      const photos = [(await sent.json()).id];
      await ask("put", `${trip}/letters`, { photos });
      await ask("post", `${trip}/postcards`, {
        ...{ town: 4979975, photos },
        ...{ message: "Eleven sails came round the point", to: "The kitchen fridge" },
      });
      return trip;
    });
  },

  files: async ({ trips }, use) => {
    const ask = async (path: string, method: string) => {
      const response = await fetch(`${trips.url}/test/files${path}`, { method });
      if (!response.ok) throw new Error(`file storage: ${response.status}`);
      return response.text();
    };
    await use({
      add: async (trip) => void (await ask(`/${trip.split("/").at(-1)}`, "POST")),
      count: async () => Number(await ask("", "GET")),
    });
  },

  clock: [
    async ({ hub, trips, browsers }, use) => {
      const clock: Clock = {
        now: new Date(),
        async set(to) {
          clock.now = new Date(to);
          hub.now = clock.now.getTime();
          const response = await fetch(`${trips.url}/test/clock`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ now: clock.now }),
          });
          if (!response.ok) throw new Error(`setting the clock: ${response.status}`);
          for (const browser of browsers) await browser.clock.setFixedTime(clock.now);
        },
        pass: (minutes) => clock.set(new Date(clock.now.getTime() + minutes * 60_000)),
      };
      await clock.set("2026-06-15T09:00:00Z");
      await use(clock);
    },
    { auto: true },
  ],

  stranger: async ({ playwright, trips }, use) => {
    const api = await playwright.request.newContext({ baseURL: trips.url, extraHTTPHeaders: { origin: trips.url } });
    await use(api);
    await api.dispose();
  },

  signIn: async ({ playwright, hub, trips }, use) => {
    const opened: APIRequestContext[] = [];
    await use(async (who) => {
      const { id, username } = typeof who === "string" ? { id: hub.addUser(who), username: who } : who;
      const api = await playwright.request.newContext({ baseURL: trips.url, extraHTTPHeaders: { origin: trips.url } });
      opened.push(api);
      await api.get(hub.signInUrl(id));
      const front = await api.get("/");
      if (front.url() !== `${trips.url}/`) throw new Error(`signing ${username} in ended at ${front.url()}`);
      return { id, username, api };
    });
    for (const api of opened) await api.dispose();
  },

  outside: async ({}, use) => {
    const outside: string[] = [];
    await use(outside);
    if (outside.length) throw new Error(`a page asked for addresses outside Trips:\n${outside.join("\n")}`);
  },

  open: async ({ browser, hub, trips, clock, outside, browsers }, use) => {
    await use(async (person, path = "/", options = {}) => {
      const context = await browser.newContext({
        baseURL: trips.url,
        storageState: await person?.api.storageState(),
        ...options,
      });
      browsers.push(context);
      await context.clock.setFixedTime(clock.now);
      await watch(context, trips.url, hub.origin, outside);
      const page = await context.newPage();
      await page.goto(path);
      return page;
    });
    for (const context of browsers) await context.close();
  },
});

/**
 * Loses the page's next request of this method to `address`, as a bad connection would.
 *
 * Use this and not `route` with `times: 1`. Playwright takes such a route away in the
 * background once it is used, and a route added meanwhile can go with it, so that the
 * request it was for gets through. Those here stay, and let everything else pass.
 */
export async function lose(page: Page, method: string, address: string | RegExp = "**/api/**") {
  let lost = false;
  await page.route(address, (route) => {
    if (lost || route.request().method() !== method) return route.fallback();
    lost = true;
    return route.abort();
  });
}

/** Lets the page's next request of this method to `address` arrive, and loses the answer to it. */
export async function loseAnswer(page: Page, method: string, address: string | RegExp = "**/api/**") {
  let lost = false;
  await page.route(address, async (route) => {
    if (lost || route.request().method() !== method) return route.fallback();
    lost = true;
    await route.fetch();
    await route.abort();
  });
}

/** Notes every request that leaves `app`, and every one its content security policy stopped. */
async function watch(context: BrowserContext, app: string, hub: string, outside: string[]) {
  context.on("request", (request) => {
    const { origin, protocol } = new URL(request.url());
    const signingIn = origin === hub && request.isNavigationRequest();
    if (origin !== app && !signingIn && protocol !== "data:" && protocol !== "blob:") outside.push(request.url());
  });
  await context.exposeBinding("__blocked", (_, what: string) => void outside.push(what));
  await context.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      const report = (window as unknown as { __blocked(what: string): void }).__blocked;
      report(`${event.blockedURI} (blocked by ${event.effectiveDirective})`);
    });
  });
}
