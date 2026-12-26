import { tick } from "svelte";
import { Attempt } from "../../attempt.svelte.ts";
import { isMoment, mayChange, type Item, type OpenTrip, type Stop } from "../../trip.svelte.ts";

/** A Day by its id, or `null` for the Ideas. */
type DayId = string | null;

/** A place on a Day: how many of the other things there come first. */
interface Place {
  day: DayId;
  index: number;
}

/** How near a finger comes to the edge of the screen, in pixels, before the page scrolls along. */
const SCROLLS_WITHIN = 72;

/** What something on a Day is sorted by. */
const timeOf = (item: Item) => (isMoment(item) ? item.sortedBy : item.time);

/**
 * Moves Stops, by buttons and by dragging, and knows which dialog about one is
 * open. The plan has one, for all that is on it.
 *
 * Dragging looks for `data-day` on what a Stop can be dropped on, which is a
 * Day's id or empty for the Ideas, and in it for `data-stop` on every row that
 * has a place there, a Booking's too.
 */
export class Planner {
  /** What is being written: a Stop there is, or a new one for a Day or the Ideas. */
  writing = $state<{ stop: Stop } | { day: DayId }>();
  /** The Stop that gets another Day. */
  choosing = $state<Stop>();
  /** The Stop or Idea to delete, once that is confirmed. */
  deleting = $state<Stop>();
  /** What just happened, for who can't see it. */
  said = $state("");
  /** What is being dragged, and where the pointer is. */
  held = $state<{ stop: Stop; x: number; y: number }>();
  /** Where it would go. */
  over = $state<Place>();
  open: OpenTrip;
  changing: Attempt;

  constructor(open: OpenTrip, changing: Attempt) {
    this.open = open;
    this.changing = changing;
  }

  /** Whether the User may change the plan. Leave out every control that they can't use. */
  get allowed(): boolean {
    return mayChange(this.open.trip!);
  }

