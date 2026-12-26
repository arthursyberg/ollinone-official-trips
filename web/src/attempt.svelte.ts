import { Refused } from "./api.ts";

/**
 * Something a page asks of the server that may not work. Show `failed` in a
 * parts/Problem.svelte next to where it was asked, with `retry={again}`.
 */
export class Attempt {
  /** Why it didn't work, by the codes of `Refused`, or empty. */
  failed = $state("");
  busy = $state(false);
  #what: () => Promise<unknown> = async () => {};

  /** Does `what`, with everything that follows from it. While it is busy it does nothing more, so a second press is harmless. */
  make = async (what: () => Promise<unknown>) => {
    if (this.busy) return;
    this.#what = what;
    this.busy = true;
    this.failed = "";
    try {
      await what();
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      this.failed = error.code;
    } finally {
      this.busy = false;
    }
  };

  again = () => this.make(this.#what);
}
