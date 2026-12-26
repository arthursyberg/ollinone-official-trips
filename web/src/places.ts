import type { ComponentProps } from "svelte";
import type Icon from "./parts/Icon.svelte";

export interface Link {
  href: string;
  label: string;
  icon?: ComponentProps<typeof Icon>["name"];
  /** Whether it is the open one, if its address alone doesn't say. */
  current?: boolean;
}

/** Where the bar on top of every page leads. With one place it shows none, as the name Trips leads there. */
export const places: Link[] = [
  { href: "/", label: "Trips" },
  { href: "/postcards", label: "Postcards" },
];
