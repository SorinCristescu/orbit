"use client";

import { DEFAULT_HOTKEYS } from "@orbit/backend/defaults";
import { Button } from "../components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../components/ui/Dialog";
import { CAPTURE_ALTERNATIVES, display } from "../lib/accelerator";

/**
 * PRD §6.1: ⌘⇧3/4 collide with macOS screenshots, so the first desktop run
 * asks rather than silently winning or silently losing the fight.
 */
export function HotkeyOnboarding({
  open,
  onChoose,
}: {
  open: boolean;
  onChoose: (keymap: Record<string, string>) => void;
}) {
  const alternatives = { ...DEFAULT_HOTKEYS, ...CAPTURE_ALTERNATIVES };
  return (
    <Dialog open={open} onOpenChange={() => undefined}>
      <DialogContent showClose={false} className="max-w-md">
        <DialogTitle className="text-fg text-sm font-semibold">Capture shortcuts</DialogTitle>
        <DialogDescription className="text-fg-muted text-sm">
          Orbit’s capture keys ({display(DEFAULT_HOTKEYS["captureScreen"] ?? "")},{" "}
          {display(DEFAULT_HOTKEYS["captureWindow"] ?? "")}) are macOS’s screenshot keys. Take them over, or
          keep macOS and use {display(CAPTURE_ALTERNATIVES["captureScreen"] ?? "")} /{" "}
          {display(CAPTURE_ALTERNATIVES["captureWindow"] ?? "")} instead. Change it any time in Settings.
        </DialogDescription>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={() => onChoose(alternatives)}>
            Keep macOS’s
          </Button>
          <Button variant="primary" onClick={() => onChoose({ ...DEFAULT_HOTKEYS })}>
            Take them over
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
