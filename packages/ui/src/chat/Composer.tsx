"use client";

import { ArrowUp, Camera, Headphones, Mic, Paperclip, Square, Volume2, VolumeX, X } from "lucide-react";
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { ModelId } from "@orbit/backend/models";
import type { AnswerLanguage } from "@orbit/backend/languages";
import { cn } from "../lib/cn";
import { Button } from "../components/ui/Button";
import { Tooltip } from "../components/ui/Tooltip";
import { MOD_LABEL } from "../hooks/useHotkey";
import { useAutoGrow } from "../hooks/useAutoGrow";
import { useRecorder, type CaptureSource } from "../hooks/useRecorder";
import { Spinner } from "../state/Spinner";
import type { RecordedAudio } from "../platform/types";
import { usePlatform } from "../platform/context";
import { applyLive, type LiveSpan } from "../dictation/live";
import { DraftSync } from "./draftSync";
import { ModelPicker } from "./ModelPicker";
import { ReasoningPicker, type Effort, type Thinking } from "./ReasoningPicker";
import { LanguagePicker } from "./LanguagePicker";
import { RetrievalPicker, type RetrievalMode } from "./RetrievalPicker";
import { ToolsPicker, type ToolId } from "./ToolsPicker";
import { SkillPicker, type PickableSkill } from "./SkillPicker";
import { SkillChips, type ActiveSkill } from "./SkillChips";

const DRAFT_DEBOUNCE_MS = 500;

