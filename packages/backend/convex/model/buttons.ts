/**
 * Rules for pinning a skill to the empty-state buttons.
 *
 * Pinned means "has a button label" — one field, so a checkbox and a label can
 * never disagree about whether a button exists. The cap is small on purpose:
 * the empty state is a 2×2 grid, and a chooser that fits on screen is the point.
 */
export const MAX_BUTTONS = 4;
export const MAX_LABEL_LENGTH = 24;

/**
 * `null` is the explicit unpin. An empty box is not — it means "pin it, I just
 * did not think of a name", so it falls back to the skill's own name rather
 * than rendering a blank card.
 */
export function normalizeLabel(raw: string | null, fallback: string): string | null {
  if (raw === null) return null;
  const collapsed = raw.replace(/\s+/g, " ").trim();
  if (collapsed.length === 0) return fallback.replace(/\s+/g, " ").trim().slice(0, MAX_LABEL_LENGTH);
  // Trim again after slicing: cutting mid-gap would otherwise leave a trailing space.
  return collapsed.slice(0, MAX_LABEL_LENGTH).trim();
}

/**
 * Re-labelling something already pinned must stay allowed at the cap, or the
 * fourth button becomes uneditable.
 */
export function canPin(pinnedCount: number, alreadyPinned: boolean): boolean {
  return alreadyPinned || pinnedCount < MAX_BUTTONS;
}
