import type { PointerInputType, TimerPenMode, TimerPenStyle } from './types';

export interface EphemeralTimerStroke {
  readonly id: number;
  readonly pageId: string;
  readonly color: string;
  readonly lineWidth: number;
  readonly pointerType: PointerInputType;
  readonly style?: TimerPenStyle;
  coords: Float32Array;
  pointCount: number;
  /** Timestamp when stroke was finished (null while still actively drawing) */
  finishedAt: number | null;
  /** Configured lifetime in ms */
  durationMs: number;
}

export interface TimerPenStatusSnapshot {
  activeCount: number;
  remainingMs: number;
  isWriting: boolean;
}

export const TIMER_PEN_FADE_MS = 1000;

/**
 * Computes the current opacity (0..1) of an ephemeral timer-pen stroke.
 * - While actively drawing (`finishedAt === null`), opacity is always 1.
 * - In `'group'` mode, expiration is anchored to `groupAnchorMs` (the most recent stroke end time),
 *   so writing a multi-stroke equation keeps earlier strokes visible until the user pauses.
 * - In `'per-stroke'` mode, each stroke expires independently after `stroke.durationMs`.
 */
export function computeEphemeralStrokeOpacity(
  stroke: Pick<EphemeralTimerStroke, 'finishedAt' | 'durationMs'>,
  now: number,
  mode: TimerPenMode,
  groupAnchorMs: number | null,
  isActivelyDrawingGroup: boolean,
  fadeMs = TIMER_PEN_FADE_MS,
  batchDurationMs?: number
): number {
  if (stroke.finishedAt === null) {
    return 1;
  }

  if (mode === 'group' && isActivelyDrawingGroup) {
    return 1;
  }

  const isBatch = mode === 'group' && groupAnchorMs !== null;
  const anchor = isBatch ? groupAnchorMs : stroke.finishedAt;
  const effectiveDuration =
    isBatch && batchDurationMs !== undefined ? batchDurationMs : stroke.durationMs;
  const elapsed = Math.max(0, now - anchor);
  const remaining = effectiveDuration - elapsed;

  if (remaining <= 0) {
    return 0;
  }
  const effectiveFade = Math.min(fadeMs, effectiveDuration * 0.45);
  if (remaining >= effectiveFade) {
    return 1;
  }
  return Math.max(0, Math.min(1, remaining / Math.max(1, effectiveFade)));
}

/**
 * Filters out expired strokes and computes the remaining time across active strokes.
 */
export function pruneEphemeralStrokes(
  strokes: EphemeralTimerStroke[],
  now: number,
  mode: TimerPenMode,
  groupAnchorMs: number | null,
  isActivelyDrawingGroup: boolean,
  batchDurationMs?: number
): {
  kept: EphemeralTimerStroke[];
  expiredCount: number;
  maxRemainingMs: number;
} {
  const kept: EphemeralTimerStroke[] = [];
  let expiredCount = 0;
  let maxRemainingMs = 0;

  for (let i = 0; i < strokes.length; i++) {
    const s = strokes[i];
    const isBatch = mode === 'group' && groupAnchorMs !== null;
    const effectiveDuration =
      isBatch && batchDurationMs !== undefined ? batchDurationMs : s.durationMs;

    if (s.finishedAt === null) {
      kept.push(s);
      maxRemainingMs = Math.max(maxRemainingMs, batchDurationMs ?? s.durationMs);
      continue;
    }

    if (mode === 'group' && isActivelyDrawingGroup) {
      kept.push(s);
      maxRemainingMs = Math.max(maxRemainingMs, batchDurationMs ?? s.durationMs);
      continue;
    }

    const anchor = isBatch ? groupAnchorMs : s.finishedAt;
    const remaining = effectiveDuration - Math.max(0, now - anchor);
    if (remaining > 0) {
      kept.push(s);
      if (remaining > maxRemainingMs) {
        maxRemainingMs = remaining;
      }
    } else {
      expiredCount++;
    }
  }

  return { kept, expiredCount, maxRemainingMs };
}
