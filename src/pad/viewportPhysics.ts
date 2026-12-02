import type { ScrollDirection } from './preferences';

export type TwoFingerIntent = 'undecided' | 'scroll' | 'zoom';

/**
 * Arbitrates 2-finger touch intent strictly with ZERO dead zone so:
 * - Natural 2-finger scrolling (even with slight involuntary finger spread/relaxation) locks cleanly
 *   into `'scroll'` and NEVER freezes or accidentally triggers zoom.
 * - Deliberate pinch/spread requires strong distance change dominating midpoint travel to lock
 *   into `'zoom'`, and NEVER fights against scroll.
 */
export function decideTwoFingerIntent(
  startDist: number,
  currDist: number,
  midTravelPx: number
): TwoFingerIntent {
  const safeStart = Math.max(1, startDist);
  const distChange = Math.abs(currDist - startDist);
  const scaleDelta = Math.abs(currDist / safeStart - 1);

  // Deliberate pinch/spread: distance change must be meaningful AND dominate translation
  if (distChange >= 22 && scaleDelta >= 0.11 && distChange >= midTravelPx * 0.85) {
    return 'zoom';
  }

  // Natural 2-finger scroll: locks cleanly once midpoint moves >= 8px without dominant pinch
  if (midTravelPx >= 8 && (distChange < 18 || midTravelPx >= distChange * 1.15)) {
    return 'scroll';
  }

  // Fallback resolution once total gesture energy is clearly past jitter threshold (guarantees ZERO dead-zone freeze!)
  if (distChange + midTravelPx >= 34) {
    return distChange >= midTravelPx * 0.85 && scaleDelta >= 0.09 ? 'zoom' : 'scroll';
  }

  return 'undecided';
}

export interface PanVelocitySample {
  readonly dx: number;
  readonly dy: number;
  readonly t: number;
}

/**
 * Computes jitter-free inertial pan velocity (px/ms) over a short sliding time window.
 * Prevents two-finger simultaneous pointermove events (dt < 2ms) from creating velocity spikes or freezes.
 */
export function computeSmoothedPanVelocity(
  samples: readonly PanVelocitySample[],
  nowMs: number,
  windowMs = 90
): { vx: number; vy: number } {
  if (samples.length === 0) return { vx: 0, vy: 0 };
  const last = samples[samples.length - 1];
  if (nowMs - last.t > 95) {
    return { vx: 0, vy: 0 };
  }

  const cutoff = nowMs - windowMs;
  let sumDx = 0;
  let sumDy = 0;
  let firstT = last.t;
  let count = 0;

  for (let i = samples.length - 1; i >= 0; i--) {
    const s = samples[i];
    if (s.t < cutoff && count > 0) break;
    sumDx += s.dx;
    sumDy += s.dy;
    firstT = s.t;
    count++;
  }

  const spanMs = Math.max(16, last.t - firstT);
  return {
    vx: sumDx / spanMs,
    vy: sumDy / spanMs,
  };
}

/**
 * Computes the new viewport scroll offsets after changing zoom from `prevZoom` to `nextZoom`
 * so the point under `(focalClientX, focalClientY)` remains visually anchored in place.
 */
export function computeAnchoredScroll(params: {
  scrollLeft: number;
  scrollTop: number;
  focalClientX: number;
  focalClientY: number;
  viewportLeft: number;
  viewportTop: number;
  prevZoom: number;
  nextZoom: number;
}): { scrollLeft: number; scrollTop: number } {
  const {
    scrollLeft,
    scrollTop,
    focalClientX,
    focalClientY,
    viewportLeft,
    viewportTop,
    prevZoom,
    nextZoom,
  } = params;

  const ratio = nextZoom / Math.max(0.01, prevZoom);
  const relX = focalClientX - viewportLeft;
  const relY = focalClientY - viewportTop;

  const contentX = scrollLeft + relX;
  const contentY = scrollTop + relY;

  return {
    scrollLeft: Math.max(0, Math.round(contentX * ratio - relX)),
    scrollTop: Math.max(0, Math.round(contentY * ratio - relY)),
  };
}

/**
 * Advances inertial scroll momentum cleanly across arbitrary frame rates (60Hz / 120Hz ProMotion).
 * Velocities are in CSS pixels per millisecond.
 */
