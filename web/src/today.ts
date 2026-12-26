import { clock } from "./dates.svelte.ts";

/** From this moment on, this Day is today. src/today.rs works them out, by the clocks where each Day is spent. */
export interface Turn {
  from: string;
  /** Its number, or `null` once the Trip is over. */
  day: number | null;
  /** The name of the Town it is spent in, if there is one. */
  town: string | null;
}

/** Whether a Trip is still to come, as one without dates always is, happening or over. */
export type Phase = "before" | "now" | "after";

/** Where a Trip is by now, with the number of the Day that is today. It changes by itself on an open page. */
export function at({ today }: { today: Turn[] }): { phase: Phase; day: number | null; town: string | null } {
  const turn = today.findLast(({ from }) => Date.parse(from) <= clock.minute);
  if (!turn) return { phase: "before", day: null, town: null };
  return { ...turn, phase: turn.day ? "now" : "after" };
}
