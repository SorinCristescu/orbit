/**
 * The listening assistant's conversation state, kept pure so it can be tested.
 *
 * Two realtime transcribers feed it: the microphone (the user, "me") and the
 * system audio (the other person on a call, "them"). It keeps the utterances,
 * drops the microphone's echo of the speakers, and hands out *candidates* —
 * what the other person said since the last check — for the question detector.
 * Screenshots wait here until the next question takes them.
 */

export type Speaker = "me" | "them";

export interface Utterance {
  readonly id: number;
  readonly speaker: Speaker;
  readonly text: string;
  readonly at: number;
}

export interface Candidate {
  /** What the other person said since the last candidate. */
  readonly latest: string;
  /** The recent conversation, labelled, for context. */
  readonly transcript: string;
  readonly hasImage: boolean;
}

/** Without headphones the microphone hears the speakers a moment later. */
const ECHO_WINDOW_MS = 4_000;
/** Share of the microphone's words that must match the system copy to be called an echo. */
const ECHO_OVERLAP = 0.6;
/** Context sent with each question: recent enough to resolve "that", short enough to stay cheap. */
const CONTEXT_WINDOW_MS = 120_000;
const CONTEXT_MAX_CHARS = 4_000;

const LABEL: Record<Speaker, string> = { me: "Eu", them: "Interlocutor" };

function words(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length > 0);
}

/** Is `mic` mostly the words of `system`? One-word utterances ("da") are never called echoes. */
function isEcho(mic: string, system: string): boolean {
  const heard = words(mic);
  if (heard.length < 2) return false;
  const played = new Set(words(system));
  const shared = heard.filter((w) => played.has(w)).length;
  return shared / heard.length >= ECHO_OVERLAP;
}

export class ListenSession<Image> {
  private list: Utterance[] = [];
  private pending: Image[] = [];
  private nextId = 1;
  /** Utterances with an id above this have not been offered as a candidate yet. */
  private offeredThrough = 0;

  get utterances(): readonly Utterance[] {
    return this.list;
  }

  get images(): readonly Image[] {
    return this.pending;
  }

  /** Records an utterance. False when it was empty or an echo. */
  add(speaker: Speaker, text: string, at: number): boolean {
    const trimmed = text.trim();
    if (trimmed.length === 0) return false;
    const near = (u: Utterance) => Math.abs(u.at - at) <= ECHO_WINDOW_MS;
    if (speaker === "me") {
      if (this.list.some((u) => u.speaker === "them" && near(u) && isEcho(trimmed, u.text))) return false;
    } else {
      // The echo can also land first: the two transcribers commit independently.
      this.list = this.list.filter((u) => !(u.speaker === "me" && near(u) && isEcho(u.text, trimmed)));
    }
    this.list = [...this.list, { id: this.nextId++, speaker, text: trimmed, at }];
    return true;
  }

  transcript(now: number): string {
    const lines = this.list
      .filter((u) => now - u.at <= CONTEXT_WINDOW_MS)
      .map((u) => `${LABEL[u.speaker]}: ${u.text}`);
    // Drop whole lines from the start until it fits; the end is what matters.
    let total = lines.reduce((n, l) => n + l.length + 1, -1);
    while (lines.length > 1 && total > CONTEXT_MAX_CHARS) total -= (lines.shift()?.length ?? 0) + 1;
    const text = lines.join("\n");
    return text.length > CONTEXT_MAX_CHARS ? text.slice(-CONTEXT_MAX_CHARS) : text;
  }

  /** What the other person said since the last candidate, or null if nothing new. */
  takeCandidate(now: number): Candidate | null {
    const fresh = this.list.filter((u) => u.id > this.offeredThrough && u.speaker === "them");
    const last = this.list.at(-1);
    if (last !== undefined) this.offeredThrough = last.id;
    if (fresh.length === 0) return null;
    return this.candidate(fresh, now);
  }

  /** "Ask now": the fresh candidate if there is one, else the other person's last utterance. */
  askNow(now: number): Candidate | null {
    const fresh = this.takeCandidate(now);
    if (fresh !== null) return fresh;
    const last = this.list.findLast((u) => u.speaker === "them");
    return last === undefined ? null : this.candidate([last], now);
  }

  addImage(image: Image): void {
    this.pending = [...this.pending, image];
  }

  removeImage(match: (image: Image) => boolean): void {
    this.pending = this.pending.filter((image) => !match(image));
  }

  /** The screenshots waiting for a question; taking them empties the list. */
  takeImages(): Image[] {
    const taken = this.pending;
    this.pending = [];
    return taken;
  }

  private candidate(from: readonly Utterance[], now: number): Candidate {
    return {
      latest: from.map((u) => u.text).join(" "),
      transcript: this.transcript(now),
      hasImage: this.pending.length > 0,
    };
  }
}
