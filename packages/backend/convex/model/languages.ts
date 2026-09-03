import { v } from "convex/values";

/**
 * The language answers come back in, chosen per thread (PRD §5 F2's per-thread
 * generation settings, alongside model and reasoning).
 *
 * `auto` is the historical behaviour — mirror whatever language the user wrote
 * in — and is what an unset thread means, so no existing thread needs a
 * migration. One list feeds the schema, the mutation validator, the system
 * prompt and the picker, so the options cannot drift apart.
 */
export const answerLanguage = v.union(
  v.literal("auto"),
  v.literal("ro"),
  v.literal("en"),
  v.literal("fr"),
  v.literal("de"),
  v.literal("es"),
  v.literal("it"),
  v.literal("pt"),
  v.literal("nl"),
);

export type AnswerLanguage =
  | "auto"
  | "ro"
  | "en"
  | "fr"
  | "de"
  | "es"
  | "it"
  | "pt"
  | "nl";

export interface LanguageOption {
  readonly id: AnswerLanguage;
  /** Shown in the picker, in the language itself. */
  readonly label: string;
  /** Used in the system prompt, where English names are unambiguous. */
  readonly englishName: string;
}

export const ANSWER_LANGUAGES: readonly LanguageOption[] = [
  { id: "auto", label: "Auto", englishName: "the language the user wrote in" },
  { id: "ro", label: "Română", englishName: "Romanian" },
  { id: "en", label: "English", englishName: "English" },
  { id: "fr", label: "Français", englishName: "French" },
  { id: "de", label: "Deutsch", englishName: "German" },
  { id: "es", label: "Español", englishName: "Spanish" },
  { id: "it", label: "Italiano", englishName: "Italian" },
  { id: "pt", label: "Português", englishName: "Portuguese" },
  { id: "nl", label: "Nederlands", englishName: "Dutch" },
];

export function englishNameFor(language: AnswerLanguage): string | null {
  if (language === "auto") return null;
  return ANSWER_LANGUAGES.find((l) => l.id === language)?.englishName ?? null;
}
