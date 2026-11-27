import { z } from "zod";

/**
 * The listening assistant's question detector, kept pure so it can be tested.
 *
 * One cheap call per pause after the other person speaks. It fails closed: a
 * missed question costs the user a press of "Ask now", while a false positive
 * costs a full answer nobody asked for.
 */

/** Enough recent conversation to resolve "that" and "it", not a whole meeting. */
const MAX_TRANSCRIPT_CHARS = 4_000;

export const DETECT_SYSTEM_PROMPT =
  "You watch a live conversation for the user. Lines starting with \"Eu:\" are the user; lines starting with " +
  '"Interlocutor:" are the other person (when both share one microphone, attribution can be wrong — judge from context). ' +
  "The transcript is raw speech recognition and may contain errors.\n\n" +
  "Decide whether the <latest> utterance (read with what came just before it) is a genuine question or request " +
  "that the other person addresses to the user and expects the user to answer.\n" +
  "Not a question for the user: small talk and greetings (\"ce mai faci?\", \"how are you?\"), rhetorical questions, " +
  "questions the user asks someone else, questions the other person answers themselves, and unfinished fragments.\n" +
  "A request phrased as a statement (\"spune-mi despre…\", \"walk me through…\") counts as a question.\n\n" +
  "Reply with JSON only, nothing else: " +
  '{"isQuestion": true|false, "addressedToUser": true|false, "question": "…"}. ' +
  '"question" restates what was asked as one standalone question in the language it was asked in, resolving ' +
  "references from the conversation (and from the screenshot, when one is mentioned); empty when isQuestion is false.";

export function detectionPrompt(input: { transcript: string; latest: string; hasImage: boolean }): string {
  const transcript = input.transcript.slice(-MAX_TRANSCRIPT_CHARS);
  const image = input.hasImage
    ? "The user attached a screenshot of what they are both looking at; a question like \"what do you think of this?\" may refer to it.\n\n"
    : "";
  return `${image}<conversation>\n${transcript}\n</conversation>\n\n<latest>\n${input.latest.slice(-1_000)}\n</latest>`;
}

const detection = z.object({
  isQuestion: z.boolean(),
  addressedToUser: z.boolean(),
  question: z.string().default(""),
});

export function parseDetection(raw: string): { answer: boolean; question: string } {
  try {
    const parsed = detection.parse(JSON.parse(raw.trim().replace(/^```(?:json)?|```$/g, "")));
    const question = parsed.question.trim();
    return { answer: parsed.isQuestion && parsed.addressedToUser && question.length > 0, question };
  } catch {
    return { answer: false, question: "" };
  }
}
