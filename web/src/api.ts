import { typed } from "./typed.svelte.ts";

/** Why the server refused, by the codes in src/error.rs, or `offline` if it gave no answer. */
export class Refused extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

/** How long a request may go without an answer, in milliseconds. The connection may be dead without anyone knowing. */
const PATIENCE = 20_000;

interface Options {
  /** In milliseconds, for what takes long. */
  patience?: number;
  /** For something new, from once.svelte.ts: with the same one it is added once, however often it is sent. */
  key?: string;
}

const keyed = (key?: string): Record<string, string> => (key ? { "idempotency-key": key } : {});

const json = { "content-type": "application/json" };

/** Where the browser is, for the Days of a Trip that have no Town. It can change on the way. */
const here = () => ({ "time-zone": Intl.DateTimeFormat().resolvedOptions().timeZone });

/**
 * Asks Trips' server for something under `/api/`, or to change it. When the
 * session is over it leaves the page, unless something is typed on it: then it
 * is `signed_out`, which the dialog says. A PDF comes as a `Blob`. Without an
 * answer, nobody knows whether a change was made, so it has to be safe to ask
 * for it again: anything new needs a `key`.
 */
export async function api<Answer>(
  method: string,
  path: string,
  body?: unknown,
  { patience = PATIENCE, key }: Options = {},
): Promise<Answer> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers: { ...here(), ...keyed(key), ...(body === undefined ? {} : json) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(patience),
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
 * Sends a file, or a form with files, to an address under `/api/`, and tells how
 * much of it is there, from 0 to 1. It may take as long as it goes on. Otherwise
 * like `api`, which can't do that.
 */
export async function upload<Answer>(
  path: string,
  files: FormData | Blob,
  key: string,
  progress: (done: number) => void = () => {},
): Promise<Answer> {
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
    for (const [name, value] of Object.entries(keyed(key))) request.setRequestHeader(name, value);
    request.responseType = "json";
    request.send(files);
    wait();
  });
  if (request.status >= 300) return refused(request.response ?? undefined);
  typed.signedOut = false;
  return request.response as Answer;
}
