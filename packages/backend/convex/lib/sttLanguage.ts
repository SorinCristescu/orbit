/**
 * The dictation language preference, translated for each Scribe call.
 *
 * "ro-en" is the common case: Romanian speech with English terms and the odd
 * English sentence. Realtime can be told exactly that (Romanian, with English
 * as the only other candidate), which is far more reliable on a two-second clip
 * than detecting among ninety languages. The batch refinement cannot take a
 * second language, so it follows what realtime heard instead of forcing one.
 */
export type SttLanguage = "auto" | "ro-en" | "ro" | "en";

const ISO3_TO_ISO1: Record<string, string> = { ron: "ro", rum: "ro", eng: "en" };

export function toIso1(code: string | undefined): string | undefined {
  if (code === undefined) return undefined;
  const lower = code.toLowerCase();
  return ISO3_TO_ISO1[lower] ?? lower;
}

export function realtimeLanguage(pref: SttLanguage): {
  languageCode: string | null;
  secondaryLanguages: string[];
} {
  if (pref === "ro-en") return { languageCode: "ro", secondaryLanguages: ["en"] };
  if (pref === "auto") return { languageCode: null, secondaryLanguages: [] };
  return { languageCode: pref, secondaryLanguages: [] };
}

/** `heard` is the language realtime detected for this clip, if any. */
export function batchLanguage(pref: SttLanguage, heard: string | undefined): string | undefined {
  if (pref === "ro" || pref === "en") return pref;
  if (pref === "auto") return undefined;
  const hint = toIso1(heard);
  return hint === "ro" || hint === "en" ? hint : undefined;
}
