"use client";

import { Menu, PanelLeftOpen } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Id } from "@orbit/backend/dataModel";
import type { ModelId } from "@orbit/backend/models";
import { cn } from "./lib/cn";
import { Button } from "./components/ui/Button";
import { Dialog, DialogContent, DialogTitle } from "./components/ui/Dialog";
import { TooltipProvider } from "./components/ui/Tooltip";
import { Composer, type ComposerHandle, type PendingImage } from "./chat/Composer";
import { MessageList } from "./chat/MessageList";
import { ThreadEmptyState } from "./chat/ThreadEmptyState";
import { CommandPalette } from "./palette/CommandPalette";
import { SettingsDialog } from "./settings/SettingsDialog";
import { Sidebar } from "./sidebar/Sidebar";
import { ErrorState } from "./state/ErrorState";
import { Spinner } from "./state/Spinner";
import { useHotkey, MOD_LABEL } from "./hooks/useHotkey";
import { useImageUpload, type ImageBlock } from "./hooks/useImageUpload";
import { useSpeech } from "./hooks/useSpeech";
import { useTranscribe } from "./hooks/useTranscribe";
import { messageText } from "./hooks/useMessages";
import { useMessages, useMessageActions } from "./hooks/useMessages";
import { useSendMessage } from "./hooks/useSendMessage";
import {
  usePinnedThreads,
  useReasoning,
  useThread,
  useThreadActions,
  useThreadList,
  useThreadSearch,
} from "./hooks/useThreads";
import { useCurrentUser, useUpdatePreferences } from "./hooks/useUser";
import { MODELS } from "./chat/ModelPicker";
import { usePlatform } from "./platform/context";
import type { CapturedImage, RecordedAudio } from "./platform/types";

