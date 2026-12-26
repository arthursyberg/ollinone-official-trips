import type { Person } from "./index.ts";

/** The changes of a Trip as a page hears of them, until the test closes it or Trips does. */
export interface Listening {
  status: number;
  /** All that came, word for word, but for the beats that only say the stream is still there. */
  heard(): string;
  /** How many changes it has told of, with the one it starts with. */
  changes(): number;
  ended: boolean;
  close(): void;
}

/** Opens a stream of events. No request of Playwright's own ends before the stream does. */
export async function listen({ api }: Pick<Person, "api">, url: string): Promise<Listening> {
  const { cookies } = await api.storageState();
  const stop = new AbortController();
  const response = await fetch(url, {
    headers: { cookie: cookies.map(({ name, value }) => `${name}=${value}`).join("; ") },
    redirect: "manual",
    signal: stop.signal,
  });
  let text = "";
  const listening: Listening = {
    status: response.status,
    heard: () => text.replaceAll("data: beat\n\n", ""),
    changes: () => text.match(/^data: changed$/gm)?.length ?? 0,
    ended: false,
    close: () => stop.abort(),
  };
  void (async () => {
    try {
      for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) text += chunk;
    } catch {
      // Cut off, by this test or by Trips.
    }
    listening.ended = true;
  })();
  return listening;
}
