/** The color sets, by the names in looks.css, as someone choosing one reads them. */
export const colorSets = {
  coral: "Coral",
  lagoon: "Lagoon",
  plum: "Plum",
  moss: "Moss",
  rose: "Rose",
  clay: "Clay",
  mint: "Mint",
  lilac: "Lilac",
};

/** The backgrounds, by the names in parts/Background.svelte. */
export const backgrounds = {
  sun: "Sun and stripe",
  rays: "Rays",
  rings: "Rings",
  quarters: "Quarter circles",
  triangles: "Triangles",
  scallops: "Scallops",
  stripes: "Slanted stripes",
  arches: "Arches",
  steps: "Steps",
  halves: "Half circles",
};

/** What a Trip wears. Any color set goes with any background. */
export interface Look {
  colors: keyof typeof colorSets;
  background: keyof typeof backgrounds;
}

/** What everything outside a Trip wears. */
export const outsideTrips: Look = { colors: "coral", background: "sun" };
