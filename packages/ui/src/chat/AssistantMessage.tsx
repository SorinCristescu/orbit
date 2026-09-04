"use client";

import { Brain, Check, ChevronRight, Copy, ExternalLink, FileText, RotateCw, Sparkles, Volume2, X } from "lucide-react";
import { useState } from "react";
import { cn } from "../lib/cn";
import type { Message } from "../hooks/useMessages";
import { messageText, messageThinking } from "../hooks/useMessages";
import { ErrorState } from "../state/ErrorState";
import { Markdown } from "./Markdown";
import { Button } from "../components/ui/Button";

const MODEL_LABEL: Record<string, string> = {
  "claude-opus-5": "Opus 5",
  "claude-sonnet-5": "Sonnet 5",
  "claude-haiku-4-5-20251001": "Haiku 4.5",
};

/**
 * PRD §7: assistant messages are full-width and unbubbled, on the page
 * background. No avatar, no card, no border — the answer *is* the page.
 *
 * `liveText` is the SSE stream on the originating client (PRD §3.2 path 1);
 * when absent the DB row is authoritative, which is what every other device
 * renders. Never both, or the text doubles.
 */
export function AssistantMessage({
  message,
  liveText,
  liveThinking,
  onRetry,
  onSpeak,
  onAcceptMemory,
  onDismissMemory,
}: {
  message: Message;
  liveText?: string;
  liveThinking?: string;
  onRetry?: () => void;
  onSpeak?: (text: string) => void;
  onAcceptMemory?: (message: Message) => void;
  onDismissMemory?: (message: Message) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [thinkingOpen, setThinkingOpen] = useState(false);

  const persisted = messageText(message);
  const text = liveText !== undefined && liveText.length > 0 ? liveText : persisted;
  const thinking =
    liveThinking !== undefined && liveThinking.length > 0 ? liveThinking : messageThinking(message);

  const isStreaming = message.status === "streaming" || message.status === "pending";
  const isTruncated =
    message.stopReason === "stopped_by_user" || message.stopReason === "interrupted";

  if (message.status === "error") {
    return (
      <div className="py-3">
        <ErrorState
          title="That answer failed"
          message={message.error ?? "The model could not complete this answer."}
          onRetry={onRetry ?? (() => undefined)}
        />
      </div>
    );
  }

  const copy = () => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div className="group/msg py-3">
      {thinking !== null && (
        <div className="mb-2">
          <button
            type="button"
            onClick={() => setThinkingOpen((o) => !o)}
            aria-expanded={thinkingOpen}
            className="text-fg-subtle hover:text-fg-muted flex items-center gap-1 text-xs transition-colors duration-(--duration-fast)"
          >
            <ChevronRight
              className={cn(
                "size-3 transition-transform duration-(--duration-base) ease-(--ease-orbit)",
                thinkingOpen && "rotate-90",
              )}
            />
            <Sparkles className="size-3" />
            Thought for a moment
          </button>
          {thinkingOpen && (
            <div className="border-border text-fg-muted mt-2 border-l-2 pl-3 text-sm whitespace-pre-wrap italic">
              {thinking}
            </div>
          )}
        </div>
      )}

      {text.length === 0 && isStreaming ? (
        <p className="text-fg-subtle orbit-caret text-sm" aria-live="polite">
          <span className="sr-only">Assistant is responding</span>
        </p>
      ) : (
        <div className={cn(isStreaming && "orbit-caret")}>
          <Markdown content={text} />
        </div>
      )}

      {/* Citations. Rendered while streaming too: the sources are known before
          the first token, so a 30-second answer can show what it is reading
          from rather than making the grounding a surprise at the end. */}
      {message.sources !== undefined && message.sources.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="text-fg-subtle text-xs">
            {message.sources.length === 1 ? "Source" : "Sources"}
          </span>
          {message.sources.map((source, i) => (
            <span
              key={source.documentId}
              className="border-border bg-raised text-fg-muted inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs"
            >
              <FileText className="size-3 shrink-0" aria-hidden />
              <span className="text-fg-subtle">[{i + 1}]</span>
              {source.title}
            </span>
          ))}
        </div>
      )}

      {/* Web citations are a requirement, not a courtesy: Anthropic's terms
          ask that outputs shown to a reader carry links to what they came
          from. */}
      {message.webSources !== undefined && message.webSources.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="text-fg-subtle text-xs">From the web</span>
          {message.webSources.map((source) => (
            <a
              key={source.url}
              href={source.url}
              target="_blank"
              rel="noreferrer noopener"
              className="border-border bg-raised text-fg-muted hover:text-fg inline-flex max-w-72 items-center gap-1 rounded-full border px-2 py-0.5 text-xs"
            >
              <ExternalLink className="size-3 shrink-0" aria-hidden />
              <span className="truncate">{source.title}</span>
            </a>
          ))}
        </div>
      )}

      {isTruncated && (
        <p className="text-fg-subtle mt-1 text-xs italic">
          {message.stopReason === "stopped_by_user" ? "Stopped by you" : "Answer was interrupted"}
        </p>
      )}

      {/* PRD §5 F3 AC2: a proposal is inert until the user accepts it (⌥↵). */}
      {message.proposedMemory !== undefined && onAcceptMemory !== undefined && (
        <div className="border-border bg-raised mt-2 flex items-start gap-2.5 rounded-lg border px-3 py-2 text-sm">
          <Brain className="text-accent mt-0.5 size-4 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-fg-subtle text-xs">Remember this?</p>
            <p className="text-fg">{message.proposedMemory}</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => onAcceptMemory(message)}>
            Remember <kbd className="ml-1">⌥↵</kbd>
          </Button>
          <Button variant="ghost" size="iconSm" aria-label="Dismiss" onClick={() => onDismissMemory?.(message)}>
            <X />
          </Button>
        </div>
      )}

      {!isStreaming && text.length > 0 && (
        <div className="mt-1 flex items-center gap-1 opacity-0 transition-opacity duration-(--duration-base) group-hover/msg:opacity-100 focus-within:opacity-100">
          <Button variant="ghost" size="iconSm" onClick={copy} aria-label="Copy message">
            {copied ? <Check /> : <Copy />}
          </Button>
          {onRetry !== undefined && (
            <Button variant="ghost" size="iconSm" onClick={onRetry} aria-label="Regenerate">
              <RotateCw />
            </Button>
          )}
          {onSpeak !== undefined && (
            <Button variant="ghost" size="iconSm" onClick={() => onSpeak(text)} aria-label="Read aloud">
              <Volume2 />
            </Button>
          )}
          {message.model !== undefined && (
            <span className="text-fg-subtle ml-1 text-xs">
              {MODEL_LABEL[message.model] ?? message.model}
              {message.usage !== undefined && ` · $${message.usage.costUsd.toFixed(4)}`}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
