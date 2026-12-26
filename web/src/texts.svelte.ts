import { Refused } from "./api.ts";

/** What the server gets of each text that was rewritten: `Rewrite` in src/input.rs. */
export type Rewrites<Name extends string> = Partial<Record<Name, { was: string; now: string }>>;

/** A text that someone else rewrote too. */
export interface Clash<Name extends string> {
  name: Name;
  theirs: string;
  yours: string;
  /** Which one to keep, once that is chosen. */
  keep: "" | "theirs" | "yours";
}

/**
 * The texts of one thing while they are written. A form binds its fields to
 * `now`, and shows a parts/BothVersions.svelte instead of them while there are
 * `clashes`.
 */
export class Texts<Name extends string> {
  now: Record<Name, string>;
  /** Both versions of what someone else rewrote meanwhile. */
  clashes = $state<Clash<Name>[]>([]);
  #was: Record<Name, string>;
  #latest: () => Record<Name, string> | undefined;

  /** `was` is what the form starts with, and `latest` finds the same texts as the page has them now. */
  constructor(was: Record<Name, string>, latest: () => Record<Name, string> | undefined = () => undefined) {
    this.now = $state({ ...was });
    this.#was = $state({ ...was });
    this.#latest = latest;
  }

  /** Those that aren't what the form started with. The server drops the space around them. */
  get #changed(): Name[] {
    return (Object.keys(this.#was) as Name[]).filter((name) => this.now[name].trim() !== this.#was[name].trim());
  }

  /** Whether anything would be lost with the form. */
  get typed(): boolean {
    return this.#changed.length > 0;
  }

  /** What there is to save. */
  get rewrites(): Rewrites<Name> {
    const rewrites: Rewrites<Name> = {};
    for (const name of this.#changed) rewrites[name] = { was: this.#was[name], now: this.now[name] };
    return rewrites;
  }

  /** They are stored like this, as something new that was just added. From here on, they are changed. */
  startFrom(stored: Record<Name, string>) {
    // As the server stores them: `text` in src/input.rs.
    for (const name of Object.keys(this.#was) as Name[]) this.#was[name] = stored[name].trim();
    this.clashes = [];
  }

  /**
   * Saves with `send`, which gets what was rewritten and loads what the page
   * shows. Gives whether that worked. If not, there are `clashes` to choose
   * from. Anything else that goes wrong is thrown, as `send` does.
   */
  async save(send: (rewrites: Rewrites<Name>) => Promise<unknown>): Promise<boolean> {
    for (const { name, theirs, keep } of this.clashes) {
      // Whoever chooses has seen this one.
      this.#was[name] = theirs;
      if (keep === "theirs") this.now[name] = theirs;
    }
    try {
      await send(this.rewrites);
      return true;
    } catch (error) {
      if (!(error instanceof Refused && error.code === "text_changed")) throw error;
      const latest = this.#latest();
      const clashes = this.#changed
        .filter((name) => latest && latest[name] !== this.#was[name] && latest[name] !== this.now[name].trim())
        .map((name): Clash<Name> => ({ name, theirs: latest![name], yours: this.now[name], keep: "" }));
      // The page couldn't load theirs.
      if (!clashes.length) throw error;
      this.clashes = clashes;
      return false;
    }
  }
}
