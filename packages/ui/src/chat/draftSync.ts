/**
 * Which side wins between the composer box and the synced draft.
 *
 * Saves are sent in order but their echoes can arrive late: by the time the
 * server reflects one save, a newer one may already be on its way. Comparing
 * an incoming draft with only the *last* save then mistakes that late echo for
 * an edit from another device and rolls the box back. Live dictation saves
 * about once a second, so its sentences appeared, vanished, and came back.
 *
 * So every save stays "in flight" until its echo is seen, and any echo of one
 * is ignored. While held (a dictation is writing into the box), nothing is
 * saved and no remote draft may replace the box; the final text is saved once.
 */
export class DraftSync {
  /** The newest value the server is known to have, or will have once its save lands. */
  private known: string;
  /** Saves sent whose echo has not come back yet, oldest first. */
  private inFlight: string[] = [];
  private held = false;

  constructor(initial: string) {
    this.known = initial;
  }

  /** A draft arrived from the server. True when it should replace the box. */
  remote(draft: string): boolean {
    const echo = this.inFlight.indexOf(draft);
    if (echo !== -1) {
      this.inFlight.splice(0, echo + 1);
      return false;
    }
    if (draft === this.known || this.held) return false;
    this.known = draft;
    this.inFlight = [];
    return true;
  }

  shouldPush(value: string): boolean {
    return !this.held && value !== this.known;
  }

  pushed(value: string): void {
    this.known = value;
    this.inFlight.push(value);
    // An echo that never comes (the thread changed underneath) must not pile up.
    if (this.inFlight.length > 20) this.inFlight.shift();
  }

  hold(on: boolean): void {
    this.held = on;
  }
}
