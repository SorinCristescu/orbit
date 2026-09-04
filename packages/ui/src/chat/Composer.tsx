"use client";

import { ArrowUp, Camera, Headphones, Mic, Paperclip, SpellCheck, Square, Volume2, VolumeX, X } from "lucide-react";
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { ModelId } from "@orbit/backend/models";
import type { AnswerLanguage } from "@orbit/backend/languages";
import { cn } from "../lib/cn";
import { Button } from "../components/ui/Button";
import { Tooltip } from "../components/ui/Tooltip";
import { MOD_LABEL } from "../hooks/useHotkey";
import { useAutoGrow } from "../hooks/useAutoGrow";
import { useRecorder } from "../hooks/useRecorder";
import { Spinner } from "../state/Spinner";
import type { RecordedAudio } from "../platform/types";
import { usePlatform } from "../platform/context";
import { ModelPicker } from "./ModelPicker";
import { ReasoningPicker, type Effort, type Thinking } from "./ReasoningPicker";
import { LanguagePicker } from "./LanguagePicker";
import { RetrievalPicker, type RetrievalMode } from "./RetrievalPicker";
import { ToolsPicker, type ToolId } from "./ToolsPicker";
import { SkillPicker, type PickableSkill } from "./SkillPicker";
import { SkillChips, type ActiveSkill } from "./SkillChips";

const MAX_HEIGHT_PX = 320;
const DRAFT_DEBOUNCE_MS = 500;

/** PRD §5 F6: hotkey dictation lands at the caret, so the shell needs a handle. */
export interface ComposerHandle {
  readonly insertAtCaret: (text: string) => void;
  /** Driven by the global hotkey, which has no view of the composer's state. */
  readonly toggleDictation: () => void;
}

/** An uploaded image waiting in the composer (PRD §5 F5 AC4: capture-only). */
export interface PendingImage {
  readonly id: string;
  readonly previewUrl: string;
  readonly width: number;
  readonly height: number;
}

