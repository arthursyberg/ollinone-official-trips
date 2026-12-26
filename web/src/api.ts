/** Why the server refused, by the codes in src/error.rs, or `offline` if it gave no answer. */
export class Refused extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

/** Asks Trips' server for something under `/api/`, or to change it. */
export async function api<Answer>(method: string, path: string, body?: unknown): Promise<Answer> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Refused("offline");
  }
  if (response.ok) return response.status === 204 ? (undefined as Answer) : await response.json();
  const { error } = await response.json().catch(() => ({ error: "internal" }));
  if (error === "signed_out") {
    // Loading the page again leads to the Hub, or to the signed-out page.
    location.reload();
    return new Promise(() => {});
  }
  throw new Refused(error);
}
