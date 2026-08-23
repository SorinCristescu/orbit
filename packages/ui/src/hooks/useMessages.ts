"use client";

import { useMutation, usePaginatedQuery } from "convex/react";
import { api } from "@orbit/backend/api";
import type { Doc, Id } from "@orbit/backend/dataModel";

export type Message = Doc<"messages">;

/**
 * PRD §F10: the client holds no state the DB does not have. This subscription
 * IS the sync layer — a batched patch from a generation running on another
 * machine re-renders here with no extra code.
 */
export function useMessages(threadId: Id<"threads"> | null) {
  const result = usePaginatedQuery(
    api.messages.listByThread,
    threadId === null ? "skip" : { threadId },
    { initialNumItems: 50 },
  );
  // The query returns newest-first for pagination; the transcript reads oldest-first.
  return { ...result, results: [...result.results].reverse() };
}

export function useMessageActions() {
  return {
    append: useMutation(api.messages.appendUserMessage),
    stop: useMutation(api.messages.stopGeneration),
    remove: useMutation(api.messages.remove),
  };
}

export function messageText(message: Message): string {
  return message.content
    .filter((block) => block.type === "text")
    .map((block) => (block.type === "text" ? block.text : ""))
    .join("");
}

export function messageThinking(message: Message): string | null {
  const block = message.content.find((b) => b.type === "thinking");
  return block !== undefined && block.type === "thinking" && block.thinking.length > 0
    ? block.thinking
    : null;
}
