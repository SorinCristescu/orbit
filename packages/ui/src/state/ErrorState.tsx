import { AlertTriangle, RotateCw } from "lucide-react";
import { cn } from "../lib/cn";

/**
 * Constraint 5: an error state must offer a retry that actually works, and say
 * something a human can act on. `onRetry` is required rather than optional —
 * an error the user can only stare at is a dead end.
 */
export function ErrorState({
  title = "Something went wrong",
  message,
  onRetry,
  retryLabel = "Try again",
  className,
}: {
  title?: string;
  message: string;
  onRetry: () => void;
  retryLabel?: string;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "border-border bg-danger-soft/40 flex flex-col items-start gap-3 rounded-lg border p-4",
        className,
      )}
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="text-danger mt-0.5 size-4 shrink-0" aria-hidden />
        <div className="space-y-0.5">
          <p className="text-fg text-sm font-medium">{title}</p>
          <p className="text-fg-muted text-sm leading-relaxed">{message}</p>
        </div>
      </div>
      <button
        type="button"
        onClick={onRetry}
        className="border-border-strong hover:bg-hover ml-6.5 inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-sm transition-colors duration-(--duration-fast) ease-(--ease-orbit)"
      >
        <RotateCw className="size-3.5" aria-hidden />
        {retryLabel}
      </button>
    </div>
  );
}
