import type { Doc } from "@orbit/backend/dataModel";

export type Thread = Doc<"threads">;

export interface ThreadGroup {
  readonly label: string;
  readonly threads: Thread[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * PRD §5 F9: Today / Yesterday / Previous 7 days / Previous 30 days / by month.
 * Boundaries are calendar days in the viewer's timezone, not rolling 24h
 * windows — "yesterday" must mean yesterday, not 24-36 hours ago.
 */
export function groupThreadsByDate(threads: readonly Thread[], now = Date.now()): ThreadGroup[] {
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const todayMs = startOfToday.getTime();

  const buckets = new Map<string, Thread[]>();
  const order: string[] = [];

  const push = (label: string, thread: Thread) => {
    let bucket = buckets.get(label);
    if (bucket === undefined) {
      bucket = [];
      buckets.set(label, bucket);
      order.push(label);
    }
    bucket.push(thread);
  };

  for (const thread of threads) {
    const at = thread.lastMessageAt;
    if (at >= todayMs) push("Today", thread);
    else if (at >= todayMs - DAY_MS) push("Yesterday", thread);
    else if (at >= todayMs - 7 * DAY_MS) push("Previous 7 days", thread);
    else if (at >= todayMs - 30 * DAY_MS) push("Previous 30 days", thread);
    else {
      const d = new Date(at);
      const sameYear = d.getFullYear() === startOfToday.getFullYear();
      push(
        d.toLocaleString(
          undefined,
          sameYear ? { month: "long" } : { month: "long", year: "numeric" },
        ),
        thread,
      );
    }
  }

  return order.map((label) => ({ label, threads: buckets.get(label) ?? [] }));
}
