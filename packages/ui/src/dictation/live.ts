/**
 * Live dictation text inside a draft the user may already have typed into.
 *
 * The dictated span is tracked by where it starts and how long it currently
 * is; each update replaces exactly that span, so the text around it is never
 * touched. The first update decides the anchor (the caret) and whether a space
 * is needed to keep the dictation from gluing onto the previous word.
 */

export interface LiveSpan {
  readonly start: number;
  readonly length: number;
}

export function applyLive(
  value: string,
  span: LiveSpan | null,
  caret: number,
  text: string,
): { value: string; span: LiveSpan; caret: number } {
  const start = span?.start ?? Math.min(Math.max(caret, 0), value.length);
  const length = span?.length ?? 0;
  const before = value.slice(0, start);
  const after = value.slice(start + length);
  const glue = text.length > 0 && before.length > 0 && !/\s$/.test(before) ? " " : "";
  const inserted = `${glue}${text}`;
  return {
    value: `${before}${inserted}${after}`,
    span: { start, length: inserted.length },
    caret: start + inserted.length,
  };
}
