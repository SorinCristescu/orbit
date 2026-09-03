/**
 * Mirrors `model/buttons.ts` on the backend, which is the authority — the
 * mutation rejects a fifth button regardless of what the UI believes. These
 * exist so the UI can disable the checkbox and show the cap before a round
 * trip, not to enforce anything.
 */
export const MAX_BUTTONS = 4;
export const MAX_LABEL_LENGTH = 24;
