import { expect, test, type Person } from "./harness/index.ts";
import { Maine } from "./harness/journal.ts";
import { towns } from "./harness/route.ts";

/** The Route as `Chicago ~ Portland - Bristol`, with `~` for a flight, and the Days in each Town. */
async function routeOf(person: Person, trip: Maine) {
  const { route } = await (await person.api.get(trip.at)).json();
  const name = (at: number): string => route.towns[at].town.name;
  const legs: { from: number; to: number; flight: boolean }[] = route.legs;
  const line = legs.map(({ from, to, flight }, i) => {
    const start = from === legs[i - 1]?.to ? "" : `${i ? ", " : ""}${name(from)}`;
    return `${start} ${flight ? "~" : "-"} ${name(to)}`;
  });
  return {
    line: line.join(""),
    days: Object.fromEntries(route.towns.map((town: { days: number[] }, at: number) => [name(at), town.days])),
  };
}

const book = async ({ api }: Person, trip: Maine, booking: object) => {
  expect((await api.post(`${trip.at}/bookings`, { data: booking })).status()).toBe(201);
};
/** From 12 September, as `Maine` starts. */
const flight = (from: number, leaves: string, to: number, lands: string) => {
  const [startsOn, startTime] = leaves.split(" ");
  const [endsOn, endTime] = lands.split(" ");
  return { kind: "flight", name: "Flight", startsOn, startTime, town: from, endsOn, endTime, endTown: to };
};

test("the Route joins the Towns in the order they are visited", async ({ signIn }) => {
  const nora = await signIn("Nora");
  const trip = await Maine.start(nora);
  const [one, two, three] = trip.days as [string, string, string];
  await trip.stop(one, "Lighthouse", { town: towns.portland });
  await trip.stop(one, "Lobster", { town: towns.portland });
  await trip.stop(one, "A nap");
  await trip.stop(two, "Fort", { town: towns.bristol });
  await trip.stop(two, "Back for dinner", { town: towns.portland });
  await trip.stop(three, "Harbor", { town: towns.camden });
  // An Idea isn't on the way yet.
  await trip.stop(null, "Whale watching", { town: towns.stonington });
  expect(await routeOf(nora, trip)).toEqual({
    line: "Portland - Bristol - Portland - Camden",
    days: { Portland: [1, 2], Bristol: [2], Camden: [3] },
  });
});

test("the Route leaves out what was skipped", async ({ signIn }) => {
  const nora = await signIn("Nora");
  const trip = await Maine.start(nora);
  await trip.stop(trip.days[0]!, "Lighthouse", { town: towns.portland });
  const fort = await trip.stop(trip.days[1]!, "Fort", { town: towns.bristol });
  await trip.stop(trip.days[1]!, "Lobster", { town: towns.portland });
  expect((await nora.api.patch(`${trip.at}/stops/${fort}`, { data: { skipped: true } })).status()).toBe(204);
  expect(await routeOf(nora, trip)).toEqual({ line: "", days: { Portland: [1, 2] } });
});

test("the Route comes back to where the nights are", async ({ signIn }) => {
  const nora = await signIn("Nora");
  const trip = await Maine.start(nora, { days: 3 });
  const stay = { kind: "stay", name: "Inn", startsOn: "2026-09-12", endsOn: "2026-09-14", town: towns.camden };
  await book(nora, trip, stay);
  await trip.stop(trip.days[1]!, "Granite", { town: towns.stonington });
  expect(await routeOf(nora, trip)).toEqual({
    line: "Camden - Stonington - Camden",
    days: { Camden: [1, 2, 3], Stonington: [2] },
  });
});

test("only a flight's own leg is flown, whatever stands between its two ends", async ({ signIn }) => {
  const nora = await signIn("Nora");
  const trip = await Maine.start(nora);
  await book(nora, trip, flight(towns.chicago, "2026-09-12 20:05", towns.portland, "2026-09-13 00:32"));
  // Without a time, it stays behind the departure.
  await trip.stop(trip.days[0]!, "Pizza at the airport", { town: towns.chicago });
  await trip.stop(trip.days[1]!, "Fort", { town: towns.bristol });
  await book(nora, trip, {
    kind: "train",
    name: "Train",
    startsOn: "2026-09-14",
    town: towns.bristol,
    endsOn: "2026-09-14",
    endTown: towns.camden,
  });
  expect(await routeOf(nora, trip)).toEqual({
    line: "Chicago ~ Portland - Bristol - Camden",
    days: { Chicago: [1], Portland: [2], Bristol: [2, 3], Camden: [3] },
  });
});

test("a flight that lands the day before it leaves is flown once, and forwards", async ({ signIn }) => {
  const nora = await signIn("Nora");
  const trip = await Maine.start(nora);
  await trip.stop(trip.days[0]!, "Sky Tower", { town: towns.auckland });
  // Over the date line.
  await book(nora, trip, flight(towns.auckland, "2026-09-14 08:00", towns.avarua, "2026-09-13 14:10"));
  await trip.stop(trip.days[3]!, "Lagoon", { town: towns.avarua });
  expect((await routeOf(nora, trip)).line).toBe("Auckland ~ Avarua");
});

test("two who fly in from different Towns each have a leg", async ({ signIn }) => {
  const nora = await signIn("Nora");
  const trip = await Maine.start(nora);
  await book(nora, trip, flight(towns.chicago, "2026-09-12 08:05", towns.portland, "2026-09-12 11:32"));
  await book(nora, trip, flight(towns.sanFrancisco, "2026-09-12 08:30", towns.portland, "2026-09-12 17:45"));
  await trip.stop(trip.days[1]!, "Fort", { town: towns.bristol });
  expect((await routeOf(nora, trip)).line).toBe("Chicago ~ Portland, San Francisco ~ Portland - Bristol");
});

test("a flight without a Town where it lands goes to the next one", async ({ signIn }) => {
  const nora = await signIn("Nora");
  const trip = await Maine.start(nora);
  const { endTown, ...open } = flight(towns.chicago, "2026-09-12 08:05", 0, "2026-09-12 11:32");
  await book(nora, trip, open);
  await trip.stop(trip.days[0]!, "Fort", { town: towns.bristol, time: "18:00" });
  await trip.stop(trip.days[1]!, "Harbor", { town: towns.camden });
  expect((await routeOf(nora, trip)).line).toBe("Chicago ~ Bristol - Camden");
});

test("a Trip with no Towns has no Route", async ({ signIn }) => {
  const nora = await signIn("Nora");
  const trip = await Maine.start(nora);
  await trip.stop(trip.days[0]!);
  expect(await routeOf(nora, trip)).toEqual({ line: "", days: {} });
});