export function AppShell({
  threadId,
  onNavigate,
}: {
  threadId: Id<"threads"> | null;
  onNavigate: (threadId: Id<"threads"> | null) => void;
}) {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [pendingText, setPendingText] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<readonly (PendingImage & { block: ImageBlock })[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const composerRef = useRef<ComposerHandle>(null);

  const user = useCurrentUser();
  const updatePreferences = useUpdatePreferences();
  const threadList = useThreadList();
  const pinned = usePinnedThreads();
  const searchResults = useThreadSearch(searchTerm);
  const thread = useThread(threadId);
  const reasoning = useReasoning(threadId);
  const threadActions = useThreadActions();
  const messages = useMessages(threadId);
  const { stop } = useMessageActions();
  const stream = useSendMessage();
  const upload = useImageUpload();
  const transcribe = useTranscribe();
  const speech = useSpeech();
  const platform = usePlatform();

  const model: ModelId = thread?.model ?? user?.preferences.defaultModel ?? "claude-sonnet-5";

  const newThread = useCallback(async () => {
    const id = await threadActions.create({});
    onNavigate(id);
    setMobileNavOpen(false);
  }, [threadActions, onNavigate]);

  const send = useCallback(
    async (
      text: string,
      images: readonly ImageBlock[] = [],
      source?: "screenshot" | "voice",
      voice?: { audioStorageId: Id<"_storage">; confidence?: number; language?: string },
    ) => {
      let target = threadId;
      if (target === null) {
        target = await threadActions.create({});
        onNavigate(target);
      }
      await stream.send({
        threadId: target,
        text,
        images,
        ...(source === undefined ? {} : { source }),
        ...(voice === undefined ? {} : { voice }),
      });
    },
    [threadId, threadActions, onNavigate, stream],
  );

  /** PRD §5 F6: one transcribe path for the composer mic and the hotkey HUD. */
  const dictate = useCallback(
    async (audio: RecordedAudio, mode: "insert" | "send") => {
      setNotice(null);
      try {
        const t = await transcribe(audio);
        if (t.text.trim().length === 0) return null;
        if (mode === "send") {
          const { text, ...voice } = t;
          await send(text, [], "voice", voice);
        }
        return t.text;
      } catch (error) {
        setNotice(error instanceof Error ? error.message : "Could not transcribe that.");
        return null;
      }
    },
    [transcribe, send],
  );

  useEffect(() => {
    if (platform.dictation === null) return;
    return platform.dictation.onDictation((audio, mode) => {
      void dictate(audio, mode).then((text) => {
        if (mode === "insert" && text !== null) composerRef.current?.insertAtCaret(text);
      });
    });
  }, [platform, dictate]);

  /** PRD §5 F7: ⌘⇧P toggles playback if something is loaded, else reads the last answer. */
  const readAloud = useCallback(() => {
    if (speech.toggle()) return;
    const last = [...messages.results].reverse().find((m) => m.role === "assistant" && m.status === "complete");
    if (last !== undefined) void speech.speak(messageText(last));
  }, [speech, messages.results]);

  useEffect(() => {
    if (platform.onGlobalHotkey === null) return;
    return platform.onGlobalHotkey((action) => {
      if (action === "readAloud") readAloud();
    });
  }, [platform, readAloud]);
  useEffect(() => {
    if (speech.error !== null) setNotice(speech.error);
  }, [speech.error]);

  const sendComposer = useCallback(
    async (text: string) => {
      const blocks = attachments.map((a) => a.block);
      for (const a of attachments) URL.revokeObjectURL(a.previewUrl);
      setAttachments([]);
      await send(text, blocks, blocks.length > 0 ? "screenshot" : undefined);
    },
    [attachments, send],
  );

  /**
   * PRD §5 F4/F5: a capture either goes straight to the model (hotkey) or
   * waits in the composer for context (⌥-held hotkey, or the camera button).
   */
  const ingestCapture = useCallback(
    async (image: CapturedImage, captureOnly: boolean) => {
      setNotice(null);
      try {
        const block = await upload(image);
        if (captureOnly) {
          const previewUrl = URL.createObjectURL(new Blob([image.bytes as BlobPart], { type: image.mimeType }));
          setAttachments((list) => [
            ...list,
            { id: block.storageId, previewUrl, width: block.width, height: block.height, block },
          ]);
        } else {
          await send("", [block], "screenshot");
        }
      } catch (error) {
        setNotice(error instanceof Error ? error.message : "Could not upload the screenshot.");
      }
    },
    [upload, send],
  );

  const capture = useCallback(
    async (kind: "region" | "fullScreen" | "window", captureOnly: boolean) => {
      const image = await platform.capture?.[kind]();
      if (image !== null && image !== undefined) await ingestCapture(image, captureOnly);
    },
    [platform, ingestCapture],
  );

  useEffect(() => {
    if (platform.capture === null) return;
    return platform.capture.onHotkeyCapture((image, { captureOnly }) => void ingestCapture(image, captureOnly));
  }, [platform, ingestCapture]);

  // PRD §6.1 in-window keymap. Global hotkeys need the desktop shell.
  useHotkey({ key: "k", mod: true }, () => setPaletteOpen((o) => !o));
  useHotkey({ key: "n", mod: true }, () => void newThread());
  useHotkey({ key: "\\", mod: true }, () => setSidebarOpen((o) => !o));
  useHotkey({ key: "1", mod: true }, () => void setModel(MODELS[0]?.id));
  useHotkey({ key: "2", mod: true }, () => void setModel(MODELS[1]?.id));
  useHotkey({ key: "3", mod: true }, () => void setModel(MODELS[2]?.id));
  useHotkey({ key: "p", mod: true, shift: true }, readAloud);

  function setModel(next: ModelId | undefined) {
    if (next === undefined || threadId === null) return;
    void threadActions.setModel({ threadId, model: next });
  }

  // PRD §7: Esc unwinds one layer at a time, innermost first.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (stream.isStreaming) {
        stream.cancel();
        if (stream.streamingMessageId !== null) {
          void stop({ messageId: stream.streamingMessageId });
        }
        return;
      }
      if (searchTerm.length > 0) setSearchTerm("");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [stream, stop, searchTerm]);

  const threadActionHandlers = {
    onOpen: (id: Id<"threads">) => {
      onNavigate(id);
      setMobileNavOpen(false);
    },
    onRename: (t: { _id: Id<"threads">; title: string }) => {
      const title = window.prompt("Rename thread", t.title);
      if (title !== null && title.trim().length > 0) {
        void threadActions.rename({ threadId: t._id, title: title.trim() });
      }
    },
    onTogglePin: (t: { _id: Id<"threads">; pinned: boolean }) =>
      void threadActions.setPinned({ threadId: t._id, pinned: !t.pinned }),
    onArchive: (t: { _id: Id<"threads"> }) =>
      void threadActions.setArchived({ threadId: t._id, archived: true }),
    onDelete: (t: { _id: Id<"threads"> }) => {
      void threadActions.remove({ threadId: t._id }).then(() => {
        if (t._id === threadId) onNavigate(null);
      });
    },
  };

  const sidebarProps = {
    threads: threadList.results,
    pinned: pinned ?? [],
    searchResults,
    activeThreadId: threadId,
    isLoading: threadList.status === "LoadingFirstPage",
    actions: threadActionHandlers,
    onNewThread: () => void newThread(),
    onOpenSettings: () => setSettingsOpen(true),
    onSearchChange: setSearchTerm,
    searchTerm,
  };

  return (
    <TooltipProvider>
      <div className="bg-canvas text-fg flex h-dvh w-full overflow-hidden">
        {/* Desktop sidebar. PRD §7: 260px, collapsible. */}
        <div
          className={cn(
            "hidden shrink-0 transition-[width] duration-(--duration-slow) ease-(--ease-orbit) md:block",
            sidebarOpen ? "w-(--spacing-sidebar)" : "w-0",
          )}
        >
          {sidebarOpen && (
            <Sidebar
              {...sidebarProps}
              onCollapse={() => setSidebarOpen(false)}
              className="w-(--spacing-sidebar)"
            />
          )}
        </div>

        {/* PRD §5 F12: under 768px the sidebar becomes a sheet. */}
        <Dialog open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
          <DialogContent
            side="left"
            showClose={false}
            className="p-0 md:hidden"
            aria-describedby={undefined}
          >
            <DialogTitle className="sr-only">Threads</DialogTitle>
            <Sidebar {...sidebarProps} className="h-dvh w-full" />
          </DialogContent>
        </Dialog>

        <main className="flex min-w-0 flex-1 flex-col">
          <header className="border-border/60 flex h-12 shrink-0 items-center gap-1 border-b px-2 sm:px-3">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Open threads"
              className="md:hidden"
              onClick={() => setMobileNavOpen(true)}
            >
              <Menu />
            </Button>
            {!sidebarOpen && (
              <Button
                variant="ghost"
                size="icon"
                aria-label="Show sidebar"
                className="hidden md:inline-flex"
                onClick={() => setSidebarOpen(true)}
              >
                <PanelLeftOpen />
              </Button>
            )}
            <h1 className="text-fg min-w-0 flex-1 truncate text-sm font-medium">
              {thread?.title ?? "New thread"}
            </h1>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setPaletteOpen(true)}
              className="text-fg-subtle"
            >
              <kbd>{MOD_LABEL}K</kbd>
            </Button>
          </header>

          {threadId === null || messages.results.length === 0 ? (
            messages.status === "LoadingFirstPage" && threadId !== null ? (
              <div className="flex flex-1 items-center justify-center">
                <Spinner className="text-fg-subtle" />
              </div>
            ) : (
              <ThreadEmptyState name={user?.name} onPick={(text) => setPendingText(text)} />
            )
          ) : (
            <MessageList
              messages={messages.results}
              streamingMessageId={stream.streamingMessageId}
              liveText={stream.localText}
              liveThinking={stream.localThinking}
              onRetry={() => void send("Please try that again.")}
              onSpeak={(text) => void speech.speak(text)}
              onLoadMore={() => messages.loadMore(30)}
              canLoadMore={messages.status === "CanLoadMore"}
            />
          )}

          {notice !== null && (
            <div className="mx-auto w-full max-w-(--container-content) px-4 pb-2 sm:px-6">
              <ErrorState message={notice} onRetry={() => setNotice(null)} retryLabel="Dismiss" />
            </div>
          )}

          {stream.error !== null && (
            <div className="mx-auto w-full max-w-(--container-content) px-4 pb-2 sm:px-6">
              <ErrorState
                message={stream.error}
                onRetry={() => {
                  stream.dismissError();
                  void send("Please try that again.");
                }}
              />
            </div>
          )}

          <Composer
            ref={composerRef}
            model={model}
            onModelChange={(next) => setModel(next)}
            reasoning={reasoning ?? null}
            onReasoningChange={(next) => {
              if (threadId !== null) void threadActions.setReasoning({ threadId, ...next });
            }}
            skills={[]}
            onRemoveSkill={() => undefined}
            onClearSkills={() => undefined}
            attachments={attachments}
            onRemoveAttachment={(id) =>
              setAttachments((list) => {
                const gone = list.find((a) => a.id === id);
                if (gone !== undefined) URL.revokeObjectURL(gone.previewUrl);
                return list.filter((a) => a.id !== id);
              })
            }
            onCapture={() => void capture("region", true)}
            onDictate={(audio) => dictate(audio, "insert")}
            onSend={(text) => void sendComposer(text)}
            onStop={() => {
              stream.cancel();
              if (stream.streamingMessageId !== null)
                void stop({ messageId: stream.streamingMessageId });
            }}
            isStreaming={stream.isStreaming}
            autoFocus
            key={pendingText ?? "composer"}
          />
        </main>

        <CommandPalette
          open={paletteOpen}
          onOpenChange={setPaletteOpen}
          threads={searchResults ?? threadList.results}
          onSearch={setSearchTerm}
          onOpenThread={(id) => onNavigate(id)}
          onNewThread={() => void newThread()}
          onSetModel={(next) => setModel(next)}
          onOpenSettings={() => setSettingsOpen(true)}
        />

        <SettingsDialog
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          preferences={user?.preferences}
          onSave={async (patch) => {
            await updatePreferences({ patch });
          }}
        />
      </div>
    </TooltipProvider>
  );
}
