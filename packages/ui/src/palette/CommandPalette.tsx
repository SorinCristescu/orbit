"use client";

import { Command } from "cmdk";
import { EyeOff, MessageSquarePlus, PauseCircle, PlayCircle, Search, Settings as SettingsIcon, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import type { ModelId } from "@orbit/backend/models";
import { Dialog, DialogContent, DialogTitle } from "../components/ui/Dialog";
import { MODELS } from "../chat/ModelPicker";
import type { Thread } from "../sidebar/grouping";

/**
 * PRD §5 F9 AC1: ⌘K, type three characters, arrow to a thread, Enter opens it.
 * No mouse anywhere in that path — cmdk handles roving focus, and the dialog
 * traps and restores it.
 */
export function CommandPalette({
  open,
  onOpenChange,
  threads,
  onSearch,
  onOpenThread,
  onNewThread,
  onSetModel,
  onOpenSettings,
  paused,
  onTogglePause,
  incognito,
  onToggleIncognito,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  threads: Thread[];
  onSearch: (term: string) => void;
  onOpenThread: (id: Thread["_id"]) => void;
  onNewThread: () => void;
  onSetModel: (model: ModelId) => void;
  onOpenSettings: () => void;
  paused: boolean;
  onTogglePause: () => void;
  /** Null when no thread is open. */
  incognito: boolean | null;
  onToggleIncognito: () => void;
}) {
  const [term, setTerm] = useState("");

  useEffect(() => {
    if (!open) setTerm("");
  }, [open]);

  useEffect(() => {
    onSearch(term);
  }, [term, onSearch]);

  const run = (action: () => void) => {
    onOpenChange(false);
    action();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showClose={false}
        className="top-[18%] max-w-xl translate-y-0 overflow-hidden p-0"
        aria-describedby={undefined}
      >
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <Command shouldFilter={false} loop className="w-full">
          <div className="border-border flex items-center gap-2 border-b px-3">
            <Search className="text-fg-subtle size-4 shrink-0" aria-hidden />
            <Command.Input
              value={term}
              onValueChange={setTerm}
              placeholder="Search threads or run a command…"
              className="text-fg placeholder:text-fg-subtle h-12 flex-1 bg-transparent outline-none"
            />
          </div>
          <Command.List className="max-h-80 overflow-y-auto p-2">
            <Command.Empty className="text-fg-subtle py-8 text-center text-sm">
              Nothing matches “{term}”.
            </Command.Empty>

            {threads.length > 0 && (
              <Command.Group
                heading="Threads"
                className="[&_[cmdk-group-heading]]:text-fg-subtle [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-xs"
              >
                {threads.slice(0, 8).map((thread) => (
                  <Item key={thread._id} onSelect={() => run(() => onOpenThread(thread._id))}>
                    <MessageSquarePlus className="size-3.5 opacity-60" />
                    <span className="truncate">{thread.title}</span>
                  </Item>
                ))}
              </Command.Group>
            )}

            <Command.Group
              heading="Commands"
              className="[&_[cmdk-group-heading]]:text-fg-subtle [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-xs"
            >
              <Item onSelect={() => run(onNewThread)}>
                <MessageSquarePlus className="size-3.5 opacity-60" />
                New thread
              </Item>
              {MODELS.map((model) => (
                <Item key={model.id} onSelect={() => run(() => onSetModel(model.id))}>
                  <Sparkles className="size-3.5 opacity-60" />
                  Switch to {model.label}
                </Item>
              ))}
              {incognito !== null && (
                <Item onSelect={() => run(onToggleIncognito)}>
                  <EyeOff className="size-3.5 opacity-60" />
                  {incognito ? "Leave incognito for this thread" : "Make this thread incognito"}
                </Item>
              )}
              <Item onSelect={() => run(onTogglePause)}>
                {paused ? <PlayCircle className="size-3.5 opacity-60" /> : <PauseCircle className="size-3.5 opacity-60" />}
                {paused ? "Resume assistant" : "Pause assistant (hotkeys off)"}
              </Item>
              <Item onSelect={() => run(onOpenSettings)}>
                <SettingsIcon className="size-3.5 opacity-60" />
                Open settings
              </Item>
            </Command.Group>
          </Command.List>
        </Command>
      </DialogContent>
    </Dialog>
  );
}

function Item({ children, onSelect }: { children: React.ReactNode; onSelect: () => void }) {
  return (
    <Command.Item
      onSelect={onSelect}
      className="text-fg data-[selected=true]:bg-hover flex cursor-default items-center gap-2 rounded-md px-2 py-2 text-sm transition-colors duration-(--duration-fast)"
    >
      {children}
    </Command.Item>
  );
}
