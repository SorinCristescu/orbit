"use client";

import { ArrowUpRight, CornerDownLeft } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Id } from "@orbit/backend/dataModel";
import { Button } from "../components/ui/Button";
import { Markdown } from "../chat/Markdown";
import { useMessages, messageText } from "../hooks/useMessages";
import { useSendMessage } from "../hooks/useSendMessage";
import { useThreadActions } from "../hooks/useThreads";
import { Spinner } from "../state/Spinner";
import { ErrorState } from "../state/ErrorState";

/**
 * PRD §5 F11 / §7: Spotlight-style overlay. One input, one answer, no chrome.
 * The shell owns the window; this component reports how tall it wants to be.
 */
export function QuickAsk({
  onResize,
  onClose,
  onOpenThread,
}: {
  onResize: (height: number) => void;
  onClose: () => void;
  onOpenThread: (threadId: Id<"threads">) => void;
}) {
  const [value, setValue] = useState("");
  const [threadId, setThreadId] = useState<Id<"threads"> | null>(null);
  const threads = useThreadActions();
  const stream = useSendMessage();
  const messages = useMessages(threadId);
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  const answer = [...messages.results].reverse().find((m) => m.role === "assistant");
  const text = stream.localText.length > 0 ? stream.localText : answer !== undefined ? messageText(answer) : "";
  const busy = stream.isStreaming && text.length === 0;

  useLayoutEffect(() => {
    const el = root.current;
    if (el === null) return;
    const ro = new ResizeObserver(() => onResize(Math.ceil(el.getBoundingClientRect().height)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [onResize]);

  useEffect(() => {
    input.current?.focus();
  }, []);

  const ask = async () => {
    const q = value.trim();
    if (q.length === 0 || stream.isStreaming) return;
    let target = threadId;
    if (target === null) {
      target = await threads.create({});
      setThreadId(target);
    }
    setValue("");
    await stream.send({ threadId: target, text: q });
  };

  return (
    <div ref={root} className="text-fg flex w-[600px] flex-col">
      <div className="flex h-[72px] items-center gap-3 px-5">
        <input
          ref={input}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              if (stream.isStreaming) stream.cancel();
              else onClose();
            }
            if (e.key === "Enter") void ask();
          }}
          placeholder="Ask Orbit…"
          aria-label="Ask Orbit"
          className="placeholder:text-fg-subtle flex-1 bg-transparent text-lg outline-none"
        />
        {busy ? <Spinner className="text-fg-subtle" /> : <CornerDownLeft className="text-fg-subtle size-4" aria-hidden />}
      </div>

      {(text.length > 0 || stream.error !== null) && (
        <div className="border-border/60 max-h-[348px] overflow-y-auto border-t px-5 py-4">
          {stream.error !== null ? (
            <ErrorState message={stream.error} onRetry={stream.dismissError} retryLabel="Dismiss" />
          ) : (
            <div className={stream.isStreaming ? "orbit-caret" : ""}>
              <Markdown content={text} />
            </div>
          )}
          {threadId !== null && !stream.isStreaming && (
            <div className="mt-3 flex justify-end">
              <Button variant="ghost" size="sm" onClick={() => onOpenThread(threadId)} className="text-fg-subtle">
                Open in Orbit <ArrowUpRight />
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
