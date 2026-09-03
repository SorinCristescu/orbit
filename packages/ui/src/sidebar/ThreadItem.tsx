"use client";

import { Archive, MoreHorizontal, Pencil, Pin, PinOff, Trash2 } from "lucide-react";
import { cn } from "../lib/cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/DropdownMenu";
import type { Thread } from "./grouping";

export interface ThreadActions {
  readonly onOpen: (id: Thread["_id"]) => void;
  readonly onRename: (thread: Thread) => void;
  readonly onTogglePin: (thread: Thread) => void;
  readonly onArchive: (thread: Thread) => void;
  readonly onDelete: (thread: Thread) => void;
}

export function ThreadItem({
  thread,
  isActive,
  actions,
  tabIndex,
}: {
  thread: Thread;
  isActive: boolean;
  actions: ThreadActions;
  tabIndex: number;
}) {
  return (
    <div
      className={cn(
        "group/thread relative flex items-center rounded-lg transition-colors duration-(--duration-fast) ease-(--ease-orbit)",
        isActive ? "bg-active" : "hover:bg-hover",
      )}
    >
      <button
        type="button"
        tabIndex={tabIndex}
        onClick={() => actions.onOpen(thread._id)}
        aria-current={isActive ? "page" : undefined}
        className="min-w-0 flex-1 truncate py-1.5 pr-1 pl-2.5 text-left text-sm"
      >
        {thread.pinned && <Pin className="text-fg-subtle mr-1 inline size-3 -translate-y-px" />}
        <span className={cn("truncate", isActive ? "text-fg" : "text-fg-muted")}>
          {thread.title}
        </span>
      </button>

      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`Actions for ${thread.title}`}
          tabIndex={tabIndex}
          className={cn(
            "text-fg-subtle hover:text-fg mr-1 rounded p-1 transition-opacity duration-(--duration-fast)",
            "opacity-0 group-hover/thread:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100",
          )}
        >
          <MoreHorizontal className="size-3.5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => actions.onRename(thread)}>
            <Pencil /> Rename
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => actions.onTogglePin(thread)}>
            {thread.pinned ? <PinOff /> : <Pin />}
            {thread.pinned ? "Unpin" : "Pin"}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => actions.onArchive(thread)}>
            <Archive /> Archive
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => actions.onDelete(thread)}
            className="text-danger focus:text-danger"
          >
            <Trash2 /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
