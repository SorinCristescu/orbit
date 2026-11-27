"use client";

import { BookOpen, Ear, LogOut, PanelLeftClose, Plus, Search, Settings, Sparkles, X } from "lucide-react";
import { useState } from "react";
import { cn } from "../lib/cn";
import { Button } from "../components/ui/Button";
import { Tooltip } from "../components/ui/Tooltip";
import { MOD_LABEL } from "../hooks/useHotkey";
import type { Thread } from "./grouping";
import { ThreadList } from "./ThreadList";
import type { ThreadActions } from "./ThreadItem";

export function Sidebar({
  threads,
  pinned,
  searchResults,
  activeThreadId,
  isLoading,
  actions,
  onNewThread,
  onOpenSettings,
  onOpenSkills,
  onOpenKnowledge,
  onOpenListen,
  listening = false,
  onSignOut,
  activeView,
  onCollapse,
  onSearchChange,
  searchTerm,
  className,
}: {
  threads: Thread[];
  pinned: Thread[];
  searchResults: Thread[] | undefined;
  activeThreadId: string | null;
  isLoading: boolean;
  actions: ThreadActions;
  onNewThread: () => void;
  onOpenSettings: () => void;
  onOpenSkills: () => void;
  onOpenKnowledge: () => void;
  /** Desktop only: the listening assistant. Absent hides the entry. */
  onOpenListen?: () => void;
  /** The listening assistant is on, wherever the user is. */
  listening?: boolean;
  onSignOut: () => void;
  /** Which destination is showing, so exactly one thing reads as selected. */
  activeView: "chat" | "skills" | "knowledge" | "listen" | "settings";
  onCollapse?: () => void;
  onSearchChange: (term: string) => void;
  searchTerm: string;
  className?: string;
}) {
  const [focused, setFocused] = useState(false);
  const isSearching = searchTerm.trim().length > 0;

  return (
    <aside
      aria-label="Threads"
      className={cn("bg-sidebar border-border flex h-full flex-col border-r", className)}
    >
      {/* One title band across the window (data-titlebar drags on desktop);
          --traffic-lights-inset keeps the leftmost controls clear of macOS's buttons. */}
      <div
        data-titlebar
        className="flex h-11 shrink-0 items-center gap-1 pr-3 pl-[calc(0.75rem+var(--traffic-lights-inset,0px))]"
      >
        <span className="text-fg flex-1 text-sm font-semibold tracking-tight">Orbit</span>
        {onCollapse !== undefined && (
          <Tooltip content="Collapse sidebar" shortcut={`${MOD_LABEL}\\`}>
            <Button
              variant="ghost"
              size="iconSm"
              aria-label="Collapse sidebar"
              onClick={onCollapse}
            >
              <PanelLeftClose />
            </Button>
          </Tooltip>
        )}
      </div>

      <div className="px-3 pb-2">
        <Button variant="outline" className="w-full justify-start" onClick={onNewThread}>
          <Plus />
          New thread
          <kbd className="text-fg-subtle ml-auto text-xs">{MOD_LABEL}N</kbd>
        </Button>
      </div>

      <div className="px-3 pb-2">
        <div
          className={cn(
            "border-border bg-canvas flex items-center gap-2 rounded-lg border px-2.5 transition-colors duration-(--duration-fast)",
            focused && "border-border-strong ring-2 ring-(--ring)",
          )}
        >
          <Search className="text-fg-subtle size-3.5 shrink-0" aria-hidden />
          <input
            type="search"
            value={searchTerm}
            onChange={(e) => onSearchChange(e.target.value)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && searchTerm.length > 0) {
                e.stopPropagation();
                onSearchChange("");
              }
            }}
            placeholder="Search threads"
            aria-label="Search threads"
            className="text-fg placeholder:text-fg-subtle min-w-0 flex-1 bg-transparent py-1.5 text-sm outline-none [&::-webkit-search-cancel-button]:hidden"
          />
          {searchTerm.length > 0 && (
            <button
              type="button"
              onClick={() => onSearchChange("")}
              aria-label="Clear search"
              className="text-fg-subtle hover:text-fg"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
      </div>

      <nav className="min-h-0 flex-1 overflow-y-auto">
        {isSearching ? (
          <ThreadList
            threads={searchResults ?? []}
            pinned={[]}
            activeThreadId={activeThreadId}
            isLoading={searchResults === undefined}
            actions={actions}
          />
        ) : (
          <ThreadList
            threads={threads}
            pinned={pinned}
            activeThreadId={activeThreadId}
            isLoading={isLoading}
            actions={actions}
          />
        )}
      </nav>

      <div className="border-border space-y-0.5 border-t p-2">
        <Button
          variant="ghost"
          className={cn("w-full justify-start", activeView === "skills" && "bg-active text-fg")}
          aria-current={activeView === "skills" ? "page" : undefined}
          onClick={onOpenSkills}
        >
          <Sparkles />
          Skills
        </Button>
        <Button
          variant="ghost"
          className={cn("w-full justify-start", activeView === "knowledge" && "bg-active text-fg")}
          aria-current={activeView === "knowledge" ? "page" : undefined}
          onClick={onOpenKnowledge}
        >
          <BookOpen />
          Knowledge
        </Button>
        {onOpenListen !== undefined && (
          <Button
            variant="ghost"
            className={cn("w-full justify-start", activeView === "listen" && "bg-active text-fg")}
            aria-current={activeView === "listen" ? "page" : undefined}
            onClick={onOpenListen}
          >
            <Ear />
            Listen
            {listening && <span className="bg-danger ml-auto size-1.5 animate-pulse rounded-full" aria-label="listening" />}
          </Button>
        )}
        <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          className={cn("flex-1 justify-start", activeView === "settings" && "bg-active text-fg")}
          aria-current={activeView === "settings" ? "page" : undefined}
          onClick={onOpenSettings}
        >
          <Settings />
          Settings
        </Button>
        <Button variant="ghost" size="icon" aria-label="Sign out" onClick={onSignOut}>
          <LogOut />
        </Button>
        </div>
      </div>
    </aside>
  );
}