  /** What has a place there. A night of a stay has none, as it always comes last. */
  #items(day: DayId): Item[] {
    const { days, ideas } = this.open.trip!;
    if (day === null) return ideas;
    const items = days.find(({ id }) => id === day)?.items ?? [];
    return items.filter((item) => !isMoment(item) || item.moment !== "night");
  }

  /** The Stop or Idea with this id, as it is now. */
  find(id: string): Stop | undefined {
    const { days, ideas } = this.open.trip!;
    return [...days.flatMap(({ items }) => items), ...ideas].find((item) => item.id === id && !isMoment(item)) as
      Stop | undefined;
  }

  dayOf(stop: Stop): DayId {
    return this.open.trip!.days.find(({ items }) => items.some(({ id }) => id === stop.id))?.id ?? null;
  }

  /**
   * The nearest place to this one that a Stop can have. Its time decides, by
   * the rule in src/order.rs, which has the last word.
   */
  #nearest(stop: Stop, { day, index }: Place): Place {
    const others = this.#items(day).filter(({ id }) => id !== stop.id);
    if (day === null) return { day, index: others.length };
    const { time } = stop;
    if (!time) return { day, index };
    const first = others.findLastIndex((other) => (timeOf(other) ?? time) < time) + 1;
    const later = others.findIndex((other) => (timeOf(other) ?? time) > time);
    return { day, index: Math.min(Math.max(index, first), later < 0 ? others.length : later) };
  }

  /** Where a Stop on a Day is, so many places further down. */
  #from(stop: Stop, steps: number): Place {
    const day = this.dayOf(stop);
    return { day, index: this.#items(day).findIndex(({ id }) => id === stop.id) + steps };
  }

  /** Whether a Stop can go one place up (-1) or down (1). */
  canStep(stop: Stop, step: -1 | 1): boolean {
    const { day, index } = this.#from(stop, step);
    return index >= 0 && index < this.#items(day).length && this.#nearest(stop, { day, index }).index === index;
  }

  step = (stop: Stop, step: -1 | 1) => this.move(stop, this.#from(stop, step));

  /** Moves a Stop to the end of a Day or of the Ideas, or as near to it as its time allows. */
  send = (stop: Stop, day: DayId, attempt?: Attempt) => this.move(stop, { day, index: Infinity }, attempt);

  /** Moves a Stop. The focus stays in sight when what had it moves away. */
  move(stop: Stop, { day, index }: Place, attempt = this.changing) {
    const from = this.dayOf(stop);
    const before = this.#items(day).filter(({ id }) => id !== stop.id)[index]?.id ?? null;
    return attempt.make(async () => {
      await this.open.change("PUT", `/stops/${stop.id}/place`, { day, before });
      this.choosing = undefined;
      await tick();
      this.said = this.#whereIs(stop);
      if (day !== from) this.#goOnFrom(from);
    });
  }

  /** Deletes a Stop or an Idea for good. It is no failure if someone else was faster. */
  remove(stop: Stop, attempt: Attempt) {
    const from = this.dayOf(stop);
    return attempt.make(async () => {
      await this.open.change("DELETE", `/stops/${stop.id}`);
      this.deleting = undefined;
      await tick();
      this.said = this.#whereIs(stop);
      this.#goOnFrom(from);
    });
  }

  /** Gives the keyboard the title of a Day or of the Ideas, when the row it was on is gone. */
  #goOnFrom(day: DayId) {
    document.getElementById(day ? `day-${day}` : "ideas")?.focus({ preventScroll: true });
  }

  #whereIs(stop: Stop): string {
    if (!this.find(stop.id)) return `${stop.name} is deleted.`;
    const { days } = this.open.trip!;
    const day = days.find(({ id }) => id === this.dayOf(stop));
    if (!day) return `${stop.name} is now in Ideas.`;
    const items = this.#items(day.id);
    const index = items.findIndex(({ id }) => id === stop.id);
    return `${stop.name} is now ${index + 1} of ${items.length} on Day ${day.number}.`;
  }

  skip = (stop: Stop, skipped: boolean) =>
    this.changing.make(() => this.open.change("PATCH", `/stops/${stop.id}`, { skipped }));

  /** What a dragged Stop would go in front of on a Day: something's id, `end`, or nothing if it goes elsewhere. */
  landing(day: DayId): string | undefined {
    if (!this.held || this.over?.day !== day) return;
    const others = this.#items(day).filter(({ id }) => id !== this.held!.stop.id);
    return others[this.over.index]?.id ?? "end";
  }

  /** Starts dragging a Stop by its handle, with the mouse, a finger or a pen. */
  grab(event: PointerEvent, stop: Stop) {
    if (event.button !== 0 || this.held || this.changing.busy) return;
    const handle = event.currentTarget as HTMLElement;
    handle.setPointerCapture(event.pointerId);
    this.held = { stop, x: event.clientX, y: event.clientY };
    const listening = new AbortController();
    const { signal } = listening;

    const letGo = () => {
      listening.abort();
      this.held = this.over = undefined;
    };
    const drop = () => {
      const { over } = this;
      const now = this.#from(stop, 0);
      letGo();
      if (over && !(over.day === now.day && over.index === now.index)) void this.move(stop, over);
    };
    const follow = ({ clientX, clientY, pointerId }: PointerEvent) => {
      if (pointerId !== event.pointerId) return;
      this.held = { stop, x: clientX, y: clientY };
      this.#aim();
    };
    const scroll = () => {
      if (signal.aborted) return;
      const { y } = this.held!;
      const past = Math.min(y - SCROLLS_WITHIN, 0) + Math.max(y - innerHeight + SCROLLS_WITHIN, 0);
      if (past) {
        scrollBy(0, Math.min(Math.max(past / 5, -20), 20));
        this.#aim();
      }
      requestAnimationFrame(scroll);
    };
    // On the window, as the row may go while it is dragged.
    addEventListener("pointermove", follow, { signal });
    addEventListener("pointerup", ({ pointerId }) => pointerId === event.pointerId && drop(), { signal });
    // The browser took the pointer away.
    addEventListener("lostpointercapture", letGo, { signal });
    addEventListener("keydown", ({ key }) => key === "Escape" && letGo(), { signal });
    requestAnimationFrame(scroll);
  }

  /** Finds the place under the pointer. */
  #aim() {
    const { stop, x, y } = this.held!;
    const list = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-day]");
    if (!list) {
      this.over = undefined;
      return;
    }
    const rows = [...list.querySelectorAll<HTMLElement>("[data-stop]")].filter((row) => row.dataset.stop !== stop.id);
    const index = rows.filter((row) => {
      const { top, height } = row.getBoundingClientRect();
      return top + height / 2 < y;
    }).length;
    this.over = this.#nearest(stop, { day: list.dataset.day || null, index });
  }
}
