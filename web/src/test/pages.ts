import type { Page } from "../router.svelte.ts";

/**
 * Pages for the tests, which show the parts by themselves. Only
 * `vite build --mode test` puts them in, so the released image has none.
 */
export const pages: Record<string, Page> =
  import.meta.env.MODE === "test"
    ? {
        "/parts": (await import("./Parts.svelte")).default,
        "/parts/looks": (await import("./Looks.svelte")).default,
        "/parts/map": (await import("./StillMap.svelte")).default,
      }
    : {};
