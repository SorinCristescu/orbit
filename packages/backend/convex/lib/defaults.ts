import type { Doc } from "../_generated/dataModel.js";
import { DEFAULT_MODEL } from "../model/ids.js";
import { DEFAULT_HOTKEYS } from "./hotkeys.js";

export { DEFAULT_HOTKEYS } from "./hotkeys.js";

/** ElevenLabs premade voice; PRD §5 F7 AC2 requires auditioning on Romanian and pinning the winner. */
const FALLBACK_VOICE_ID = "21m00Tcm4TlvDq8ikWAM";

export function defaultPreferences(voiceId?: string): Doc<"users">["preferences"] {
  return {
    defaultModel: DEFAULT_MODEL,
    // Romanian first, English expected alongside it: the language this app is used in.
    sttLanguage: "ro-en",
    ttsVoiceId: voiceId ?? FALLBACK_VOICE_ID,
    ttsAutoplay: false,
    theme: "system",
    hotkeys: DEFAULT_HOTKEYS,
    sttKeyterms: [],
  };
}