export function Composer({
  model,
  onModelChange,
  reasoning,
  onReasoningChange,
  skills,
  onRemoveSkill,
  onClearSkills,
  ref,
  draft,
  onDraftChange,
  attachments,
  onRemoveAttachment,
  onCapture,
  onDictate,
  onSlashCommand,
  onSend,
  onStop,
  isStreaming,
  disabled,
  autoFocus,
  readAloudEnabled,
  onToggleReadAloud,
  answerLanguage,
  onAnswerLanguageChange,
  retrieval,
  onRetrievalChange,
  tools,
  onToolsChange,
  systemAudioActive,
  onToggleSystemAudio,
  onMicChange,
  remoteCapture,
  livePartial,
  onRestoreDiacritics,
  pickableSkills,
  pinnedActiveSkills,
  onToggleSkill,
}: {
  ref?: Ref<ComposerHandle>;
  /** The thread's synced draft. Local edits flow back through onDraftChange, debounced. */
  draft: string;
  onDraftChange: (draft: string) => void;
  attachments: readonly PendingImage[];
  /** Resolves to the transcript, or null when nothing usable was said. */
  onDictate: (audio: RecordedAudio) => Promise<string | null>;
  /**
   * PRD §5 F8: typing `/slug ` at the start of the box activates a skill as a
   * chip. Return true to consume the command; false leaves the text alone
   * (e.g. `/remember …`, which is handled on send).
   */
  onSlashCommand: (command: string) => boolean;
  onRemoveAttachment: (id: string) => void;
  /** Camera button: attach, let the user add context, then send. */
  onCapture: () => void;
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
  /** Per-device: whether an answer is read aloud automatically when it completes. */
  readAloudEnabled: boolean;
  onToggleReadAloud: () => void;
  /** Per-thread answer language; null before a thread exists to store it on. */
  answerLanguage: AnswerLanguage | null;
  onAnswerLanguageChange: (language: AnswerLanguage) => void;
  /** Whether this thread may search the knowledge base. */
  retrieval: RetrievalMode;
  onRetrievalChange: (mode: RetrievalMode) => void;
  /** Tools available on this thread; empty means none. */
  tools: readonly ToolId[];
  onToolsChange: (tools: ToolId[]) => void;
  /** Told whenever the microphone starts or stops, so the shell can publish it. */
  onMicChange?: (recording: boolean) => void;
  /** True only when *this* device is capturing system audio. */
  systemAudioActive?: boolean;
  onToggleSystemAudio?: () => void;
  /** Set when another device is capturing; the text describes what and where. */
  remoteCapture?: string | null;
  /** The unstable tail of a live transcript, shown but never put in the draft. */
  livePartial?: string;
  /** Resolves to the corrected text, or null when nothing could be done. */
  onRestoreDiacritics?: (text: string) => Promise<string | null>;
  /** Everything not pinned as a button — those are already on the empty state. */
  pickableSkills: readonly PickableSkill[];
  /** Pinned skills currently active, listed so the picker reflects the thread. */
  pinnedActiveSkills: readonly PickableSkill[];
  onToggleSkill: (id: string) => void;
}) {
  const [value, setValue] = useState(draft);
  const [transcribing, setTranscribing] = useState(false);
  const [restoring, setRestoring] = useState(false);

  // Sync in both directions without echo: a remote draft that differs from
  // what we last saw replaces the box; local edits are pushed after a pause
  // (never per keystroke, PRD constraint 3 in spirit), and the echo of our
  // own push equals lastRemote so it is ignored.
  const lastRemote = useRef(draft);
  useEffect(() => {
    if (draft !== lastRemote.current) {
      lastRemote.current = draft;
      setValue(draft);
    }
  }, [draft]);
  useEffect(() => {
    if (value === lastRemote.current) return;
    const timer = setTimeout(() => {
      lastRemote.current = value;
      onDraftChange(value);
    }, DRAFT_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [value, onDraftChange]);
  const commit = (next: string) => {
    lastRemote.current = next;
    setValue(next);
    onDraftChange(next);
  };
  // The ref is the auto-grow hook's: the box follows its content and animates
  // back down the moment the draft is sent.
  const textareaRef = useAutoGrow(value);
  const platform = usePlatform();
  const recorder = useRecorder();

  const insertAtCaret = useCallback((text: string) => {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    setValue((v) => {
      const before = v.slice(0, start);
      const after = v.slice(end);
      const glue = before.length > 0 && !/\s$/.test(before) ? " " : "";
      const next = `${before}${glue}${text}${after}`;
      requestAnimationFrame(() => {
        const caret = before.length + glue.length + text.length;
        el?.setSelectionRange(caret, caret);
        el?.focus();
      });
      return next;
    });
  }, [value.length]);

  const toggleDictation = useCallback(async () => {
    if (recorder.isRecording) {
      const audio = await recorder.stop();
      if (audio === null) return;
      setTranscribing(true);
      try {
        const text = await onDictate(audio);
        if (text !== null && text.length > 0) insertAtCaret(text);
      } finally {
        setTranscribing(false);
      }
    } else {
      await recorder.start();
    }
  }, [recorder, onDictate, insertAtCaret]);

  // Publish the microphone state upward, so the shell can mirror it to every
  // other device and stop system audio if it was running.
  useEffect(() => {
    onMicChange?.(recorder.isRecording);
  }, [recorder.isRecording, onMicChange]);

  useImperativeHandle(
    ref,
    () => ({ insertAtCaret, toggleDictation: () => void toggleDictation() }),
    [insertAtCaret, toggleDictation],
  );


  // Auto-grow: reset to auto first, or the box can only ever get taller.
  const resize = useCallback(() => {
    const el = textareaRef.current;
    if (el === null) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT_PX)}px`;
  }, []);

  useEffect(resize, [value, resize]);

  const canSend = (value.trim().length > 0 || attachments.length > 0) && disabled !== true;

  const submit = () => {
    const text = value.trim();
    if (!canSend) return;
    commit("");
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
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-2 px-3 pt-3">
              {attachments.map((a) => (
                <div key={a.id} className="group relative">
                  <img
                    src={a.previewUrl}
                    alt={`Attached screenshot ${a.width}×${a.height}`}
                    className="border-border h-20 w-auto rounded-lg border object-cover"
                  />
                  <Button
                    variant="outline"
                    size="iconSm"
                    aria-label="Remove attachment"
                    className="bg-raised absolute -top-2 -right-2 size-6 rounded-full"
                    onClick={() => onRemoveAttachment(a.id)}
                  >
                    <X className="size-3" />
                  </Button>
                </div>
              ))}
            </div>
          )}

          <textarea
            ref={textareaRef}
            value={value}
            autoFocus={autoFocus}
            rows={1}
            disabled={disabled}
            onChange={(e) => {
              const next = e.target.value;
              const slash = /^\/([a-z0-9-]+)\s$/.exec(next);
              if (slash !== null && slash[1] !== undefined && onSlashCommand(slash[1])) {
                setValue("");
                return;
              }
              setValue(next);
            }}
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
            className="text-fg placeholder:text-fg-subtle w-full resize-none overflow-hidden bg-transparent px-3.5 py-3 outline-none transition-[height] duration-(--duration-base) ease-(--ease-orbit)"
          />

          {/* The unstable tail. Kept out of the draft: a value rewritten every
              syllable would fight the composer's auto-grow animation. */}
          {livePartial !== undefined && livePartial.length > 0 && (
            <p className="text-fg-subtle truncate px-3.5 pb-1 text-sm italic">{livePartial}</p>
          )}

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
            {answerLanguage !== null && (
              <LanguagePicker value={answerLanguage} onChange={onAnswerLanguageChange} />
            )}
            <RetrievalPicker value={retrieval} onChange={onRetrievalChange} />
            <ToolsPicker value={tools} onChange={onToolsChange} />
            {/* Explicit, never automatic: "fata" and "fată" are different
                words, so restoring diacritics behind the user's back would put
                words in their mouth. */}
            {onRestoreDiacritics !== undefined && value.trim().length > 0 && (
              <Tooltip content="Add Romanian diacritics">
                <button
                  type="button"
                  disabled={restoring}
                  onClick={() => {
                    setRestoring(true);
                    void onRestoreDiacritics(value)
                      .then((next) => next !== null && commit(next))
                      .finally(() => setRestoring(false));
                  }}
                  aria-label="Add Romanian diacritics"
                  className="hover:bg-hover text-fg-muted hover:text-fg inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors duration-(--duration-fast)"
                >
                  {restoring ? <Spinner className="size-3.5" /> : <SpellCheck className="size-3.5" />}
                  ăâîșț
                </button>
              </Tooltip>
            )}
            <SkillPicker
              skills={pickableSkills}
              pinnedActive={pinnedActiveSkills}
              activeIds={skills.map((s) => s.id)}
              onToggle={onToggleSkill}
            />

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
                  onClick={onCapture}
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

            <Tooltip content={readAloudEnabled ? "Read answers aloud: on for this device" : "Read answers aloud"}>
              <Button
                variant={readAloudEnabled ? "primary" : "ghost"}
                size="iconSm"
                aria-label={readAloudEnabled ? "Turn off read aloud" : "Turn on read aloud"}
                aria-pressed={readAloudEnabled}
                onClick={onToggleReadAloud}
              >
                {readAloudEnabled ? <Volume2 /> : <VolumeX />}
              </Button>
            </Tooltip>

            <Tooltip
              content={
                recorder.error ?? (recorder.isRecording ? "Stop dictating" : transcribing ? "Transcribing…" : "Dictate what you say")
              }
              shortcut="⌥⇧Space"
            >
              <Button
                variant={recorder.isRecording ? "primary" : "ghost"}
                size="iconSm"
                aria-label={recorder.isRecording ? "Stop dictation" : "Dictate"}
                aria-pressed={recorder.isRecording}
                disabled={transcribing}
                className={cn(recorder.isRecording && "bg-danger animate-pulse text-white")}
                onClick={() => void toggleDictation()}
              >
                {transcribing ? <Spinner className="size-4" /> : <Mic />}
              </Button>
            </Tooltip>

            {/* Loopback capture: what the speakers are playing, which on a call
                is the other participants and never your own microphone. */}
            {platform.systemAudio !== null && onToggleSystemAudio !== undefined && (
              <Tooltip
                content={
                  systemAudioActive ? "Stop listening to system audio" : "Transcribe what the other side says"
                }
                shortcut="⌥⇧A"
              >
                <Button
                  variant={systemAudioActive ? "primary" : "ghost"}
                  size="iconSm"
                  aria-label={systemAudioActive ? "Stop system audio" : "Capture system audio"}
                  aria-pressed={systemAudioActive}
                  className={cn(systemAudioActive && "bg-danger animate-pulse text-white")}
                  onClick={onToggleSystemAudio}
                >
                  <Headphones />
                </Button>
              </Tooltip>
            )}

            {/* Another device is capturing. A dot rather than a pulsing button,
                because a button here would invite a click that cannot stop a
                microphone held by a different machine. */}
            {remoteCapture !== null && remoteCapture !== undefined && (
              <Tooltip content={remoteCapture}>
                <span
                  className="ml-0.5 flex size-5 items-center justify-center"
                  role="status"
                  aria-label={remoteCapture}
                >
                  <span className="bg-danger size-1.5 animate-pulse rounded-full" />
                </span>
              </Tooltip>
            )}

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
                  disabled={!canSend}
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
