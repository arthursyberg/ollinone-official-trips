/**
 * Makes `ask` safe to call at any time: it runs once at a time, and whoever
 * calls it gets an answer to a question asked after their call. Many calls at
 * once cost two.
 */
export function latest(ask: () => Promise<void>): () => Promise<void> {
  let now: Promise<void> | undefined;
  let next: Promise<void> | undefined;
  function run(): Promise<void> {
    if (!now) return (now = ask().finally(() => (now = undefined)));
    // What is under way may have been answered before the caller's change.
    const after = () => {
      next = undefined;
      return run();
    };
    return (next ??= now.then(after, after));
  }
  return run;
}
