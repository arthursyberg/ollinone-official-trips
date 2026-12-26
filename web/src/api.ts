import { typed } from "./typed.svelte.ts";

/** Why the server refused, by the codes in src/error.rs, or `offline` if it gave no answer. */
export class Refused extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

/** How long a question may go without an answer, in milliseconds. The connection may be dead without anyone knowing. */
const PATIENCE = 20_000;

const json = { "content-type": "application/json" };

/**
 * Asks Trips' server for something under `/api/`, or to change it. When the
 * session is over it leaves the page, unless something is typed on it: then it
 * is `signed_out`, which the dialog says. A file goes as it is, and anything
 * else as JSON.
 */
export async function api<Answer>(method: string, path: string, body?: unknown): Promise<Answer> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers: body === undefined || body instanceof Blob ? {} : json,
      body: body === undefined || body instanceof Blob ? body : JSON.stringify(body),
      signal: method === "GET" ? AbortSignal.timeout(PATIENCE) : undefined,
    });
  } catch {
    throw new Refused("offline");
  }
  if (response.ok) {
    typed.signedOut = false;
    return response.status === 204 ? (undefined as Answer) : await response.json();
  }
  const { error } = await response.json().catch(() => ({ error: "internal" }));
  if (error === "signed_out") {
    if (!typed.any) {
      typed.leave();
      return new Promise(() => {});
    }
    typed.signedOut = true;
  }
  throw new Refused(error);
}
