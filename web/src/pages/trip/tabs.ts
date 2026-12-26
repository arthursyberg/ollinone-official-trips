import type { Component } from "svelte";
import type { OpenTrip, Trip } from "../../trip.svelte.ts";
import Bookings from "./Bookings.svelte";
import Journal from "./Journal.svelte";
import Map from "./Map.svelte";
import Plan from "./Plan.svelte";

/** What every tab gets: the Trip as it is now, and what changes it. */
export interface TabProps {
  trip: Trip;
  open: OpenTrip;
}

interface Tab {
  /** What follows the Trip's address, or nothing for the tab it opens on. */
  path: string;
  label: string;
  Screen: Component<TabProps>;
}

/** The tabs of a Trip, in order. Each is a file of its own beside this one. With one, no tabs show. */
export const tabs: Tab[] = [
  { path: "", label: "Plan", Screen: Plan },
  { path: "bookings", label: "Bookings", Screen: Bookings },
  { path: "map", label: "Map", Screen: Map },
  { path: "journal", label: "Journal", Screen: Journal },
];
