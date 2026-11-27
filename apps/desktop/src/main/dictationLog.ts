import { app } from "electron";
import { appendFile } from "node:fs";
import { join } from "node:path";

/**
 * Dictation's own log, mirrored to a file: the capture window is never shown,
 * and the dev terminal (Turbo's UI) is hard to copy from. One line per event,
 * in `<userData>/dictation.log`.
 */
let file: string | null = null;

export function logPath(): string {
  file ??= join(app.getPath("userData"), "dictation.log");
  return file;
}

export function log(...parts: unknown[]): void {
  const line = parts
    .map((p) => (p instanceof Error ? `${p.name}: ${p.message}` : typeof p === "string" ? p : JSON.stringify(p)))
    .join(" ");
  console.info(line);
  appendFile(logPath(), `${new Date().toISOString()} ${line}\n`, () => undefined);
}
