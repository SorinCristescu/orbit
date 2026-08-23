import type { ReactNode } from "react";
import { cn } from "../lib/cn.js";

/**
 * Constraint 5: every async surface needs an empty state, and an empty state
 * without an action is just a dead end. `action` is therefore encouraged, and
 * the component reads badly without it on purpose.
 */
export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-3 px-6 py-12 text-center",
        className,
      )}
    >
      {icon !== undefined && <div className="text-fg-subtle [&_svg]:size-6">{icon}</div>}
      <div className="space-y-1">
        <p className="text-fg font-medium">{title}</p>
        {description !== undefined && (
          <p className="text-fg-muted mx-auto max-w-sm text-sm leading-relaxed">{description}</p>
        )}
      </div>
      {action}
    </div>
  );
}
