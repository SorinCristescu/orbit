"use client";

import { AlertTriangle, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { DEFAULT_HOTKEYS } from "@orbit/backend/defaults";
import { Button } from "../components/ui/Button";
import { cn } from "../lib/cn";
import { ACTION_LABELS, display, fromKeyboardEvent, verdict } from "../lib/accelerator";
import { usePlatform } from "../platform/context";
import type { HotkeyConflict } from "../platform/types";

/**
 * PLAN task 40: only the editing surface. Registration has been keymap-driven
 * since 18b, so a change saved here is live on every desktop within a tick.
 */
export function HotkeysSection({
  keymap,
  onChange,
}: {
  keymap: Readonly<Record<string, string>>;
  onChange: (next: Record<string, string>) => void;
}) {
  const platform = usePlatform();
  const [recording, setRecording] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ action: string; text: string; warning: boolean } | null>(null);
  const [live, setLive] = useState<readonly HotkeyConflict[]>([]);

  useEffect(() => {
    if (platform.hotkeys === null) return;
    void platform.hotkeys.conflicts().then(setLive);
  }, [platform, keymap]);

  useEffect(() => {
    if (recording === null) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") return setRecording(null);
      const accelerator = fromKeyboardEvent(e);
      if (accelerator === null) return;
      const result = verdict(recording, accelerator, keymap);
      if (!result.ok) {
        setProblem({ action: recording, text: result.reason, warning: false });
        setRecording(null);
        return;
      }
      setProblem(result.warning === undefined ? null : { action: recording, text: result.warning, warning: true });
      onChange({ ...keymap, [recording]: accelerator });
      setRecording(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recording, keymap, onChange]);

  const actions = Object.keys(DEFAULT_HOTKEYS).filter((a) => a !== "pushToTalk");

  return (
    <div className="space-y-1.5">
      <div className="flex items-end justify-between">
        <div>
          <p className="text-fg text-sm">Hotkeys</p>
          <p className="text-fg-subtle text-xs">Global on desktop. Saved to your account, so both laptops rebind.</p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => onChange({ ...DEFAULT_HOTKEYS })}>
          <RotateCcw /> Reset all
        </Button>
      </div>
      <ul className="border-border divide-border divide-y rounded-lg border">
        {actions.map((action) => {
          const bound = keymap[action] ?? DEFAULT_HOTKEYS[action] ?? "";
          const conflict = live.find((c) => c.action === action);
          const isDefault = bound === DEFAULT_HOTKEYS[action];
          return (
            <li key={action} className="flex items-center gap-2 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-fg truncate text-sm">{ACTION_LABELS[action] ?? action}</p>
                {conflict !== undefined && (
                  <p className="text-danger flex items-center gap-1 text-xs">
                    <AlertTriangle className="size-3" /> Not active: {conflict.reason}
                  </p>
                )}
                {problem?.action === action && (
                  <p className={cn("text-xs", problem.warning ? "text-fg-muted" : "text-danger")}>{problem.text}</p>
                )}
              </div>
              <Button
                variant={recording === action ? "primary" : "outline"}
                size="sm"
                onClick={() => setRecording(recording === action ? null : action)}
                aria-label={`Rebind ${ACTION_LABELS[action] ?? action}`}
                className="min-w-24 font-mono"
              >
                {recording === action ? "Press keys…" : display(bound)}
              </Button>
              <Button
                variant="ghost"
                size="iconSm"
                aria-label="Reset to default"
                disabled={isDefault}
                onClick={() => onChange({ ...keymap, [action]: DEFAULT_HOTKEYS[action] ?? "" })}
              >
                <RotateCcw />
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
