import { untrack } from "svelte";

/**
 * What someone typed and hasn't saved. While there is any, nothing that
 * happens elsewhere may take it off the page: not a session that ends, and not
 * a Trip or a role that is taken away. A parts/Dialog.svelte holds it with
 * `typed={...}`.
 */
class Typed {
  #held = $state(0);
  /** The session is over, but the page stayed for what is typed on it. */
  signedOut = $state(false);

  get any(): boolean {
    return this.#held > 0;
  }

  /** Keeps the page while `is` says so. For a component to call while it is made. */
  hold(is: () => boolean) {
    const holds = $derived(is());
    $effect.pre(() => {
      if (!holds) return;
      untrack(() => this.#held++);
      return () => {
        this.#held--;
        if (!this.any && this.signedOut) this.leave();
      };
    });
  }

  /** Loads the page again, which leads to the Hub or to the signed-out page. */
  leave() {
    location.reload();
  }
}

export const typed = new Typed();
