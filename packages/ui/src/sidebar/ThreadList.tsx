"use client";

import { MessagesSquare } from "lucide-react";
import { EmptyState } from "../state/EmptyState.js";
import { Spinner } from "../state/Spinner.js";
import { groupThreadsByDate, type Thread } from "./grouping.js";
import { ThreadItem, type ThreadActions } from "./ThreadItem.js";

export function ThreadList({
  threads,
  pinned,
  activeThreadId,
  isLoading,
  actions,
}: {
  threads: Thread[];
  pinned: Thread[];
  activeThreadId: string | null;
  isLoading: boolean;
  actions: ThreadActions;
}) {
  if (isLoading) {
    return (
      <div className="flex justify-center py-8">
        <Spinner className="text-fg-subtle" />
      </div>
    );
  }

  if (threads.length === 0 && pinned.length === 0) {
    return (
      <EmptyState
        icon={<MessagesSquare />}
        title="No threads yet"
        description="Your conversations will appear here, grouped by when you last used them."
        className="py-10"
      />
    );
  }

  const unpinned = threads.filter((t) => !t.pinned);
  const groups = groupThreadsByDate(unpinned);

  return (
    <div className="space-y-4 px-2 pb-4">
      {pinned.length > 0 && (
        <Section label="Pinned">
          {pinned.map((thread) => (
            <ThreadItem
              key={thread._id}
              thread={thread}
              isActive={thread._id === activeThreadId}
              actions={actions}
              tabIndex={thread._id === activeThreadId ? 0 : -1}
            />
          ))}
        </Section>
      )}
      {groups.map((group) => (
        <Section key={group.label} label={group.label}>
          {group.threads.map((thread) => (
            <ThreadItem
              key={thread._id}
              thread={thread}
              isActive={thread._id === activeThreadId}
              actions={actions}
              tabIndex={thread._id === activeThreadId ? 0 : -1}
            />
          ))}
        </Section>
      ))}
    </div>
  );
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="text-fg-subtle px-2.5 pb-1 text-xs font-medium">{label}</h3>
      <div className="space-y-px">{children}</div>
    </div>
  );
}
