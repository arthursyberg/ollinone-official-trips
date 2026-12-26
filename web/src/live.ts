/** How long src/routes/events.rs may be silent, in milliseconds: two of its beats and some more. */
const SILENCE = 45_000;
/** After a stream that worked, and after the first that didn't. Each after that waits twice as long. */
const AT_ONCE = 200;
const LATER = 2_000;
const LATEST = 10_000;

/**
 * Calls `changed` at first, after every change, and after every break in the
 * connection, for as long as the page is in sight. Gives what stops it.
 *
 * The server ends a stream now and then, to check the session or because it
 * stops, so a stream that ends is nothing special. One that doesn't start is,
 * and then `changed` is called too, to find out why.
 */
export function follow(events: string, changed: () => void): () => void {
  let source: EventSource | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wait = LATER;

  function disconnect() {
    clearTimeout(timer);
    source?.close();
  }

  function connect() {
    disconnect();
    let heard = false;
    const again = () => {
      disconnect();
      if (heard) wait = LATER;
      else changed();
      timer = setTimeout(connect, heard ? AT_ONCE : wait);
      if (!heard) wait = Math.min(wait * 2, LATEST);
    };
    const listen = () => {
      clearTimeout(timer);
      timer = setTimeout(again, SILENCE);
    };
    source = new EventSource(events);
    source.onmessage = ({ data }) => {
      heard = true;
      listen();
      if (data === "changed") changed();
    };
    source.onerror = again;
    listen();
  }

  const listening = new AbortController();
  const { signal } = listening;
  document.addEventListener("visibilitychange", () => (document.hidden ? disconnect() : connect()), { signal });
  addEventListener("online", connect, { signal });
  connect();
  return () => {
    listening.abort();
    disconnect();
  };
}
