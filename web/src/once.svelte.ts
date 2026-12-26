import { Refused } from "./api.ts";

/** What the server gives whoever adds something. */
export interface Added {
  id: string;
}

/** After these, what was sent may be there all the same, now or from an earlier try. */
const unsure = ["offline", "internal", "hub_unavailable", "signed_out", "forbidden"];

/**
 * Adds something new once, however often it is sent. If only the answer got
 * lost, nobody can tell, so everything goes with a key by which the server
 * knows it again (src/once.rs). The first one counts there: whoever wrote on
 * since then has to save that as a change, or it would be lost.
 */
export class Once<Sent> {
  #key = crypto.randomUUID();
  /** What was sent with this key and may be there. */
  #before: Sent | undefined;

  /** Gives the id, and what it was added as if that isn't `now` but an earlier try. */
  async add(now: Sent, send: (what: Sent, key: string) => Promise<Added>): Promise<Added & { as?: Sent }> {
    const before = this.#before;
    if (before !== undefined && JSON.stringify(before) !== JSON.stringify(now)) {
      try {
        const { id } = await send(before, this.#key);
        this.#done();
        return { id, as: before };
      } catch (error) {
        // Refused, so it never was there.
        if (!(error instanceof Refused) || unsure.includes(error.code)) throw error;
      }
    }
    this.#before = now;
    const { id } = await send(now, this.#key);
    this.#done();
    return { id };
  }

  /** Whatever is added next is another one. */
  #done() {
    [this.#key, this.#before] = [crypto.randomUUID(), undefined];
  }
}

/**
 * What a form writes: something that is there, or something new until it is
 * saved. Make it while the form is made.
 */
export class Draft<Thing, Sent> {
  /** None until it is saved for the first time. */
  id: string | undefined = $state();
  /** The page or the server had it, so if it is missing, it is gone and not just new. */
  #known = $state(false);
  #find: (id: string) => Thing | undefined;
  #once = new Once<Sent>();

  /** `find` looks for it in what the page has now. */
  constructor(id: string | undefined, find: (id: string) => Thing | undefined) {
    [this.id, this.#known, this.#find] = [id, !!id, find];
    $effect.pre(() => {
      if (this.current) this.#known = true;
    });
  }

  /** As the page has it now. */
  get current(): Thing | undefined {
    return this.id ? this.#find(this.id) : undefined;
  }

  /** Someone deleted it meanwhile, so saving adds it as a new one. */
  get deleted(): boolean {
    return this.#known && !this.current;
  }

  /** Saving adds it, rather than changing it. */
  get isNew(): boolean {
    return !this.id || this.deleted;
  }

  /**
   * Adds it. From then on it is there, and if this gives something, it was
   * added as that by an earlier try: what differs from it is still to be saved.
   */
  async add(now: Sent, send: (what: Sent, key: string) => Promise<Added>): Promise<Sent | undefined> {
    const { id, as } = await this.#once.add(now, send);
    [this.id, this.#known] = [id, false];
    return as;
  }

  /** Changes it with `send`, which gets its id. */
  async change(send: (id: string) => Promise<unknown>) {
    try {
      await send(this.id!);
    } catch (error) {
      if (error instanceof Refused && error.code === "not_found") this.#known = true;
      throw error;
    }
  }
}
