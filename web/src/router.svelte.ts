import type { Component } from "svelte";

/** Where the browser is. Reading it in a component follows it. */
export const at = $state({ path: location.pathname, query: location.search });

/** Whether the page came by a link in Trips, and not with a new document that the browser tells of itself. */
export const came = { byLink: false };

function follow() {
  came.byLink ||= at.path !== location.pathname;
  at.path = location.pathname;
  at.query = location.search;
}
addEventListener("popstate", follow);

/** Opens another page of Trips. Ordinary links do this by themselves. */
export function go(address: string) {
  history.pushState(null, "", address);
  follow();
  scrollTo(0, 0);
}

// Links within Trips change the page without loading it again. Leaves alone
// what the browser does better: new tabs, downloads and the server's own addresses.
addEventListener("click", (event) => {
  const link = (event.target as Element).closest?.("a");
  if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey) return;
  if (link.target || link.hasAttribute("download") || link.origin !== location.origin) return;
  if (/^\/(auth|api)\//.test(link.pathname) || (link.hash && link.pathname === location.pathname)) return;
  event.preventDefault();
  go(link.href);
});

export type Params = Record<string, string>;
/** A page may take `params`, the parts of the path its pattern names. */
export type Page = Component<any>;

/** Finds the page for a path in a list such as `{ "/trips/:trip": Trip }`. */
export function find(pages: Record<string, Page>, path: string): { Page: Page; params: Params } | undefined {
  for (const [pattern, Page] of Object.entries(pages)) {
    const params: Params = {};
    const [wanted, parts] = [pattern.split("/"), path.split("/")];
    const fits = wanted.every((want, i) => {
      if (!want.startsWith(":")) return want === parts[i];
      if (!parts[i]) return false;
      params[want.slice(1)] = parts[i];
      return true;
    });
    if (fits && wanted.length === parts.length) return { Page, params };
  }
}
