import type { Doc } from "../_generated/dataModel.js";
import { DEFAULT_MODEL } from "../model/ids.js";

/**
 * PRD §6.1 default keymap. macOS is the v1 target; the Windows/Linux column of
 * the PRD table is carried as data for later shells but nothing registers it yet.
 */
export const DEFAULT_HOTKEYS: Record<string, string> = {
  quickAsk: "Alt+Space",
  pushToTalk: "Alt+Space",
  dictateAndSend: "Alt+Shift+Space",
  captureRegion: "CommandOrControl+Shift+2",
  captureScreen: "CommandOrControl+Shift+3",
  captureWindow: "CommandOrControl+Shift+4",
  toggleWindow: "CommandOrControl+Shift+O",
  readAloud: "CommandOrControl+Shift+P",
};

/** ElevenLabs premade voice; PRD §5 F7 AC2 requires auditioning on Romanian and pinning the winner. */
const FALLBACK_VOICE_ID = "21m00Tcm4TlvDq8ikWAM";

export function defaultPreferences(voiceId?: string): Doc<"users">["preferences"] {
  return {
    defaultModel: DEFAULT_MODEL,
    sttLanguage: "auto",
    ttsVoiceId: voiceId ?? FALLBACK_VOICE_ID,
    ttsAutoplay: false,
    theme: "system",
    hotkeys: DEFAULT_HOTKEYS,
    sttKeyterms: [],
  };
}