export function stepMomentumVelocity(
  vx: number,
  vy: number,
  dtMs: number,
  frictionPer16Ms = 0.92,
  stopThreshold = 0.035
): { vx: number; vy: number; dx: number; dy: number; active: boolean } {
  const clampedDt = Math.max(1, Math.min(48, dtMs));
  const decay = Math.pow(frictionPer16Ms, clampedDt / 16.667);
  const nextVx = vx * decay;
  const nextVy = vy * decay;
  const speed = Math.hypot(nextVx, nextVy);

  if (speed < stopThreshold) {
    return { vx: 0, vy: 0, dx: 0, dy: 0, active: false };
  }

  return {
    vx: nextVx,
    vy: nextVy,
    dx: nextVx * clampedDt,
    dy: nextVy * clampedDt,
    active: true,
  };
}

/**
 * Determines whether a completed pan/swipe gesture should flip to the previous or next page.
 * When zoomed in (> 1.05x), panning stays inside the zoomed page unless the user is already
 * resting at the corresponding scroll boundary — preventing accidental page turns while inspecting zoomed notes.
 */
export function shouldTriggerEdgePageTurn(params: {
  scrollDirection: ScrollDirection;
  swipeDx: number;
  swipeDy: number;
  zoom: number;
  atLeftEdge: boolean;
  atRightEdge: boolean;
}): 'prev' | 'next' | null {
  const { scrollDirection, swipeDx, swipeDy, zoom, atLeftEdge, atRightEdge } = params;
  if (scrollDirection !== 'horizontal') return null;

  const absX = Math.abs(swipeDx);
  const absY = Math.abs(swipeDy);
  if (absX < 70 || absX < absY * 1.35) return null;

  const isZoomedIn = zoom > 1.05;
  if (swipeDx < 0) {
    // Swiping left -> next page
    return !isZoomedIn || atRightEdge ? 'next' : null;
  } else {
    // Swiping right -> previous page
    return !isZoomedIn || atLeftEdge ? 'prev' : null;
  }
}

export interface EdgeWheelTurnState {
  accumulatedDelta: number;
  lastEventMs: number;
  cooldownUntilMs: number;
}

export function createEdgeWheelTurnState(): EdgeWheelTurnState {
  return {
    accumulatedDelta: 0,
    lastEventMs: 0,
    cooldownUntilMs: 0,
  };
}

/**
 * Accumulates intentional wheel/trackpad overscroll at a page boundary and triggers at most
 * one smooth page turn per cooldown window (preventing trackpad inertia from skipping multiple pages).
 */
export function evaluateEdgeWheelTurn(params: {
  state: EdgeWheelTurnState;
  delta: number;
  atStartEdge: boolean;
  atEndEdge: boolean;
  nowMs: number;
  thresholdPx?: number;
  cooldownMs?: number;
}): { turn: 'prev' | 'next' | null; nextState: EdgeWheelTurnState } {
  const {
    state,
    delta,
    atStartEdge,
    atEndEdge,
    nowMs,
    thresholdPx = 135,
    cooldownMs = 520,
  } = params;

  // Ignore residual trackpad inertia during cooldown after a page turn
  if (nowMs < state.cooldownUntilMs) {
    return {
      turn: null,
      nextState: {
        accumulatedDelta: 0,
        lastEventMs: nowMs,
        cooldownUntilMs: state.cooldownUntilMs,
      },
    };
  }

  // Only accumulate when actively pushing past an edge
  const pushingNext = delta > 0 && atEndEdge;
  const pushingPrev = delta < 0 && atStartEdge;
  if (!pushingNext && !pushingPrev) {
    return {
      turn: null,
      nextState: {
        accumulatedDelta: 0,
        lastEventMs: nowMs,
        cooldownUntilMs: state.cooldownUntilMs,
      },
    };
  }

  // Reset accumulator if user paused (> 240ms) or reversed direction
  const sameDirection =
    (state.accumulatedDelta >= 0 && delta > 0) ||
    (state.accumulatedDelta <= 0 && delta < 0);
  const base =
    nowMs - state.lastEventMs > 240 || !sameDirection ? 0 : state.accumulatedDelta;
  const nextAccum = base + delta;

  if (nextAccum >= thresholdPx) {
    return {
      turn: 'next',
      nextState: {
        accumulatedDelta: 0,
        lastEventMs: nowMs,
        cooldownUntilMs: nowMs + cooldownMs,
      },
    };
  }

  if (nextAccum <= -thresholdPx) {
    return {
      turn: 'prev',
      nextState: {
        accumulatedDelta: 0,
        lastEventMs: nowMs,
        cooldownUntilMs: nowMs + cooldownMs,
      },
    };
  }

  return {
    turn: null,
    nextState: {
      accumulatedDelta: nextAccum,
      lastEventMs: nowMs,
      cooldownUntilMs: state.cooldownUntilMs,
    },
  };
}

