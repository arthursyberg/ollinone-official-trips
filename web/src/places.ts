export interface Link {
  href: string;
  label: string;
}

/** Where the bar on top of every page leads. With one place it shows none, as the name Trips leads there. */
export const places: Link[] = [{ href: "/", label: "Trips" }];
