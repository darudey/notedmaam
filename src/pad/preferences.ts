import type { TimerPenMode } from './types';

export type PalmRejectionMode = 'auto' | 'stylus-only' | 'off';
export type PalmSensitivity = 'low' | 'medium' | 'high';
export type Handedness = 'right' | 'left';
export type ScrollDirection = 'vertical' | 'horizontal';

export interface UserPreferences {
  profileName: string;
  profileAvatarColor: string;
  palmRejectionMode: PalmRejectionMode;
  palmSensitivity: PalmSensitivity;
  handedness: Handedness;
  scrollDirection: ScrollDirection;
  doubleTapToUndo: boolean;
  twoFingerTapToUndo: boolean;
  defaultTimerPenSec: number;
  defaultTimerPenMode: TimerPenMode;
  showDiagnostics: boolean;
}

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  profileName: 'Study Desk',
  profileAvatarColor: '#2563EB',
  palmRejectionMode: 'stylus-only',
  palmSensitivity: 'medium',
  handedness: 'right',
  scrollDirection: 'vertical',
  doubleTapToUndo: true,
  twoFingerTapToUndo: true,
  defaultTimerPenSec: 5,
  defaultTimerPenMode: 'group',
  showDiagnostics: false,
};

const PREFS_STORAGE_KEY = 'gn_web_user_prefs_v1';

export function getPalmContactThresholdPx(sensitivity: PalmSensitivity): number {
  switch (sensitivity) {
    case 'high':
      return 18;
    case 'low':
      return 34;
    default:
      return 25;
  }
}

export interface PalmEvaluationInput {
  pointerType: string;
  contactWidth: number;
  contactHeight: number;
  /** Page-normalized X coordinate (0 = left edge, 1 = right edge) */
  normalizedX: number;
  /** Page-normalized Y coordinate (0 = top edge, 1 = bottom edge) */
  normalizedY: number;
  msSinceLastStylus: number;
  prefs: Pick<UserPreferences, 'palmRejectionMode' | 'palmSensitivity' | 'handedness'>;
}

export type PalmDecision = 'allow' | 'reject' | 'pan-only';

/**
 * Evaluates whether an incoming pointer event should draw, be rejected as a palm,
 * or be treated as finger-pan (in Stylus Only mode).
 */
export function evaluatePalmRejection(input: PalmEvaluationInput): PalmDecision {
  const {
    pointerType,
    contactWidth,
    contactHeight,
    normalizedX,
    normalizedY,
    msSinceLastStylus,
    prefs,
  } = input;

  // Real stylus (Apple Pencil / S-Pen) and desktop mouse are never palms
  if (pointerType === 'pen' || pointerType === 'mouse') {
    return 'allow';
  }

  if (prefs.palmRejectionMode === 'off') {
    return 'allow';
  }

  // Stylus-Only mode: fingers NEVER ink; they cleanly pan/scroll the document!
  if (prefs.palmRejectionMode === 'stylus-only') {
    return 'pan-only';
  }

  // Auto Smart Palm Rejection:
  const threshold = getPalmContactThresholdPx(prefs.palmSensitivity);
  const maxContact = Math.max(contactWidth || 0, contactHeight || 0);

  // 1. Large touch contact area (classic wrist/palm rest)
  if (maxContact >= threshold) {
    return 'reject';
  }

  // 2. Brief suppression window right after stylus lifted (prevents palm lingering)
  const suppressionMs =
    prefs.palmSensitivity === 'high' ? 1100 : prefs.palmSensitivity === 'low' ? 450 : 750;
  if (msSinceLastStylus >= 0 && msSinceLastStylus < suppressionMs) {
    // Reject lower-corner resting-hand touches even with small reported contact size (iOS Safari often reports 1px width)
    const inRestingSide =
      prefs.handedness === 'right'
        ? normalizedX > 0.52 && normalizedY > 0.45
        : normalizedX < 0.48 && normalizedY > 0.45;
    if (inRestingSide || maxContact >= threshold * 0.7) {
      return 'reject';
    }
  }

  // 3. High sensitivity also guards extreme resting-hand lower corner edge presses
  if (prefs.palmSensitivity === 'high' && maxContact >= 14) {
    const inCornerRest =
      prefs.handedness === 'right'
        ? normalizedX > 0.72 && normalizedY > 0.72
        : normalizedX < 0.28 && normalizedY > 0.72;
    if (inCornerRest) {
      return 'reject';
    }
  }

  return 'allow';
}

export interface TapSample {
  x: number;
  y: number;
  timeMs: number;
}

/**
 * Pure detector for Double-Tap-to-Undo gesture.
 * Two quick taps within 290ms and 22px of each other trigger undo.
 */
export function isDoubleTapUndoMatch(
  prevTap: TapSample | null,
  currentTap: TapSample,
  maxDelayMs = 290,
  maxDistancePx = 22
): boolean {
  if (!prevTap) return false;
  const dt = currentTap.timeMs - prevTap.timeMs;
  if (dt <= 0 || dt > maxDelayMs) return false;
  const dist = Math.hypot(currentTap.x - prevTap.x, currentTap.y - prevTap.y);
  return dist <= maxDistancePx;
}

export function loadUserPreferences(): UserPreferences {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ...DEFAULT_USER_PREFERENCES };
  }
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_USER_PREFERENCES };
    const parsed = JSON.parse(raw) as Partial<UserPreferences>;
    return {
      ...DEFAULT_USER_PREFERENCES,
      ...parsed,
    };
  } catch {
    return { ...DEFAULT_USER_PREFERENCES };
  }
}

export function saveUserPreferences(prefs: UserPreferences): boolean {
  if (typeof window === 'undefined' || !window.localStorage) {
    return false;
  }
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
    return true;
  } catch {
    return false;
  }
}
