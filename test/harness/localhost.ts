import dns from "node:dns";

// Trips and the stand-in Hub each have a name under `.localhost`, so that
// browsers treat them as two sites and as secure. Browsers know that these
// names are this machine, and this teaches it to Node.js.
const { lookup, promises } = dns;
const known = (host: string) => (host.endsWith(".localhost") ? "127.0.0.1" : host);
const lookupPromise = promises.lookup;

dns.lookup = ((host: string, ...rest: unknown[]) =>
  (lookup as (...args: unknown[]) => void)(known(host), ...rest)) as typeof lookup;
promises.lookup = ((host: string, ...rest: unknown[]) =>
  (lookupPromise as (...args: unknown[]) => unknown)(known(host), ...rest)) as typeof lookupPromise;
