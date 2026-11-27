"use client";

import { useCallback, useRef, useState } from "react";
import type { Id } from "@orbit/backend/dataModel";
import type { ModelId } from "@orbit/backend/models";
import { useOrbitConfig } from "../platform/context";
import type { ImageBlock } from "./useImageUpload";
import { useMessageActions } from "./useMessages";

export interface SendOptions {
  readonly threadId: Id<"threads">;
  readonly text: string;
  /** Already uploaded (see useImageUpload). A message may be images alone. */
  readonly images?: readonly ImageBlock[];
  readonly source?: "keyboard" | "voice" | "screenshot" | "mobile" | "overheard";
  /**
   * The listening assistant's context for an overheard question. Present only
   * there; it also moves the answer onto its own rate-limit budget.
   */
  readonly conversationExcerpt?: string;
  readonly modelOverride?: ModelId;
  /** PRD §5 F6: the raw clip is kept so a transcript can be re-run later. */
  readonly voice?: {
    readonly audioStorageId: Id<"_storage">;
    readonly confidence?: number;
    readonly language?: string;
  };
}

interface StreamState {
  readonly isStreaming: boolean;
  /** Live SSE text for the originating client only (PRD §3.2 path 1). */
  readonly localText: string;
  readonly localThinking: string;
  readonly streamingMessageId: Id<"messages"> | null;
  readonly error: string | null;
}

const IDLE: StreamState = {
  isStreaming: false,
  localText: "",
  localThinking: "",
  streamingMessageId: null,
  error: null,
};

/**
 * PRD §3.2, the client half of the dual path.
 *
 * The originating client reads the SSE stream for token-level smoothness.
 * Every *other* device re-renders from its reactive subscription at ~4Hz.
 * On `done` the local buffer is dropped and the DB row takes over — rendering
 * both at once would double the text, so the handoff is explicit.
 */
export function useSendMessage() {
  const config = useOrbitConfig();
  const { append } = useMessageActions();
  const [state, setState] = useState<StreamState>(IDLE);
  const abortRef = useRef<AbortController | null>(null);

  const send = useCallback(
    async ({ threadId, text, images = [], source = "keyboard", modelOverride, voice, conversationExcerpt }: SendOptions) => {
      const trimmed = text.trim();
      if (trimmed.length === 0 && images.length === 0) return;

      setState({ ...IDLE, isStreaming: true });
      await append({
        threadId,
        content: [...images, ...(trimmed.length > 0 ? [{ type: "text" as const, text: trimmed }] : [])],
        source,
        ...(conversationExcerpt === undefined ? {} : { conversationExcerpt }),
        ...(voice === undefined
          ? {}
          : {
              audioStorageId: voice.audioStorageId,
              ...(voice.confidence === undefined ? {} : { transcriptConfidence: voice.confidence }),
              ...(voice.language === undefined ? {} : { detectedLanguage: voice.language }),
            }),
      });

      const token = await config.getAuthToken();
      if (token === null) {
        setState({ ...IDLE, error: "Your session expired. Sign in again." });
        return;
      }

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const response = await fetch(`${config.convexSiteUrl}/stream`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            threadId,
            ...(modelOverride === undefined ? {} : { modelOverride }),
            ...(conversationExcerpt === undefined ? {} : { purpose: "overheard" }),
          }),
          signal: controller.signal,
        });

        if (!response.ok || response.body === null) {
          const detail = (await response.json().catch(() => null)) as { message?: string } | null;
          setState({
            ...IDLE,
            error: detail?.message ?? "The assistant could not be reached. Try again.",
          });
          return;
        }

        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = "";
        let text_ = "";
        let thinking = "";

        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += value;

          let boundary = buffer.indexOf("\n\n");
          while (boundary !== -1) {
            const frame = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            boundary = buffer.indexOf("\n\n");

            const line = frame.split("\n").find((l) => l.startsWith("data:"));
            if (line === undefined) continue;
            const event = JSON.parse(line.slice(5).trim()) as {
              type: string;
              text?: string;
              message?: string;
              messageId?: Id<"messages">;
            };

            if (event.type === "start" && event.messageId !== undefined) {
              setState((s) => ({ ...s, streamingMessageId: event.messageId ?? null }));
            } else if (event.type === "delta" && event.text !== undefined) {
              text_ += event.text;
              setState((s) => ({ ...s, localText: text_ }));
            } else if (event.type === "thinking" && event.text !== undefined) {
              thinking += event.text;
              setState((s) => ({ ...s, localThinking: thinking }));
            } else if (event.type === "error") {
              setState({
                ...IDLE,
                error: event.message ?? "The assistant could not finish that answer.",
              });
              return;
            }
          }
        }
        // Handoff: the DB row is now complete and authoritative.
        setState(IDLE);
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          setState(IDLE);
          return;
        }
        setState({
          ...IDLE,
          error: "Lost connection while answering. The answer may still be saving.",
        });
      } finally {
        abortRef.current = null;
      }
    },
    [append, config],
  );

  const cancel = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const dismissError = useCallback(() => {
    setState((s) => ({ ...s, error: null }));
  }, []);

  return { ...state, send, cancel, dismissError };
}