/** PRD §5 F6: hotkey dictation lands at the caret, so the shell needs a handle. */
export interface ComposerHandle {
  readonly insertAtCaret: (text: string) => void;
  /** Driven by the global hotkeys, which cannot see the composer's state. */
  readonly toggleDictation: () => void;
  readonly toggleSystemAudio: () => void;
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
  onLoopbackStream,
  onMicChange,
  onCaptureError,
  remoteCapture,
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
  /** Told which source is recording, if any, so the shell can publish it. */
  onMicChange?: (source: CaptureSource | null) => void;
  /** Surfaced by the shell, since a tooltip is not where a failure should live. */
  onCaptureError?: (message: string) => void;
  /** Opens a loopback stream. Absent on shells that cannot capture system audio. */
  onLoopbackStream?: () => Promise<MediaStream>;
  /** Set when another device is capturing; the text describes what and where. */
  remoteCapture?: string | null;
  /** Everything not pinned as a button — those are already on the empty state. */
  pickableSkills: readonly PickableSkill[];
  /** Pinned skills currently active, listed so the picker reflects the thread. */
  pinnedActiveSkills: readonly PickableSkill[];
  onToggleSkill: (id: string) => void;
}) {
  const [value, setValue] = useState(draft);
  const [transcribing, setTranscribing] = useState(false);

  // Sync in both directions without echo: a remote draft replaces the box
  // only when it is not the echo of one of our own saves (see DraftSync);
  // local edits are pushed after a pause, never per keystroke (PRD constraint
  // 3 in spirit). While a dictation writes into the box, sync is held.
  const sync = useRef<DraftSync | null>(null);
  sync.current ??= new DraftSync(draft);
  const [syncHeld, setSyncHeld] = useState(false);
  useEffect(() => {
    if (sync.current?.remote(draft) === true) setValue(draft);
  }, [draft]);
  useEffect(() => {
    if (sync.current?.shouldPush(value) !== true) return;
    const timer = setTimeout(() => {
      sync.current?.pushed(value);
      onDraftChange(value);
    }, DRAFT_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [value, onDraftChange, syncHeld]);
  const commit = (next: string) => {
    sync.current?.pushed(next);
    setValue(next);
    onDraftChange(next);
  };
  // The ref is the auto-grow hook's: the box follows its content and animates
  // back down the moment the draft is sent.
  const textareaRef = useAutoGrow(value);
  const platform = usePlatform();
  const recorder = useRecorder();
  // Which source the single recorder is currently using. Mutual exclusion is
  // then free: there is one recorder, so a second mode cannot start behind it.
  const [source, setSource] = useState<CaptureSource>("mic");
  // Desktop dictation lives in the shell; the composer only drives it and
  // receives its text. Web records here, with `recorder`.
  const dictation = platform.dictation;
  const [liveRecording, setLiveRecording] = useState(false);
  const [liveFinishing, setLiveFinishing] = useState(false);
  const liveSpan = useRef<LiveSpan | null>(null);
  const valueRef = useRef(value);
  valueRef.current = value;
  const micActive = dictation !== null ? liveRecording : recorder.isRecording && source === "mic";
  const systemActive = recorder.isRecording && source === "system";
  // Transcription happens *after* recording stops, so `isRecording` is already
  // false by then. `source` still holds what was captured, and that is what
  // decides which button waits — otherwise the spinner appears on the
  // microphone for audio the headphones collected.
  const micBusy = dictation !== null ? liveFinishing : transcribing && source === "mic";
  const systemBusy = transcribing && source === "system";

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

  /**
   * One pipeline for both modes: record → upload → transcribe → insert.
   *
   * The only difference is which stream is opened. Everything after it —
   * keyterms, language, the Romanian diacritics pass, the stored clip — is
   * shared, which is the point: a second implementation would be a second set
   * of bugs, and this feature already proved that.
   */
  const toggleCapture = useCallback(
    async (next: CaptureSource) => {
      if (recorder.isRecording) {
        const wasSystem = source === "system";
        const audio = await recorder.stop();
        // Pressing the *other* button while recording swaps modes rather than
        // just stopping, which is what the two buttons look like they do.
        if (audio !== null) {
          setTranscribing(true);
          try {
            const text = await onDictate(audio);
            if (text !== null && text.length > 0) insertAtCaret(text);
          } finally {
            setTranscribing(false);
          }
        }
        if (next === (wasSystem ? "system" : "mic")) return;
      }
      setSource(next);
      if (next === "system") {
        if (onLoopbackStream === undefined) return;
        await recorder.start("system", onLoopbackStream);
      } else {
        await recorder.start("mic");
      }
    },
    [recorder, source, onDictate, insertAtCaret, onLoopbackStream],
  );

  const toggleDictation = useCallback(() => {
    if (dictation !== null) void dictation.toggle();
    else void toggleCapture("mic");
  }, [dictation, toggleCapture]);

  // Live dictation into the draft: each update replaces the dictated span and
  // nothing else, so text typed around it survives. The span is kept outside
  // React state because it must update in step with the value, not a render later.
  useEffect(() => {
    if (dictation === null) return;
    const offState = dictation.onState(({ recording, target }) => {
      if (target !== "composer") return;
      setLiveRecording(recording);
      if (!recording) setLiveFinishing(true);
    });
    const offLive = dictation.onLive(({ text, final }) => {
      const el = textareaRef.current;
      const current = valueRef.current;
      const caret = el !== null && document.activeElement === el ? el.selectionStart : current.length;
      const next = applyLive(current, liveSpan.current, caret, text);
      liveSpan.current = final ? null : next.span;
      sync.current?.hold(!final);
      setSyncHeld(!final);
      valueRef.current = next.value;
      setValue(next.value);
      requestAnimationFrame(() => {
        el?.setSelectionRange(next.caret, next.caret);
        if (final) el?.focus();
      });
      if (final) setLiveFinishing(false);
    });
    return () => {
      offState();
      offLive();
    };
  }, [dictation, textareaRef]);

  // Publish the microphone state upward, so the shell can mirror it to every
  // other device and stop system audio if it was running.
  useEffect(() => {
    onMicChange?.(liveRecording ? "mic" : recorder.isRecording ? source : null);
  }, [liveRecording, recorder.isRecording, source, onMicChange]);

  useEffect(() => {
    if (recorder.error !== null) onCaptureError?.(recorder.error);
  }, [recorder.error, onCaptureError]);

  useImperativeHandle(
    ref,
    () => ({ insertAtCaret, toggleDictation, toggleSystemAudio: () => void toggleCapture("system") }),
    [insertAtCaret, toggleDictation, toggleCapture],
  );


  const canSend = (value.trim().length > 0 || attachments.length > 0) && disabled !== true;

  const submit = () => {
    const text = value.trim();
    if (!canSend) return;
    commit("");
    onSend(text);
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
                recorder.error ??
                (micActive ? "Stop dictating" : micBusy ? "Transcribing…" : "Dictate what you say")
              }
              shortcut="⌥⇧Space"
            >
              <Button
                variant={micActive ? "primary" : "ghost"}
                size="iconSm"
                aria-label={micActive ? "Stop dictation" : "Dictate"}
                aria-pressed={micActive}
                disabled={transcribing || liveFinishing}
                className={cn(micActive && "bg-danger animate-pulse text-white")}
                onClick={toggleDictation}
              >
                {micBusy ? <Spinner className="size-4" /> : <Mic />}
              </Button>
            </Tooltip>

            {/* Loopback capture: what the speakers are playing, which on a call
                is the other participants and never your own microphone. */}
            {onLoopbackStream !== undefined && (
              <Tooltip
                content={
                  systemActive
                    ? "Stop listening to system audio"
                    : systemBusy
                      ? "Transcribing…"
                      : "Transcribe what the other side says"
                }
                shortcut="⌥⇧A"
              >
                <Button
                  variant={systemActive ? "primary" : "ghost"}
                  size="iconSm"
                  aria-label={systemActive ? "Stop system audio" : "Capture system audio"}
                  aria-pressed={systemActive}
                  disabled={transcribing}
                  className={cn(systemActive && "bg-danger animate-pulse text-white")}
                  onClick={() => void toggleCapture("system")}
                >
                  {systemBusy ? <Spinner className="size-4" /> : <Headphones />}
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
