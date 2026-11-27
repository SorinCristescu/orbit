import { execFile } from "node:child_process";
import { clipboard, dialog, Notification } from "electron";
import { accessibilityGranted, tapPaste } from "./nativeKeys";

/**
 * Put dictated text where the cursor is, in whatever app is in front.
 *
 * The clipboard is the only route every app accepts, so the text goes through
 * it and a synthetic ⌘V delivers it. What the user had copied is put back
 * afterwards, unless they copied something new in the meantime.
 */

/** Long enough for the target app to read the clipboard after ⌘V, short enough to go unnoticed. */
const RESTORE_AFTER_MS = 500;

let explained = false;

/** One explanation, then the system prompt. Repeating it on every dictation would be nagging. */
async function ensureAccessibility(): Promise<boolean> {
  if (accessibilityGranted()) return true;
  if (!explained) {
    explained = true;
    await dialog.showMessageBox({
      type: "info",
      title: "Accessibility permission needed",
      message: "Orbit needs Accessibility permission to type dictated text into other apps.",
      detail:
        "Enable Orbit under System Settings → Privacy & Security → Accessibility. Until then, dictated text is copied to the clipboard for you to paste.",
      buttons: ["Open System Settings"],
    });
    accessibilityGranted(true);
  }
  return false;
}

function appleScriptPaste(): Promise<boolean> {
  if (process.platform !== "darwin") return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile(
      "osascript",
      ["-e", 'tell application "System Events" to keystroke "v" using command down'],
      { timeout: 2_000 },
      (error) => resolve(error === null),
    );
  });
}

export async function pasteText(text: string): Promise<"pasted" | "copied"> {
  if (!(await ensureAccessibility())) {
    clipboard.writeText(text);
    new Notification({ title: "Dictation copied", body: "Press ⌘V to paste it." }).show();
    return "copied";
  }

  const saved = { text: clipboard.readText(), html: clipboard.readHTML(), image: clipboard.readImage() };
  clipboard.writeText(text);
  const pasted = tapPaste() || (await appleScriptPaste());
  if (!pasted) {
    new Notification({ title: "Dictation copied", body: "Press ⌘V to paste it." }).show();
    return "copied";
  }

  setTimeout(() => {
    if (clipboard.readText() !== text) return;
    if (saved.text === "" && saved.html === "" && saved.image.isEmpty()) {
      clipboard.clear();
      return;
    }
    clipboard.write({
      text: saved.text,
      html: saved.html,
      ...(saved.image.isEmpty() ? {} : { image: saved.image }),
    });
  }, RESTORE_AFTER_MS).unref();
  return "pasted";
}