/**
 * Minimal GoodNotes-style vertical gap between consecutive document sheets (in CSS pixels).
 */
export const GOODNOTES_PAGE_GAP_PX = 10;

export interface PageDimensionLike {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly rotation?: 0 | 90 | 180 | 270;
}

export interface VerticalPageLayout {
  readonly pageId: string;
  readonly index: number;
  readonly effectiveWidth: number;
  readonly effectiveHeight: number;
  readonly displayWidth: number;
  readonly displayHeight: number;
  readonly top: number;
  readonly bottom: number;
}

export interface VerticalStackLayoutResult {
  readonly items: VerticalPageLayout[];
  readonly totalHeight: number;
  readonly maxWidth: number;
  readonly gapPx: number;
}

/**
 * Computes deterministic vertical positions & display sizes for a continuous GoodNotes-style
 * multi-page vertical stack with minimal inter-page spacing.
 */
export function computeVerticalPageStackLayout(
  pages: readonly PageDimensionLike[],
  baseFitWidth: number,
  zoom: number,
  gapPx = GOODNOTES_PAGE_GAP_PX
): VerticalStackLayoutResult {
  const safeBase = Math.max(120, baseFitWidth);
  const safeZoom = Math.max(0.25, zoom);
  const items: VerticalPageLayout[] = [];
  let cursorY = 0;
  let maxWidth = 0;

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const quarter = p.rotation === 90 || p.rotation === 270;
    const effectiveWidth = Math.max(1, quarter ? p.height : p.width);
    const effectiveHeight = Math.max(1, quarter ? p.width : p.height);
    const aspect = effectiveHeight / effectiveWidth;
    const displayWidth = Math.round(safeBase * safeZoom);
    const displayHeight = Math.round(displayWidth * aspect);

    const top = cursorY;
    const bottom = top + displayHeight;
    items.push({
      pageId: p.id,
      index: i,
      effectiveWidth,
      effectiveHeight,
      displayWidth,
      displayHeight,
      top,
      bottom,
    });

    if (displayWidth > maxWidth) maxWidth = displayWidth;
    cursorY = bottom + (i < pages.length - 1 ? gapPx : 0);
  }

  return {
    items,
    totalHeight: cursorY,
    maxWidth,
    gapPx,
  };
}

/**
 * Determines which page in a continuous vertical stack should be active based on scroll position.
 * Uses viewport overlap + hysteresis so hovering right on the 10px seam between two pages never flickers.
 */
export function findDominantVisiblePageId(params: {
  items: readonly VerticalPageLayout[];
  scrollTop: number;
  viewportHeight: number;
  topPadding: number;
  currentActivePageId: string;
  hysteresisPx?: number;
}): string {
  const {
    items,
    scrollTop,
    viewportHeight,
    topPadding,
    currentActivePageId,
    hysteresisPx = 28,
  } = params;

  if (items.length === 0) return currentActivePageId;
  if (items.length === 1) return items[0].pageId;

  const viewTop = scrollTop - topPadding;
  const viewBottom = viewTop + Math.max(1, viewportHeight);
  // Focal reading/writing band is slightly above vertical center (42% from top)
  const focalY = viewTop + Math.max(1, viewportHeight) * 0.42;

  let bestId = currentActivePageId;
  let bestScore = -1;
  let currentScore = -1;

  for (const item of items) {
    const overlapTop = Math.max(viewTop, item.top);
    const overlapBottom = Math.min(viewBottom, item.bottom);
    const visiblePx = Math.max(0, overlapBottom - overlapTop);
    // Give a small bonus if the focal band lies inside this page
    const containsFocal = focalY >= item.top && focalY <= item.bottom ? 36 : 0;
    const score = visiblePx + containsFocal;

    if (item.pageId === currentActivePageId) {
      currentScore = score;
    }
    if (score > bestScore) {
      bestScore = score;
      bestId = item.pageId;
    }
  }

  if (bestId !== currentActivePageId && currentScore >= 0 && bestScore - currentScore < hysteresisPx) {
    return currentActivePageId;
  }

  return bestId;
}

