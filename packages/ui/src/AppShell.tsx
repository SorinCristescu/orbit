"use client";

import { EyeOff, Menu, PanelLeftOpen, PauseCircle, Sparkles, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Id } from "@orbit/backend/dataModel";
import type { ModelId } from "@orbit/backend/models";
import { defaultReasoningFor } from "@orbit/backend/reasoning";
import { useMutation } from "convex/react";
import { api } from "@orbit/backend/api";
import type { AnswerLanguage } from "@orbit/backend/languages";
import { reconcileHotkeys } from "@orbit/backend/defaults";
import type { RetrievalMode } from "./chat/RetrievalPicker";
import type { ToolId } from "./chat/ToolsPicker";
import { cn } from "./lib/cn";
import { Button } from "./components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./components/ui/Dialog";
import { TooltipProvider } from "./components/ui/Tooltip";
import { Composer, type ComposerHandle, type PendingImage } from "./chat/Composer";
import { MessageList } from "./chat/MessageList";
import { ThreadEmptyState } from "./chat/ThreadEmptyState";
import { CommandPalette } from "./palette/CommandPalette";
import { SettingsDialog } from "./settings/SettingsDialog";
import { SkillsView } from "./skills/SkillsView";
import { KnowledgeView } from "./knowledge/KnowledgeView";
import { ListenView } from "./listen/ListenView";
import { HotkeyOnboarding } from "./settings/HotkeyOnboarding";
import { Sidebar } from "./sidebar/Sidebar";
import { ErrorState } from "./state/ErrorState";
import { Spinner } from "./state/Spinner";
import { useHotkey, MOD_LABEL } from "./hooks/useHotkey";
import { useImageUpload, type ImageBlock } from "./hooks/useImageUpload";
import { useReadAloudPreference, useSpeech } from "./hooks/useSpeech";
import { useTheme } from "./hooks/useTheme";
import { useTranscribe } from "./hooks/useTranscribe";
import { useCapture } from "./hooks/useCapture";
import { useDeviceId } from "./hooks/useDeviceId";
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
import { useSkillActions, useSkills } from "./hooks/useSkills";
import { useMemoryActions, useMemories } from "./hooks/useMemories";
import type { Message } from "./hooks/useMessages";
import { MODELS } from "./chat/ModelPicker";
import { useOrbitConfig, usePlatform } from "./platform/context";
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
  // Local view state, not a route: the desktop renderer has no router, so this
  // is the only shape that works identically in both shells.
  const [view, setView] = useState<"chat" | "skills" | "knowledge" | "listen">("chat");
  // The listening assistant stays mounted once opened, so moving to a chat
  // while it listens does not end the session. Desktop only.
  const [listenMounted, setListenMounted] = useState(false);
  const [listening, setListening] = useState(false);
  /** Set by ListenView while it listens: hotkey screenshots go to it, not the chat. */
  const listenCapture = useRef<((image: CapturedImage) => void) | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  // Skills chosen before a thread exists. A thread row is only worth creating
  // once there is a message to put in it, so intent is held here until send.
  const [pendingSkillIds, setPendingSkillIds] = useState<readonly Id<"skills">[]>([]);
  const [pendingModel, setPendingModel] = useState<ModelId | null>(null);
  const [pendingThinking, setPendingThinking] = useState<"off" | "adaptive" | null>(null);
  const [pendingEffort, setPendingEffort] = useState<
    "low" | "medium" | "high" | "xhigh" | "max" | null
  >(null);
  const [pendingLanguage, setPendingLanguage] = useState<AnswerLanguage | null>(null);
  const [pendingRetrieval, setPendingRetrieval] = useState<RetrievalMode | null>(null);
  const [pendingTools, setPendingTools] = useState<ToolId[] | null>(null);
  const [attachments, setAttachments] = useState<readonly (PendingImage & { block: ImageBlock })[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const composerRef = useRef<ComposerHandle>(null);

  const user = useCurrentUser();
  /**
   * The composer before a thread exists, kept on the user document so it
   * reaches every device. Per-thread drafts live on the thread; this is the one
   * that has nowhere else to go, and creating a thread to hold it would put an
   * empty row in the sidebar the moment anyone starts dictating.
   */
  const setPendingDraft = useMutation(api.users.setPendingDraft);
  const pendingText = user?.pendingDraft ?? null;

  const updatePreferences = useUpdatePreferences();
  const threadList = useThreadList();
  const pinned = usePinnedThreads();
  const searchResults = useThreadSearch(searchTerm);
  const thread = useThread(threadId);
  // Thread can vanish out from under us — deleted from another device while open here.
  // `thread` goes null (not undefined/loading) once that sync lands; leave before the
  // messages query below re-runs against a now-nonexistent thread and throws.
  const threadGone = threadId !== null && thread === null;
  const reasoning = useReasoning(threadId);
  const threadActions = useThreadActions();
  const messages = useMessages(threadGone ? null : threadId);
  const { stop } = useMessageActions();
  const stream = useSendMessage();
  const upload = useImageUpload();
  const transcribe = useTranscribe();
  const deviceId = useDeviceId();

  const speech = useSpeech();
  const readAloudPref = useReadAloudPreference();
  useTheme(user?.preferences.theme);
  const platform = usePlatform();

  /**
   * The two captures, and who is doing them.
   *
   * `capture.set` publishes to the user document, so every other device shows a
   * dot while this one holds the microphone. Starting either mode stops the
   * other — they are exclusive by construction, not by discipline.
   */
  const captureSync = useCapture(deviceId, user?.capture);
  /**
   * Loopback capture, as a plain stream.
   *
   * The recorder does the rest — the same recorder the microphone uses, so
   * both modes share one upload, one transcription, one diacritics pass.
   */
  const loopbackStream = useCallback(async (): Promise<MediaStream> => {
    if (platform.systemAudio === null) throw new Error("System audio needs the desktop app.");
    if (!(await platform.systemAudio.ensurePermission())) {
      throw new Error("Screen Recording permission is needed, then a relaunch.");
    }
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
    // The video track exists only because getDisplayMedia demands one; keeping
    // it lit would show a screen-recording indicator for audio we never watch.
    stream.getVideoTracks().forEach((track) => {
      if (track.readyState === "live") track.stop();
    });
    return stream;
  }, [platform]);
  const orbitConfig = useOrbitConfig();
  const skills = useSkills();
  const skillActions = useSkillActions();
  const memories = useMemories();
  const memoryActions = useMemoryActions();
  const skillFile = useRef<HTMLInputElement>(null);

  const model: ModelId =
    thread?.model ?? pendingModel ?? user?.preferences.defaultModel ?? "claude-sonnet-5";

  /**
   * Before the thread exists there is nothing to read these from, but they are
   * exactly the settings you want to pick *before* the first message. They are
   * resolved locally here and written at creation time by `send`.
   */
  const effectiveReasoning =
    threadId === null
      ? (() => {
          const fallback = defaultReasoningFor(model);
          return {
            thinking: pendingThinking ?? fallback.thinking,
            effort: pendingEffort ?? fallback.effort,
            isDefault: pendingThinking === null && pendingEffort === null,
          };
        })()
      : (reasoning ?? null);
  const effectiveLanguage: AnswerLanguage =
    threadId === null ? (pendingLanguage ?? "auto") : (thread?.answerLanguage ?? "auto");
  const effectiveRetrieval: RetrievalMode =
    threadId === null ? (pendingRetrieval ?? "auto") : (thread?.retrieval ?? "auto");
  /**
   * Before a thread exists the picker shows what the chosen skills would give
   * it, so turning on a skill visibly turns on its tools rather than leaving
   * the row looking empty until the first message.
   */
  const skillTools: ToolId[] = [
    ...new Set(
      (threadId === null ? pendingSkillIds : (thread?.activeSkillIds ?? []))
        .flatMap((id) => skills?.find((s) => s._id === id)?.tools ?? []),
    ),
  ];
  const effectiveTools: readonly ToolId[] =
    threadId === null ? (pendingTools ?? skillTools) : (thread?.tools ?? skillTools);

  /**
   * Deliberately creates nothing: an empty row would show up in the sidebar and
   * on every other device before it holds a single message. The thread is
   * created by `send`, which is the first moment it has content to justify it.
   */
  const newThread = useCallback(() => {
    onNavigate(null);
    setView("chat");
    void setPendingDraft({ draft: "" });
    setPendingSkillIds([]);
    setMobileNavOpen(false);
  }, [onNavigate]);

  const send = useCallback(
    async (
      text: string,
      images: readonly ImageBlock[] = [],
      source?: "screenshot" | "voice",
      voice?: { audioStorageId: Id<"_storage">; confidence?: number; language?: string },
    ) => {
      let target = threadId;
      if (target === null) {
        const preferred = pendingSkillIds
          .map((id) => skills?.find((s) => s._id === id)?.preferredModel)
          .find((m) => m !== undefined);
        target = await threadActions.create({
          ...(pendingSkillIds.length === 0 ? {} : { activeSkillIds: [...pendingSkillIds] }),
          // An explicit pick beats the skill's preferred model.
          ...(pendingModel !== null
            ? { model: pendingModel }
            : preferred === undefined
              ? {}
              : { model: preferred }),
          ...(pendingThinking === null ? {} : { thinking: pendingThinking }),
          ...(pendingEffort === null ? {} : { effort: pendingEffort }),
          ...(pendingLanguage === null ? {} : { answerLanguage: pendingLanguage }),
          ...(pendingRetrieval === null ? {} : { retrieval: pendingRetrieval }),
          ...(pendingTools === null ? {} : { tools: pendingTools }),
        });
        setPendingSkillIds([]);
        setPendingModel(null);
        setPendingThinking(null);
        setPendingEffort(null);
        setPendingLanguage(null);
        setPendingRetrieval(null);
        setPendingTools(null);
        // The draft has a thread of its own now; leaving it here would make it
        // reappear on the next empty screen, on every device.
        void setPendingDraft({ draft: "" });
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
    [threadId, threadActions, onNavigate, stream, pendingSkillIds, skills, pendingModel, pendingThinking, pendingEffort, pendingLanguage, pendingRetrieval, pendingTools, setPendingDraft],
  );



  /**
   * PRD §5 F6: the web composer's transcribe path (and system audio on
   * desktop). Desktop microphone dictation runs in the shell instead.
   */
  const dictate = useCallback(
    async (audio: RecordedAudio) => {
      setNotice(null);
      try {
        const t = await transcribe(audio);
        if (t.text.trim().length === 0) return null;
        return t.text;
      } catch (error) {
        setNotice(error instanceof Error ? error.message : "Could not transcribe that.");
        return null;
      }
    },
    [transcribe],
  );

  useEffect(() => {
    if (threadGone) onNavigate(null);
  }, [threadGone, onNavigate]);

  // Opening an existing thread drops a selection made on the empty screen,
  // which otherwise reappears as chips belonging to the wrong conversation.
  useEffect(() => {
    if (threadId === null) return;
    setPendingSkillIds([]);
    setPendingModel(null);
    setPendingThinking(null);
    setPendingEffort(null);
    setPendingLanguage(null);
  }, [threadId]);


  // PRD §5 F8: chips are the thread's activeSkillIds resolved against the list —
  // or, before the thread exists, the pending selection.
  const activeSkillIds = threadId === null ? pendingSkillIds : (thread?.activeSkillIds ?? []);
  const activeSkills = activeSkillIds
    .map((id) => skills?.find((s) => s._id === id))
    .filter((s): s is NonNullable<typeof s> => s !== undefined)
    .map((s) => ({ id: s._id, name: s.slug }));

  const setActiveSkills = useCallback(
    (ids: readonly Id<"skills">[]) => {
      if (threadId === null) setPendingSkillIds(ids);
      else void threadActions.setActiveSkills({ threadId, skillIds: [...ids] });
    },
    [threadId, threadActions],
  );

  /**
   * One activation path for both `/slug` and the empty-state buttons. With no
   * thread, the skill is set at creation rather than patched in afterwards —
   * a create-then-configure pair renders once with the thread unscoped.
   */
  const runSkill = useCallback(
    (skillId: Id<"skills">) => {
      const skill = skills?.find((s) => s._id === skillId);
      if (skill === undefined) return;
      // Picking a skill is intent, not content: with no thread yet it is held
      // locally and applied at creation time, so the row still costs a message.
      if (!activeSkillIds.includes(skill._id)) setActiveSkills([...activeSkillIds, skill._id]);
    },
    [skills, activeSkillIds, setActiveSkills],
  );

  const onSlashCommand = useCallback(
    (command: string): boolean => {
      const skill = skills?.find((s) => s.slug === command && s.enabled);
      if (skill === undefined) return false;
      runSkill(skill._id);
      return true;
    },
    [skills, runSkill],
  );

  /**
   * A disabled skill contributes nothing to the prompt (lib/context.ts filters
   * on `enabled`), so a button for one would be a silent no-op. Filter here.
   */
  // The drawer of everything the buttons do not already cover.
  const pickableSkills = (skills ?? [])
    .filter((s) => s.enabled && s.buttonLabel === undefined)
    .map((s) => ({ id: s._id as string, name: s.name, slug: s.slug, description: s.description }));

  // Active button-skills, so the picker's count and list match the thread.
  const pinnedActiveSkills = (skills ?? [])
    .filter((s) => s.buttonLabel !== undefined && activeSkillIds.includes(s._id))
    .map((s) => ({ id: s._id as string, name: s.name, slug: s.slug, description: s.description }));

  const toggleSkill = useCallback(
    (id: string) => {
      const skillId = id as Id<"skills">;
      setActiveSkills(
        activeSkillIds.includes(skillId)
          ? activeSkillIds.filter((s) => s !== skillId)
          : [...activeSkillIds, skillId],
      );
    },
    [activeSkillIds, setActiveSkills],
  );

  const skillButtons = (skills ?? [])
    .filter((s) => s.enabled && s.buttonLabel !== undefined)
    .slice(0, 4)
    .map((s) => ({ id: s._id as string, label: s.buttonLabel ?? s.name }));

  const uploadSkill = useCallback(
    async (text: string): Promise<string | null> => {
      try {
        await skillActions.upload({ text });
        return null;
      } catch (error) {
        const data = (error as { data?: { message?: string } }).data;
        return data?.message ?? "Could not upload that skill.";
      }
    },
    [skillActions],
  );

  const acceptMemory = useCallback(
    (message: Message) => {
      if (message.proposedMemory === undefined) return;
      void memoryActions
        .remember({ text: message.proposedMemory, sourceThreadId: message.threadId })
        .then(() => memoryActions.dismissProposal({ messageId: message._id }))
        .catch((error: unknown) => setNotice(error instanceof Error ? error.message : "Could not save that memory."));
    },
    [memoryActions],
  );

  /** PRD §5 F3 AC2: ⌥↵ accepts the newest pending proposal, nothing else writes memory. */
  useHotkey({ key: "Enter", alt: true }, () => {
    const pending = [...messages.results].reverse().find((m) => m.proposedMemory !== undefined);
    if (pending !== undefined) acceptMemory(pending);
  });
  useHotkey({ key: "u", mod: true, shift: true }, () => skillFile.current?.click());

  const paused = user?.preferences.paused === true;
  const togglePause = useCallback(() => {
    if (user === undefined || user === null) return;
    void updatePreferences({ patch: { ...user.preferences, paused: !paused } });
  }, [user, paused, updatePreferences]);
  const toggleIncognito = useCallback(() => {
    if (threadId === null || thread === undefined || thread === null) return;
    void threadActions.setIncognito({ threadId, incognito: thread.incognito !== true });
  }, [threadId, thread, threadActions]);

  // PLAN task 40: first desktop run decides who owns ⌘⇧3/4.
  const needsHotkeyChoice =
    platform.kind === "desktop" && user !== undefined && user !== null && user.preferences.hotkeysAcknowledgedAt === undefined;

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
      if (action === "dictate") {
        setView("chat");
        composerRef.current?.toggleDictation();
      }
      if (action === "systemAudio") {
        setView("chat");
        composerRef.current?.toggleSystemAudio();
      }
    });
  }, [platform, readAloud]);
  useEffect(() => {
    if (speech.error !== null) setNotice(speech.error);
  }, [speech.error]);

  // Read-aloud would be picked up by the microphone and talked over: a
  // dictation starting, wherever it is aimed, silences it.
  const stopSpeech = useRef(speech.stop);
  stopSpeech.current = speech.stop;
  useEffect(() => {
    if (platform.dictation === null) return;
    return platform.dictation.onState(({ recording }) => {
      if (recording) stopSpeech.current();
    });
  }, [platform]);
  // A capture that fails to start is otherwise silent: the button simply never
  // lights up, which reads as the click not registering.

  // Read-aloud-on-completion: remember the answer that just finished streaming
  // and speak it as soon as its now-"complete" row shows up in the live query.
  const pendingSpeakId = useRef<Id<"messages"> | null>(null);
  useEffect(() => {
    if (stream.streamingMessageId !== null) pendingSpeakId.current = stream.streamingMessageId;
  }, [stream.streamingMessageId]);
  useEffect(() => {
    if (!readAloudPref.enabled || pendingSpeakId.current === null) return;
    const done = messages.results.find((m) => m._id === pendingSpeakId.current);
    if (done !== undefined && done.status === "complete") {
      pendingSpeakId.current = null;
      void speech.speak(messageText(done));
    }
  }, [messages.results, readAloudPref.enabled, speech]);

  const sendComposer = useCallback(
    async (text: string) => {
      // PRD §5 F3(b): `/remember …` is an explicit write, not a message.
      const remember = /^\/remember\s+([\s\S]+)$/.exec(text.trim());
      if (remember !== null && remember[1] !== undefined) {
        try {
          await memoryActions.remember({ text: remember[1], ...(threadId === null ? {} : { sourceThreadId: threadId }) });
        } catch (error) {
          setNotice(error instanceof Error ? error.message : "Could not save that memory.");
        }
        return;
      }
      const blocks = attachments.map((a) => a.block);
      for (const a of attachments) URL.revokeObjectURL(a.previewUrl);
      setAttachments([]);
      await send(text, blocks, blocks.length > 0 ? "screenshot" : undefined);
    },
    [attachments, send, memoryActions, threadId],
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
    return platform.capture.onHotkeyCapture((image, { captureOnly }) => {
      const toListen = listenCapture.current;
      if (toListen !== null) toListen(image);
      else void ingestCapture(image, captureOnly);
    });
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
    if (next === undefined) return;
    if (threadId === null) setPendingModel(next);
    else void threadActions.setModel({ threadId, model: next });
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
      setView("chat");
      setMobileNavOpen(false);
    },
    // A dialog, not window.prompt: a native prompt blocks the whole renderer,
    // which freezes the desktop app rather than just the dialog.
    onRename: (t: { _id: Id<"threads">; title: string }) =>
      setRenaming({ id: t._id, title: t.title }),
    onTogglePin: (t: { _id: Id<"threads">; pinned: boolean }) =>
      void threadActions.setPinned({ threadId: t._id, pinned: !t.pinned }),
    onArchive: (t: { _id: Id<"threads"> }) =>
      void threadActions.setArchived({ threadId: t._id, archived: true }),
    onDelete: (t: { _id: Id<"threads">; title: string }) =>
      setConfirmDelete({ id: t._id, title: t.title }),
  };

  // Deletion is deliberate: only from inside the open thread, behind a confirm.
  const [confirmDelete, setConfirmDelete] = useState<{ id: Id<"threads">; title: string } | null>(null);
  const [renaming, setRenaming] = useState<{ id: Id<"threads">; title: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const deleteThread = async () => {
    if (confirmDelete === null) return;
    setDeleting(true);
    try {
      await threadActions.remove({ threadId: confirmDelete.id });
      // Only leave the conversation if it is the one that just disappeared.
      if (confirmDelete.id === threadId) onNavigate(null);
      setConfirmDelete(null);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not delete the thread.");
    } finally {
      setDeleting(false);
    }
  };

  const sidebarProps = {
    threads: threadList.results,
    pinned: pinned ?? [],
    searchResults,
    // Only one destination is selected at a time: on another screen, no thread
    // row should read as current.
    activeThreadId: view === "chat" ? threadId : null,
    activeView: settingsOpen ? ("settings" as const) : view,
    isLoading: threadList.status === "LoadingFirstPage",
    actions: threadActionHandlers,
    onNewThread: () => void newThread(),
    onOpenSettings: () => setSettingsOpen(true),
    onOpenSkills: () => {
      setView("skills");
      setMobileNavOpen(false);
    },
    onOpenKnowledge: () => {
      setView("knowledge");
      setMobileNavOpen(false);
    },
    ...(platform.listen === null
      ? {}
      : {
          onOpenListen: () => {
            setListenMounted(true);
            setView("listen");
            setMobileNavOpen(false);
          },
          listening,
        }),
    onSignOut: () => void orbitConfig.signOut(),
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
          {listenMounted && (
            <ListenView
              hidden={view !== "listen"}
              captureRoute={listenCapture}
              onActiveChange={setListening}
              onOpenThread={(id) => {
                onNavigate(id);
                setView("chat");
              }}
              onAcceptMemory={acceptMemory}
              onDismissMemory={(m) => void memoryActions.dismissProposal({ messageId: m._id })}
            />
          )}
          {view === "skills" ? (
            <SkillsView
              skills={skills}
              onUpload={uploadSkill}
              onRevert={(id) => void skillActions.revert({ skillId: id })}
              onToggleEnabled={(id, enabled) => void skillActions.setEnabled({ skillId: id, enabled })}
              onSetButton={async (id, label) => {
                try {
                  await skillActions.setButton({ skillId: id, label });
                  return null;
                } catch (error) {
                  const data = (error as { data?: { message?: string } }).data;
                  return data?.message ?? "Could not update that button.";
                }
              }}
              onDelete={(id) => void skillActions.remove({ skillId: id })}
            />
          ) : view === "knowledge" ? (
            <KnowledgeView />
          ) : view === "listen" ? null : (
            <>
          <header
            data-titlebar
            className={cn(
              "border-border/60 flex h-11 shrink-0 items-center gap-1 border-b pr-2 pl-2 sm:pr-3",
              // Sidebar collapsed: this header is now leftmost, so it takes the traffic-lights inset.
              sidebarOpen ? "sm:pl-3" : "md:pl-[calc(0.5rem+var(--traffic-lights-inset,0px))]",
            )}
          >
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
            {activeSkills.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setActiveSkills([])}
                className="text-accent max-w-48"
                aria-label={`Active skills: ${activeSkills.map((s) => s.name).join(", ")}. Clear`}
              >
                <Sparkles />
                <span className="truncate">{activeSkills.map((s) => s.name).join(", ")}</span>
              </Button>
            )}
            {thread?.incognito === true && (
              <Button variant="ghost" size="sm" onClick={toggleIncognito} className="text-fg-subtle" aria-label="Incognito thread: leave">
                <EyeOff /> Incognito
              </Button>
            )}
            {paused && (
              <Button variant="ghost" size="sm" onClick={togglePause} className="text-fg-muted" aria-label="Assistant paused: resume">
                <PauseCircle /> Paused
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setPaletteOpen(true)}
              className="text-fg-subtle"
            >
              <kbd>{MOD_LABEL}K</kbd>
            </Button>
          </header>

          <Dialog open={renaming !== null} onOpenChange={(open) => !open && setRenaming(null)}>
            <DialogContent className="max-w-sm p-0" showClose={false}>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const title = (renaming?.title ?? "").trim();
                  if (renaming !== null && title.length > 0) {
                    void threadActions.rename({ threadId: renaming.id, title });
                  }
                  setRenaming(null);
                }}
              >
                <div className="border-border border-b px-5 py-4">
                  <DialogTitle className="text-fg text-sm font-semibold">Rename thread</DialogTitle>
                  <DialogDescription className="text-fg-subtle text-xs">
                    Titles are generated after the first exchange; this replaces it.
                  </DialogDescription>
                </div>
                <div className="px-5 py-4">
                  <input
                    value={renaming?.title ?? ""}
                    onChange={(e) =>
                      setRenaming((r) => (r === null ? r : { ...r, title: e.target.value }))
                    }
                    aria-label="Thread title"
                    autoFocus
                    maxLength={200}
                    className="border-border bg-canvas text-fg focus:border-border-strong w-full rounded-lg border px-2.5 py-2 text-sm outline-none focus:ring-2 focus:ring-(--ring)"
                  />
                </div>
                <div className="border-border bg-raised flex justify-end gap-2 rounded-b-xl border-t px-5 py-3">
                  <Button type="button" variant="ghost" onClick={() => setRenaming(null)}>
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={(renaming?.title ?? "").trim() === ""}
                  >
                    Rename
                  </Button>
                </div>
              </form>
            </DialogContent>
          </Dialog>

          <Dialog
            open={confirmDelete !== null}
            onOpenChange={(open) => !deleting && !open && setConfirmDelete(null)}
          >
            <DialogContent className="max-w-md p-0" showClose={false}>
              <div className="border-border flex items-start gap-3 border-b px-6 py-5">
                <span className="bg-danger-soft text-danger flex size-9 shrink-0 items-center justify-center rounded-full">
                  <Trash2 className="size-4" aria-hidden />
                </span>
                <div className="min-w-0 space-y-1">
                  <DialogTitle className="text-fg text-base font-semibold tracking-tight">Delete this thread?</DialogTitle>
                  <DialogDescription className="text-fg-muted text-sm">This cannot be undone.</DialogDescription>
                </div>
              </div>
              <div className="space-y-3 px-6 py-5">
                <p className="text-fg truncate text-sm font-medium">“{confirmDelete?.title ?? ""}”</p>
                <p className="text-fg-muted text-sm leading-relaxed">
                  Every message and screenshot in it will be deleted permanently, on all your devices.
                </p>
              </div>
              <div className="border-border bg-raised flex justify-end gap-2 rounded-b-xl border-t px-6 py-4">
                <Button variant="outline" onClick={() => setConfirmDelete(null)} disabled={deleting} autoFocus>
                  Cancel
                </Button>
                <Button variant="primary" className="bg-danger hover:bg-danger/90" onClick={() => void deleteThread()} disabled={deleting}>
                  {deleting && <Spinner className="size-3.5" />}
                  Delete permanently
                </Button>
              </div>
            </DialogContent>
          </Dialog>

          {threadId === null || messages.results.length === 0 ? (
            messages.status === "LoadingFirstPage" && threadId !== null ? (
              <div className="flex flex-1 items-center justify-center">
                <Spinner className="text-fg-subtle" />
              </div>
            ) : (
              <ThreadEmptyState
                keymap={reconcileHotkeys(user?.preferences.hotkeys)}
                name={user?.name}
                onPick={(text) => void setPendingDraft({ draft: text })}
                skillButtons={skillButtons}
                onPickSkill={(id) => runSkill(id as Id<"skills">)}
              />
            )
          ) : (
            <MessageList
              messages={messages.results}
              streamingMessageId={stream.streamingMessageId}
              liveText={stream.localText}
              liveThinking={stream.localThinking}
              onRetry={() => void send("Please try that again.")}
              onSpeak={(text) => void speech.speak(text)}
              onAcceptMemory={acceptMemory}
              onDismissMemory={(m) => void memoryActions.dismissProposal({ messageId: m._id })}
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
            draft={thread?.draft ?? pendingText ?? ""}
            onDraftChange={(draft) => {
              if (threadId !== null) void threadActions.setDraft({ threadId, draft });
              else void setPendingDraft({ draft });
            }}
            model={model}
            onModelChange={(next) => setModel(next)}
            reasoning={effectiveReasoning}
            onReasoningChange={(next) => {
              if (threadId === null) {
                if (next.thinking !== undefined) setPendingThinking(next.thinking);
                if (next.effort !== undefined) setPendingEffort(next.effort);
              } else {
                void threadActions.setReasoning({ threadId, ...next });
              }
            }}
            skills={activeSkills}
            // Filter the *effective* list: before a thread exists `thread` is
            // undefined, so reading it here removed every chip, not the one clicked.
            onRemoveSkill={(id) => setActiveSkills(activeSkillIds.filter((s) => s !== id))}
            pickableSkills={pickableSkills}
            pinnedActiveSkills={pinnedActiveSkills}
            onToggleSkill={toggleSkill}
            onClearSkills={() => setActiveSkills([])}
            onSlashCommand={onSlashCommand}
            attachments={attachments}
            onRemoveAttachment={(id) =>
              setAttachments((list) => {
                const gone = list.find((a) => a.id === id);
                if (gone !== undefined) URL.revokeObjectURL(gone.previewUrl);
                return list.filter((a) => a.id !== id);
              })
            }
            onCapture={() => void capture("region", true)}
            onDictate={dictate}
            onSend={(text) => void sendComposer(text)}
            onStop={() => {
              stream.cancel();
              if (stream.streamingMessageId !== null)
                void stop({ messageId: stream.streamingMessageId });
            }}
            isStreaming={stream.isStreaming}
            readAloudEnabled={readAloudPref.enabled}
            onToggleReadAloud={() => {
              // Clicking the speaker is also the "stop talking" gesture — waiting
              // for the current clip to finish is not what the button looks like.
              speech.stop();
              pendingSpeakId.current = null;
              readAloudPref.toggle();
            }}
            answerLanguage={effectiveLanguage}
            onAnswerLanguageChange={(language) => {
              if (threadId === null) setPendingLanguage(language);
              else void threadActions.setAnswerLanguage({ threadId, language });
            }}
            tools={effectiveTools}
            onToolsChange={(next) => {
              if (threadId === null) setPendingTools(next);
              else void threadActions.setTools({ threadId, tools: next });
            }}
            onMicChange={(active) => captureSync.set(active ?? "off")}
            onCaptureError={setNotice}
            {...(platform.systemAudio === null ? {} : { onLoopbackStream: loopbackStream })}
            remoteCapture={
              captureSync.indicator.kind === "remote"
                ? captureSync.indicator.mode === "mic"
                  ? "Dictation is running on another device"
                  : "System audio is being captured on another device"
                : null
            }
            retrieval={effectiveRetrieval}
            onRetrievalChange={(retrieval) => {
              if (threadId === null) setPendingRetrieval(retrieval);
              else void threadActions.setRetrieval({ threadId, retrieval });
            }}
            autoFocus
            key={threadId ?? "new"}
          />
            </>
          )}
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
          paused={paused}
          onTogglePause={togglePause}
          incognito={thread === undefined || thread === null ? null : thread.incognito === true}
          onToggleIncognito={toggleIncognito}
        />

        <HotkeyOnboarding
          open={needsHotkeyChoice}
          onChoose={(hotkeys) => {
            if (user === undefined || user === null) return;
            void updatePreferences({ patch: { ...user.preferences, hotkeys, hotkeysAcknowledgedAt: Date.now() } });
          }}
        />

        <SettingsDialog
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          preferences={user?.preferences}
          onSave={async (patch) => {
            await updatePreferences({ patch });
          }}
          library={{
            memories,
            onDeleteMemory: (id) => void memoryActions.remove({ memoryId: id }),
          }}
        />
        {/* PRD §5 F8: ⌘⇧U uploads a skill from anywhere in the app. */}
        <input
          ref={skillFile}
          type="file"
          accept=".md,text/markdown"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file !== undefined) void file.text().then(uploadSkill).then((err) => setNotice(err));
          }}
        />
      </div>
    </TooltipProvider>
  );
}
