import type { Component, ComponentProps } from "svelte";
import type Icon from "../../parts/Icon.svelte";
import type { Phase } from "../../today.ts";
import type { OpenTrip, Trip } from "../../trip.svelte.ts";
import Bookings from "./Bookings.svelte";
import Journal from "./Journal.svelte";
import Map from "./Map.svelte";
import Plan from "./Plan.svelte";
import Today from "./Today.svelte";

/** What every tab gets: the Trip as it is now, and what changes it. */
export interface TabProps {
  trip: Trip;
  open: OpenTrip;
}

interface Tab {
  /** What follows the Trip's address. */
  path: string;
  label: string;
  /** Shown on a phone while the Trip is happening. */
  icon: ComponentProps<typeof Icon>["name"];
  Screen: Component<TabProps>;
}

/** The tabs of a Trip, in order. Each is a file of its own beside this one. Today is there only while the Trip is happening. */
export const tabs: Tab[] = [
  { path: "today", label: "Today", icon: "today", Screen: Today },
  { path: "plan", label: "Plan", icon: "plan", Screen: Plan },
  { path: "bookings", label: "Bookings", icon: "ticket", Screen: Bookings },
  { path: "map", label: "Map", icon: "map", Screen: Map },
  { path: "journal", label: "Journal", icon: "pencil", Screen: Journal },
];

/** The tab that a Trip opens on: its address without one. */
export const opensOn: Record<Phase, string> = { before: "plan", now: "today", after: "plan" };
