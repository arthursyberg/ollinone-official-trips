/** A Town from the list that ships with Trips. */
export interface Town {
  id: number;
  /** In English. */
  name: string;
  /** What it is called there, or `null` if that is the same. */
  local: string | null;
  county: string | null;
  region: string | null;
  country: string;
  lat: number;
  lon: number;
  /** Its time zone, such as `America/New_York`. */
  zone: string;
}

/** Where a Town is, as in `Maine, United States`. */
export const whereIs = ({ name, region, country }: Town) =>
  [region, country].filter((area, i, all) => area && area !== name && all.indexOf(area) === i).join(", ");
