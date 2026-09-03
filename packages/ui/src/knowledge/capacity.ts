/**
 * Convex's documented ceilings, and which one a knowledge base actually hits.
 *
 * The PRD assumes a 100,000-vector cap per index. Convex documents no such
 * limit ("supports millions of vectors"); what is metered is **bytes**. That
 * matters because the binding ceiling changes with the plan: on Starter the
 * database runs out first, on Professional the vector index does. Reporting one
 * number would be misleading, so all three are reported and the closest is
 * named.
 */
export type ConvexPlan = "starter" | "professional";

const GB = 1024 * 1024 * 1024;

export const PLAN_LIMITS: Record<ConvexPlan, { database: number; index: number; files: number }> = {
  // Free and Starter share these numbers.
  starter: { database: 0.5 * GB, index: 0.5 * GB, files: 1 * GB },
  professional: { database: 50 * GB, index: 1 * GB, files: 100 * GB },
};

export const PLAN_LABELS: Record<ConvexPlan, string> = {
  starter: "Free / Starter",
  professional: "Professional",
};

export interface Bar {
  readonly key: "database" | "index" | "files";
  readonly label: string;
  readonly used: number;
  readonly limit: number;
  readonly ratio: number;
  readonly level: "ok" | "warn" | "full";
}

/** Amber early enough to act, red while there is still room to delete something. */
export function levelFor(ratio: number): Bar["level"] {
  if (ratio >= 0.85) return "full";
  if (ratio >= 0.6) return "warn";
  return "ok";
}

export function bars(
  usage: { databaseBytes: number; indexBytes: number; fileBytes: number },
  plan: ConvexPlan,
): Bar[] {
  const limits = PLAN_LIMITS[plan];
  return (
    [
      { key: "database", label: "Database", used: usage.databaseBytes, limit: limits.database },
      { key: "index", label: "Vector index", used: usage.indexBytes, limit: limits.index },
      { key: "files", label: "File storage", used: usage.fileBytes, limit: limits.files },
    ] as const
  ).map((bar) => {
    const ratio = bar.limit === 0 ? 0 : bar.used / bar.limit;
    return { ...bar, ratio, level: levelFor(ratio) };
  });
}

/** The one that will stop you first — the only number worth leading with. */
export function binding(all: readonly Bar[]): Bar | undefined {
  return [...all].sort((a, b) => b.ratio - a.ratio)[0];
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/**
 * What an ingest cost, from the tokens Voyage billed.
 *
 * The rate is a constant rather than a lookup because there is nowhere to look
 * it up from: Voyage does not report spend per request. Correct it here if
 * their pricing moves — one number, one place.
 */
export const VOYAGE_USD_PER_MTOK = 0.18;

export function formatEmbedCost(tokens: number): string {
  const usd = (tokens / 1_000_000) * VOYAGE_USD_PER_MTOK;
  // Sub-cent is the normal case for a personal library; "$0.00" reads as free
  // and would hide the one document that is not.
  return usd < 0.01 ? "<$0.01" : `$${usd.toFixed(2)}`;
}

/** Below this the average is one file's size, not a library's shape. */
const MIN_SAMPLE = 3;

/**
 * Roughly how many more documents fit before the binding ceiling, from this
 * library's own average rather than a guess.
 *
 * Undefined on a small sample on purpose: extrapolating from a single 750-byte
 * note yields "715,826 more documents" — arithmetically true and useless. A
 * figure that precise, from that little evidence, reads as authority it has not
 * earned.
 */
export function documentsRemaining(
  usage: { documents: number; databaseBytes: number; indexBytes: number; fileBytes: number },
  plan: ConvexPlan,
): number | undefined {
  if (usage.documents < MIN_SAMPLE) return undefined;
  const worst = binding(bars(usage, plan));
  if (worst === undefined || worst.used === 0) return undefined;
  const perDocument = worst.used / usage.documents;
  const remaining = Math.max(0, Math.floor((worst.limit - worst.used) / perDocument));
  // Past a few thousand the exact figure is noise, and the ceiling is not the
  // thing worth thinking about yet.
  return remaining > 5000 ? undefined : remaining;
}
