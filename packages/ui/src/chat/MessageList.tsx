"use client";

import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Id } from "@orbit/backend/dataModel";
import { cn } from "../lib/cn";
import type { Message } from "../hooks/useMessages";
import { AssistantMessage } from "./AssistantMessage";
import { UserMessage } from "./UserMessage";
import { Button } from "../components/ui/Button";

const BOTTOM_THRESHOLD_PX = 64;

export function MessageList({
  messages,
  streamingMessageId,
  liveText,
  liveThinking,
  onRetry,
  onSpeak,
  onAcceptMemory,
  onDismissMemory,
  onLoadMore,
  canLoadMore,
}: {
  messages: Message[];
  streamingMessageId: Id<"messages"> | null;
  liveText: string;
  liveThinking: string;
  onRetry: () => void;
  onSpeak: (text: string) => void;
  onAcceptMemory: (message: Message) => void;
  onDismissMemory: (message: Message) => void;
  onLoadMore: () => void;
  canLoadMore: boolean;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  // Not state: it must not trigger a render, and it is read inside scroll
  // handlers that would otherwise close over a stale value.
  const stickToBottom = useRef(true);
  const [showJump, setShowJump] = useState(false);

  const virtualizer = useVirtualizer({
    count: messages.length,
    getScrollElement: () => scrollRef.current,
    // A first guess only; measureElement corrects it per item.
    estimateSize: () => 120,
    overscan: 6,
    getItemKey: (index) => messages[index]?._id ?? index,
  });

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    const el = scrollRef.current;
    if (el === null) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
  }, []);

  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (el === null) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    // PRD §7: the auto-scroll yields the moment the user scrolls up.
    stickToBottom.current = distance < BOTTOM_THRESHOLD_PX;
    setShowJump(!stickToBottom.current && messages.length > 0);

    if (el.scrollTop < 200 && canLoadMore) onLoadMore();
  }, [canLoadMore, onLoadMore, messages.length]);

  // Layout effect, not effect: scrolling after paint shows a visible jump.
  useLayoutEffect(() => {
    if (stickToBottom.current) scrollToBottom("auto");
  }, [messages.length, scrollToBottom]);

  useEffect(() => {
    if (stickToBottom.current && liveText.length > 0) scrollToBottom("auto");
  }, [liveText, scrollToBottom]);

  const items = virtualizer.getVirtualItems();

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="h-full overflow-y-auto overscroll-contain"
      >
        <div
          className="mx-auto w-full max-w-(--container-content) px-4 sm:px-6"
          style={{ height: virtualizer.getTotalSize(), position: "relative" }}
        >
          {items.map((item) => {
            const message = messages[item.index];
            if (message === undefined) return null;
            const isLive = message._id === streamingMessageId;
            return (
              <div
                key={item.key}
                data-index={item.index}
                ref={virtualizer.measureElement}
                className="absolute top-0 left-0 w-full px-4 sm:px-6"
                style={{ transform: `translateY(${item.start}px)`, left: 0 }}
              >
                {message.role === "user" ? (
                  <UserMessage message={message} />
                ) : (
                  <AssistantMessage
                    message={message}
                    {...(isLive ? { liveText, liveThinking } : {})}
                    onRetry={onRetry}
                    onSpeak={onSpeak}
                    onAcceptMemory={onAcceptMemory}
                    onDismissMemory={onDismissMemory}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div
        className={cn(
          "pointer-events-none absolute inset-x-0 bottom-3 flex justify-center transition-opacity duration-(--duration-base) ease-(--ease-orbit)",
          showJump ? "opacity-100" : "opacity-0",
        )}
      >
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            stickToBottom.current = true;
            scrollToBottom();
          }}
          tabIndex={showJump ? 0 : -1}
          className="bg-raised pointer-events-auto shadow-(--shadow-raised)"
        >
          <ArrowDown />
          Jump to latest
        </Button>
      </div>
    </div>
  );
}