/**
 * Computes exact anchored scroll offsets when zooming a continuous vertical multi-page stack,
 * accounting for constant inter-page gaps so pages deep in the document never drift vertically.
 */
export function computeVerticalStackAnchoredScroll(params: {
  prevItems: readonly VerticalPageLayout[];
  nextItems: readonly VerticalPageLayout[];
  scrollLeft: number;
  scrollTop: number;
  focalClientX: number;
  focalClientY: number;
  viewportLeft: number;
  viewportTop: number;
  viewportClientWidth: number;
  padLeft: number;
  padTop: number;
  panDx?: number;
  panDy?: number;
}): { scrollLeft: number; scrollTop: number } {
  const {
    prevItems,
    nextItems,
    scrollLeft,
    scrollTop,
    focalClientX,
    focalClientY,
    viewportLeft,
    viewportTop,
    viewportClientWidth,
    padLeft,
    padTop,
    panDx = 0,
    panDy = 0,
  } = params;

  const relX = focalClientX - viewportLeft;
  const relY = focalClientY - viewportTop;

  if (prevItems.length === 0 || nextItems.length === 0) {
    return {
      scrollLeft: Math.max(0, Math.round(scrollLeft - panDx)),
      scrollTop: Math.max(0, Math.round(scrollTop - panDy)),
    };
  }

  const stackY = scrollTop + relY - padTop;
  // Find the page containing stackY (or nearest page if focal point sits in a 10px gap)
  let targetIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < prevItems.length; i++) {
    const it = prevItems[i];
    if (stackY >= it.top && stackY <= it.bottom) {
      targetIdx = i;
      break;
    }
    const dist = stackY < it.top ? it.top - stackY : stackY - it.bottom;
    if (dist < bestDist) {
      bestDist = dist;
      targetIdx = i;
    }
  }

  const prevPage = prevItems[targetIdx];
  const nextPage = nextItems[Math.min(targetIdx, nextItems.length - 1)];

  const v = (stackY - prevPage.top) / Math.max(1, prevPage.displayHeight);
  const newStackY = nextPage.top + v * nextPage.displayHeight;
  const nextScrollTop = Math.max(0, Math.round(padTop + newStackY - relY - panDy));

  const prevOffsetLeft = Math.max(padLeft, (viewportClientWidth - prevPage.displayWidth) * 0.5);
  const nextOffsetLeft = Math.max(padLeft, (viewportClientWidth - nextPage.displayWidth) * 0.5);
  const u = (scrollLeft + relX - prevOffsetLeft) / Math.max(1, prevPage.displayWidth);
  const nextScrollLeft = Math.max(
    0,
    Math.round(nextOffsetLeft + u * nextPage.displayWidth - relX - panDx)
  );

  return { scrollLeft: nextScrollLeft, scrollTop: nextScrollTop };
}

/**
 * Smooth cubic ease-out curve for programmatic page jumps (0..1 -> 0..1).
 */
export function easeOutCubic(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - clamped, 3);
}

/**
 * Frame-rate-independent exponential ease-out interpolation step for silky smooth wheel scrolling.
 */
export function stepEasedScroll(
  current: number,
  target: number,
  dtMs: number,
  lambda = 14,
  snapEpsilon = 0.4
): { value: number; settled: boolean } {
  const diff = target - current;
  if (Math.abs(diff) <= snapEpsilon) {
    return { value: target, settled: true };
  }
  const dtSec = Math.max(0.001, Math.min(0.05, dtMs / 1000));
  const alpha = 1 - Math.exp(-lambda * dtSec);
  const next = current + diff * alpha;
  if (Math.abs(target - next) <= snapEpsilon) {
    return { value: target, settled: true };
  }
  return { value: next, settled: false };
}

/**
 * Identifies discrete notched mouse-wheel events vs fine continuous trackpad streams.
 * Discrete mouse wheels get eased smoothly; fine trackpads keep zero-latency native momentum.
 */
export function isDiscreteWheelEvent(
  deltaMode: number,
  deltaX: number,
  deltaY: number
): boolean {
  if (deltaMode !== 0) return true;
  const absY = Math.abs(deltaY);
  const absX = Math.abs(deltaX);
  // Typical desktop mouse wheels emit integer notches >= 40px (e.g. 53, 100, 120) with deltaX === 0
  if (absX === 0 && absY >= 40 && Number.isInteger(deltaY)) {
    return true;
  }
  return false;
}


