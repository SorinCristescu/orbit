"use client";

import { ArrowUp, Camera, Mic, Paperclip, Square } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ModelId } from "@orbit/backend/models";
import { cn } from "../lib/cn.js";
import { Button } from "../components/ui/Button.js";
import { Tooltip } from "../components/ui/Tooltip.js";
import { MOD_LABEL } from "../hooks/useHotkey.js";
import { usePlatform } from "../platform/context.js";
import { ModelPicker } from "./ModelPicker.js";
import { ReasoningPicker, type Effort, type Thinking } from "./ReasoningPicker.js";
import { SkillChips, type ActiveSkill } from "./SkillChips.js";

const MAX_HEIGHT_PX = 320;

export function Composer({
  model,
  onModelChange,
  reasoning,
  onReasoningChange,
  skills,
  onRemoveSkill,
  onClearSkills,
  onSend,
  onStop,
  isStreaming,
  disabled,
  autoFocus,
}: {
  model: ModelId;
  onModelChange: (model: ModelId) => void;
  reasoning: { thinking: Thinking; effort: Effort; isDefault: boolean } | null;
  onReasoningChange: (next: { thinking?: Thinking; effort?: Effort }) => void;
  skills: readonly ActiveSkill[];
  onRemoveSkill: (id: string) => void;
  onClearSkills: () => void;
  onSend: (text: string) => void;
  onStop: () => void;
  isStreaming: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
}) {
  const [value, setValue] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const platform = usePlatform();

  // Auto-grow: reset to auto first, or the box can only ever get taller.
  const resize = useCallback(() => {
    const el = textareaRef.current;
    if (el === null) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT_PX)}px`;
  }, []);

  useEffect(resize, [value, resize]);

  const submit = () => {
    const text = value.trim();
    if (text.length === 0 || disabled === true) return;
    setValue("");
    onSend(text);
    requestAnimationFrame(resize);
  };

  return (
    <div className="bg-canvas/95 border-border/60 shrink-0 border-t backdrop-blur-sm">
      <div className="mx-auto w-full max-w-(--container-content) px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6">
        <SkillChips skills={skills} onRemove={onRemoveSkill} onClearAll={onClearSkills} />

        <div
          className={cn(
            "border-border bg-raised rounded-2xl border transition-colors duration-(--duration-base) ease-(--ease-orbit)",
            "focus-within:border-border-strong focus-within:ring-2 focus-within:ring-(--ring)",
          )}
        >
          <textarea
            ref={textareaRef}
            value={value}
            autoFocus={autoFocus}
            rows={1}
            disabled={disabled}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              // PRD §6.1: ⌘↵ sends. Plain Enter inserts a newline — this is a
              // composer for code and multi-paragraph prompts, not a chat line.
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder="Ask anything…"
            aria-label="Message"
            className="text-fg placeholder:text-fg-subtle max-h-80 w-full resize-none bg-transparent px-3.5 py-3 outline-none"
          />

          <div className="flex items-center gap-0.5 px-2 pb-2">
            <ModelPicker value={model} onChange={onModelChange} />
            {reasoning !== null && (
              <ReasoningPicker
                thinking={reasoning.thinking}
                effort={reasoning.effort}
                isDefault={reasoning.isDefault}
                onChange={onReasoningChange}
              />
            )}

            <div className="flex-1" />

            {/* PRD §0.1: capture is impossible in a browser tab, so the web
                shell supplies no capture capability and the button is absent
                rather than present-and-broken. */}
            {platform.capture !== null && (
              <Tooltip content="Capture region" shortcut={`${MOD_LABEL}⇧2`}>
                <Button
                  variant="ghost"
                  size="iconSm"
                  aria-label="Capture region"
                  onClick={() => void platform.capture?.region()}
                >
                  <Camera />
                </Button>
              </Tooltip>
            )}

            <Tooltip content="Attach file">
              <Button variant="ghost" size="iconSm" aria-label="Attach file" disabled>
                <Paperclip />
              </Button>
            </Tooltip>

            <Tooltip content={platform.mic === null ? "Dictation arrives in P3" : "Dictate"}>
              <Button
                variant="ghost"
                size="iconSm"
                aria-label="Dictate"
                disabled={platform.mic === null}
                onClick={() => void platform.mic?.start()}
              >
                <Mic />
              </Button>
            </Tooltip>

            {isStreaming ? (
              <Tooltip content="Stop generating" shortcut="Esc">
                <Button
                  variant="outline"
                  size="iconSm"
                  aria-label="Stop generating"
                  onClick={onStop}
                >
                  <Square className="fill-current" />
                </Button>
              </Tooltip>
            ) : (
              <Tooltip content="Send" shortcut={`${MOD_LABEL}↵`}>
                <Button
                  variant="primary"
                  size="iconSm"
                  aria-label="Send message"
                  disabled={value.trim().length === 0 || disabled === true}
                  onClick={submit}
                >
                  <ArrowUp />
                </Button>
              </Tooltip>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
