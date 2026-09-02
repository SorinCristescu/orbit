import { cronJobs } from "convex/server";
import { internal } from "./_generated/api.js";

const crons = cronJobs();

/**
 * PRD §5 F1 AC3: a generation must never leave a row permanently "streaming".
 * The action's own error handling is the first line; this is the backstop for
 * the case it cannot cover — the isolate being torn down mid-stream.
 */
crons.interval("reap stalled generations", { minutes: 5 }, internal.maintenance.reapStalled, {});

/** PRD §10: bound Convex storage growth from screenshots. */
crons.daily(
  "purge expired screenshots",
  { hourUTC: 4, minuteUTC: 0 },
  internal.files.purgeExpiredScreenshots,
  {},
);

/** PRD §6.3: one-time desktop codes live five minutes; sweep the leftovers. */
crons.hourly("reap expired desktop codes", { minuteUTC: 17 }, internal.desktopAuth.reapExpiredCodes, {});

export default crons;
