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

/** Where the browser is, for the Days of a Trip that have no Town. It can change on the way. */
const here = () => ({ "time-zone": Intl.DateTimeFormat().resolvedOptions().timeZone });

/**
 * Asks Trips' server for something under `/api/`, or to change it. When the
 * session is over it leaves the page, unless something is typed on it: then it
 * is `signed_out`, which the dialog says. A file goes as it is, and anything
 * else as JSON. A PDF comes as a `Blob`.
 */
export async function api<Answer>(method: string, path: string, body?: unknown, patience = PATIENCE): Promise<Answer> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers: { ...here(), ...(body === undefined || body instanceof Blob ? {} : json) },
      body: body === undefined || body instanceof Blob ? body : JSON.stringify(body),
      signal: method === "GET" ? AbortSignal.timeout(patience) : undefined,
    });
  } catch {
    throw new Refused("offline");
  }
  if (response.ok) {
    typed.signedOut = false;
    if (response.status === 204) return undefined as Answer;
    const pdf = response.headers.get("content-type") === "application/pdf";
    try {
      return (await (pdf ? response.blob() : response.json())) as Answer;
    } catch {
      throw new Refused("offline"); // in the middle of the answer
    }
  }
  return refused(await response.json().catch(() => undefined));
}

/** Gets something that isn't JSON. Otherwise like `api`. */
export async function download(path: string): Promise<ArrayBuffer> {
  let response: Response;
  try {
    response = await fetch(path, { signal: AbortSignal.timeout(PATIENCE) });
    if (response.ok) return await response.arrayBuffer();
  } catch {
    throw new Refused("offline");
  }
  return refused(await response.json().catch(() => undefined));
}

/** For an answer that isn't a success, with its JSON if it has any. It doesn't come back when the page is left. */
function refused(answer: { error?: string } | undefined): Promise<never> {
  const code = answer?.error ?? "internal";
  if (code === "signed_out") {
    if (!typed.any) {
      typed.leave();
      return new Promise(() => {});
    }
    typed.signedOut = true;
  }
  throw new Refused(code);
}

/** How long an upload may stand still, in milliseconds. Others may be before it. */
const UPLOAD_PATIENCE = 90_000;

/**
 * Sends a form with files to an address under `/api/`, and tells how much of it
 * is there, from 0 to 1. Otherwise like `api`, which can't do that.
 */
export async function upload(path: string, form: FormData, progress: (done: number) => void): Promise<void> {
  const request = new XMLHttpRequest();
  await new Promise<void>((resolve, reject) => {
    const fail = () => reject(new Refused("offline"));
    let patience: ReturnType<typeof setTimeout>;
    const wait = () => {
      clearTimeout(patience);
      patience = setTimeout(() => request.abort(), UPLOAD_PATIENCE);
    };
    request.upload.onprogress = ({ loaded, total }) => {
      wait();
      progress(loaded / total);
    };
    request.onload = () => resolve();
    request.onerror = request.onabort = fail;
    request.onloadend = () => clearTimeout(patience);
    request.open("POST", path);
    request.responseType = "json";
    request.send(form);
    wait();
  });
  if (request.status >= 300) return refused(request.response ?? undefined);
  typed.signedOut = false;
}
