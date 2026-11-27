"use client";

import { AppWindow, Camera, Ear, MessageSquareText, Monitor, Send, Square, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from "react";
import type { Id } from "@orbit/backend/dataModel";
import { cn } from "../lib/cn";
import { Button } from "../components/ui/Button";
import { Tooltip } from "../components/ui/Tooltip";
import { Spinner } from "../state/Spinner";
import { ErrorState } from "../state/ErrorState";
import { MessageList } from "../chat/MessageList";
import { useMessages, type Message } from "../hooks/useMessages";
import { useSendMessage } from "../hooks/useSendMessage";
import { useImageUpload } from "../hooks/useImageUpload";
import { useThreadActions } from "../hooks/useThreads";
import { usePlatform } from "../platform/context";
import type { CapturedImage } from "../platform/types";
import { useListenSession, type OverheardQuestion } from "./useListenSession";

const CONSENT_KEY = "orbit.listen.consentNoted";

/**
 * The listening assistant: a screen of its own. It listens to the microphone
 * (you) and the system audio (the other person on a call), answers the
 * questions you are asked into a thread of its own, and keeps listening.
 *
 * It shares nothing with the chat screen's state — its own stream, its own
 * thread, its own capture list — so the chat, the composer and dictation
 * behave exactly as they do without it.
 */
export function ListenView({
  hidden,
  captureRoute,
  onActiveChange,
  onOpenThread,
  onAcceptMemory,
  onDismissMemory,
}: {
  /** Kept mounted while listening so moving to a chat does not end the session. */
  hidden: boolean;
  /** Set while listening: the shell sends hotkey screenshots here instead of to the chat. */
  captureRoute: MutableRefObject<((image: CapturedImage) => void) | null>;
  onActiveChange: (active: boolean) => void;
  onOpenThread: (threadId: Id<"threads">) => void;
  onAcceptMemory: (message: Message) => void;
  onDismissMemory: (message: Message) => void;
}) {
  const platform = usePlatform();
  const threads = useThreadActions();
  const stream = useSendMessage();
  const upload = useImageUpload();
  const [threadId, setThreadId] = useState<Id<"threads"> | null>(null);
  const threadRef = useRef<Id<"threads"> | null>(null);
  const messages = useMessages(threadId);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [consentNoted, setConsentNoted] = useState(() => {
    try {
      return window.localStorage.getItem(CONSENT_KEY) === "1";
    } catch {
      return false;
    }
  });

  const ensureThread = useCallback(async (): Promise<Id<"threads">> => {
    if (threadRef.current !== null) return threadRef.current;
    const stamp = new Date().toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
    const id = await threads.create({ title: `Conversation — ${stamp}` });
    threadRef.current = id;
    setThreadId(id);
    return id;
  }, [threads]);

  const sendRef = useRef(stream.send);
  sendRef.current = stream.send;
  const onQuestion = useCallback(
    async (q: OverheardQuestion) => {
      const id = await ensureThread();
      await sendRef.current({
        threadId: id,
        text: q.question,
        images: q.images,
        source: "overheard",
        conversationExcerpt: q.excerpt,
      });
    },
    [ensureThread],
  );

  const listen = useListenSession({ onQuestion });
  const active = listen.status === "listening" || listen.status === "starting";

  useEffect(() => onActiveChange(active), [active, onActiveChange]);

  const addCapture = useCallback(
    async (image: CapturedImage) => {
      setCaptureError(null);
      try {
        const block = await upload(image);
        const previewUrl = URL.createObjectURL(new Blob([image.bytes as BlobPart], { type: image.mimeType }));
        listen.addShot({ id: block.storageId, previewUrl, block });
      } catch (error) {
        setCaptureError(error instanceof Error ? error.message : "Could not upload the screenshot.");
      }
    },
    [upload, listen.addShot],
  );

  useEffect(() => {
    captureRoute.current = active ? (image) => void addCapture(image) : null;
    return () => {
      captureRoute.current = null;
    };
  }, [active, addCapture, captureRoute]);

  const capture = async (kind: "region" | "fullScreen" | "window") => {
    const image = await platform.capture?.[kind]();
    if (image !== null && image !== undefined) await addCapture(image);
  };

  const start = async () => {
    if (!consentNoted) {
      setConsentNoted(true);
      try {
        window.localStorage.setItem(CONSENT_KEY, "1");
      } catch {
        // Only means the note shows again next time.
      }
    }
    await ensureThread();
    await listen.start();
  };

  // Follow the conversation as it grows, unless the reader scrolled up.
  const transcriptRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useLayoutEffect(() => {
    const el = transcriptRef.current;
    if (el !== null && stick.current) el.scrollTop = el.scrollHeight;
  }, [listen.utterances.length, listen.partials.me, listen.partials.them, listen.shots.length]);

  if (!listen.available) {
    return (
      <div className={cn("flex min-h-0 flex-1 items-center justify-center p-6", hidden && "hidden")}>
        <p className="text-fg-muted max-w-sm text-center text-sm">
          Listening to a conversation needs the desktop app: only it can hear the other side of a call.
        </p>
      </div>
    );
  }

  const statusText =
    listen.status === "starting"
      ? "Starting…"
      : listen.status !== "listening"
        ? "Not listening"
        : listen.activity === "answering"
          ? "Answering…"
          : listen.activity === "detecting"
            ? "Heard something — checking…"
            : "Listening";

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", hidden && "hidden")}>
      <header className="border-border/60 flex h-11 shrink-0 items-center gap-2 border-b px-4 sm:px-6">
        <h1 className="text-fg flex-1 text-sm font-medium">Listen</h1>
        <span className="text-fg-subtle flex items-center gap-1.5 text-xs" aria-live="polite">
          {listen.status === "listening" && <span className="bg-danger size-1.5 animate-pulse rounded-full" />}
          {(listen.status === "starting" || listen.activity !== "idle") && <Spinner className="size-3" />}
          {statusText}
        </span>
        {threadId !== null && (
          <Tooltip content="Open this conversation's thread">
            <Button variant="ghost" size="iconSm" aria-label="Open thread" onClick={() => onOpenThread(threadId)}>
              <MessageSquareText />
            </Button>
          </Tooltip>
        )}
        {active ? (
          <Button variant="outline" size="sm" onClick={listen.stop}>
            <Square className="size-3.5" />
            Stop
          </Button>
        ) : (
          <Button variant="primary" size="sm" onClick={() => void start()}>
            <Ear className="size-3.5" />
            Start listening
          </Button>
        )}
      </header>

      {!consentNoted && !active && (
        <p className="text-fg-muted border-border/60 border-b px-4 py-2 text-xs sm:px-6">
          Orbit transcribes everything it hears while listening. Let the people you talk to know.
        </p>
      )}
      {listen.error !== null && (
        <div className="px-4 pt-3 sm:px-6">
          <ErrorState message={listen.error} onRetry={() => void start()} />
        </div>
      )}
      {(listen.warning ?? captureError ?? stream.error) !== null && (
        <div className="text-fg-muted border-border/60 flex items-start gap-2 border-b px-4 py-2 text-xs sm:px-6">
          <span className="flex-1">{listen.warning ?? captureError ?? stream.error}</span>
          <Button
            variant="ghost"
            size="iconSm"
            aria-label="Dismiss"
            onClick={() => {
              listen.dismissWarning();
              setCaptureError(null);
              stream.dismissError();
            }}
          >
            <X />
          </Button>
        </div>
      )}

      <div className="grid min-h-0 flex-1 grid-rows-2 md:grid-cols-2 md:grid-rows-1">
        <section className="border-border/60 flex min-h-0 flex-col border-b md:border-r md:border-b-0">
          <div className="text-fg-subtle flex items-center gap-3 px-4 pt-3 pb-1 text-xs sm:px-6">
            <span className="flex-1 font-medium">Conversation</span>
            <Level label="You" value={listen.levels.me} />
            <Level label="Them" value={listen.levels.them} />
          </div>
          <div
            ref={transcriptRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
            }}
            className="min-h-0 flex-1 space-y-2 overflow-y-auto px-4 py-2 text-sm sm:px-6"
          >
            {listen.utterances.length === 0 && listen.partials.me === "" && listen.partials.them === "" && (
              <p className="text-fg-subtle pt-6 text-center text-sm">
                {active
                  ? "Listening. When the other person asks you something, the answer appears alongside."
                  : "Start listening before the conversation. Use headphones on a call, so your microphone does not hear the other side twice."}
              </p>
            )}
            {listen.utterances.map((u) => (
              <Line key={u.id} speaker={u.speaker} text={u.text} />
            ))}
            {listen.partials.them !== "" && <Line speaker="them" text={listen.partials.them} live />}
            {listen.partials.me !== "" && <Line speaker="me" text={listen.partials.me} live />}
          </div>
          {listen.shots.length > 0 && (
            <div className="flex flex-wrap gap-2 px-4 pb-2 sm:px-6">
              {listen.shots.map((shot) => (
                <div key={shot.id} className="group relative">
                  <img src={shot.previewUrl} alt="Screenshot waiting for the next question" className="border-border h-14 w-auto rounded-md border object-cover" />
                  <Button
                    variant="outline"
                    size="iconSm"
                    aria-label="Remove screenshot"
                    className="bg-raised absolute -top-2 -right-2 size-5 rounded-full"
                    onClick={() => listen.removeShot(shot.id)}
                  >
                    <X className="size-3" />
                  </Button>
                </div>
              ))}
              <span className="text-fg-subtle self-center text-xs">Goes with the next question.</span>
            </div>
          )}
          <div className="border-border/60 flex items-center gap-0.5 border-t px-2 py-2 sm:px-4">
            {platform.capture !== null && (
              <>
                <Tooltip content="Screenshot a region, for the next question">
                  <Button variant="ghost" size="iconSm" aria-label="Screenshot a region" onClick={() => void capture("region")}>
                    <Camera />
                  </Button>
                </Tooltip>
                <Tooltip content="Screenshot a window">
                  <Button variant="ghost" size="iconSm" aria-label="Screenshot a window" onClick={() => void capture("window")}>
                    <AppWindow />
                  </Button>
                </Tooltip>
                <Tooltip content="Screenshot the screen">
                  <Button variant="ghost" size="iconSm" aria-label="Screenshot the screen" onClick={() => void capture("fullScreen")}>
                    <Monitor />
                  </Button>
                </Tooltip>
              </>
            )}
            <span className="flex-1" />
            <Tooltip content="Answer what was just said, without waiting">
              <Button
                variant="outline"
                size="sm"
                disabled={!active || (listen.utterances.every((u) => u.speaker !== "them") && listen.shots.length === 0)}
                onClick={listen.askNow}
              >
                <Send className="size-3.5" />
                Ask now
              </Button>
            </Tooltip>
          </div>
        </section>

        <section className="flex min-h-0 flex-col">
          {threadId === null || messages.results.length === 0 ? (
            <p className="text-fg-subtle m-auto max-w-xs p-6 text-center text-sm">
              Questions you are asked, and their answers, appear here.
            </p>
          ) : (
            <MessageList
              messages={messages.results}
              streamingMessageId={stream.streamingMessageId}
              liveText={stream.localText}
              liveThinking={stream.localThinking}
              // Retrying would answer the thread's newest turn again, which a live
              // conversation has already moved past; "Ask now" is the retry here.
              onRetry={() => undefined}
              // Never read aloud while listening: the microphone would hear it.
              onSpeak={() => undefined}
              onAcceptMemory={onAcceptMemory}
              onDismissMemory={onDismissMemory}
              onLoadMore={() => messages.loadMore(30)}
              canLoadMore={messages.status === "CanLoadMore"}
            />
          )}
        </section>
      </div>
    </div>
  );
}

function Line({ speaker, text, live = false }: { speaker: "me" | "them"; text: string; live?: boolean }) {
  return (
    <p className={cn("leading-relaxed", live && "text-fg-muted italic")}>
      <span className={cn("mr-1.5 text-xs font-medium", speaker === "them" ? "text-accent" : "text-fg-subtle")}>
        {speaker === "them" ? "Them" : "You"}
      </span>
      <span className="text-fg">{text}</span>
    </p>
  );
}

function Level({ label, value }: { label: string; value: number }) {
  return (
    <span className="flex items-center gap-1" aria-hidden>
      {label}
      <span className="bg-border relative h-1 w-8 overflow-hidden rounded-full">
        <span className="bg-accent absolute inset-y-0 left-0 transition-[width] duration-150" style={{ width: `${Math.round(value * 100)}%` }} />
      </span>
    </span>
  );
}
