import { readFileSync } from "node:fs";
import { parse } from "yaml";

/** Trips' App Package manifest, which says where the Hub finds things. */
export const manifest = parse(readFileSync(new URL("../../apps/trips/ollinone.yaml", import.meta.url), "utf8")) as {
  id: string;
  images: { mounts: { storage: string; path: string }[] }[];
  web: { port: number; healthCheck: string };
  oidc: { redirectPaths: string[] };
  notices: { endpoint: string };
};
