import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeEphemeralStrokeOpacity,
  pruneEphemeralStrokes,
  type EphemeralTimerStroke,
} from './timerPen';
import {
  DEFAULT_USER_PREFERENCES,
  evaluatePalmRejection,
  isDoubleTapUndoMatch,
} from './preferences';
import {
  createDefaultLibrary,
  filterAndSortLibraryItems,
  moveItemToTrashInLibrary,
  restoreItemFromTrashInLibrary,
  toggleFavoriteInLibrary,
} from './library';
import { DEFAULT_TOOL_SETTINGS, TIMER_PEN_COLORS } from './types';

function makeTimerStroke(
  id: number,
  finishedAt: number | null,
  durationMs = 5000
): EphemeralTimerStroke {
  return {
    id,
    pageId: 'page-1',
    color: '#6D28D9',
    lineWidth: 2.8,
    pointerType: 'pen',
    coords: new Float32Array([10, 10, 50, 50]),
    pointCount: 2,
    finishedAt,
    durationMs,
  };
}

test('Timer Pen per-stroke opacity holds solid then fades smoothly to 0', () => {
  const s = makeTimerStroke(1, 1000, 5000);
  // 2s elapsed -> 3s left (> 1s fade window) -> full opacity
  assert.equal(computeEphemeralStrokeOpacity(s, 3000, 'per-stroke', null, false, 1000), 1);
  // 4.5s elapsed -> 0.5s left -> 50% opacity
  const mid = computeEphemeralStrokeOpacity(s, 5500, 'per-stroke', null, false, 1000);
  assert.ok(Math.abs(mid - 0.5) < 0.01);
  // 5.1s elapsed -> expired -> 0 opacity
  assert.equal(computeEphemeralStrokeOpacity(s, 6100, 'per-stroke', null, false, 1000), 0);
});

test('Timer Pen group mode keeps earlier strokes alive while user continues writing', () => {
  const s1 = makeTimerStroke(1, 1000, 3000);
  const s2 = makeTimerStroke(2, 3500, 3000);
  // At t=4500, s1 would have expired in per-stroke mode, but groupAnchor=3500 keeps both alive!
  const res = pruneEphemeralStrokes([s1, s2], 4500, 'group', 3500, false);
  assert.equal(res.kept.length, 2);
  assert.equal(res.expiredCount, 0);
  assert.equal(res.maxRemainingMs, 2000);

  // At t=6600 (3.1s after groupAnchor), both expire together
  const resAfter = pruneEphemeralStrokes([s1, s2], 6600, 'group', 3500, false);
  assert.equal(resAfter.kept.length, 0);
  assert.equal(resAfter.expiredCount, 2);
});

test('Timer Pen supports laser and color-pen styles with expanded vibrant color palette', () => {
  assert.equal(DEFAULT_TOOL_SETTINGS.timerPenStyle, 'pen');
  assert.ok(TIMER_PEN_COLORS.length >= 8);
  assert.ok(TIMER_PEN_COLORS.some((c) => c.hex === '#EF4444'));
  assert.ok(TIMER_PEN_COLORS.some((c) => c.hex === '#06B6D4'));

  const laserStroke: EphemeralTimerStroke = {
    ...makeTimerStroke(10, 2000, 2000),
    color: '#EF4444',
    style: 'laser',
  };
  assert.equal(laserStroke.style, 'laser');
  // 0.5s after release on a 2s laser timer -> still full opacity
  assert.equal(computeEphemeralStrokeOpacity(laserStroke, 2500, 'per-stroke', null, false, 1000), 1);
  // 2.1s after release -> fully auto-erased
  assert.equal(computeEphemeralStrokeOpacity(laserStroke, 4100, 'per-stroke', null, false, 1000), 0);
});

test('Smart Palm Rejection handles Auto, Stylus-Only, and Off modes accurately', () => {
  // Default palm rejection mode must be Stylus Only
  assert.equal(DEFAULT_USER_PREFERENCES.palmRejectionMode, 'stylus-only');

  // Stylus always allowed
  assert.equal(
    evaluatePalmRejection({
      pointerType: 'pen',
      contactWidth: 40,
      contactHeight: 40,
      normalizedX: 0.9,
      normalizedY: 0.9,
      msSinceLastStylus: 0,
      prefs: { ...DEFAULT_USER_PREFERENCES, palmRejectionMode: 'stylus-only' },
    }),
    'allow'
  );

  // Stylus-only mode turns touch into pan-only (never draws ink)
  assert.equal(
    evaluatePalmRejection({
      pointerType: 'touch',
      contactWidth: 8,
      contactHeight: 8,
      normalizedX: 0.5,
      normalizedY: 0.5,
      msSinceLastStylus: 5000,
      prefs: { ...DEFAULT_USER_PREFERENCES, palmRejectionMode: 'stylus-only' },
    }),
    'pan-only'
  );

  // Auto mode rejects wide palm contact
  assert.equal(
    evaluatePalmRejection({
      pointerType: 'touch',
      contactWidth: 32,
      contactHeight: 28,
      normalizedX: 0.5,
      normalizedY: 0.5,
      msSinceLastStylus: 5000,
      prefs: { ...DEFAULT_USER_PREFERENCES, palmRejectionMode: 'auto', palmSensitivity: 'medium' },
    }),
    'reject'
  );

  // Auto mode rejects right-hand resting touch shortly after stylus use
  assert.equal(
    evaluatePalmRejection({
      pointerType: 'touch',
      contactWidth: 1,
      contactHeight: 1,
      normalizedX: 0.75,
      normalizedY: 0.75,
      msSinceLastStylus: 250,
      prefs: { ...DEFAULT_USER_PREFERENCES, palmRejectionMode: 'auto', handedness: 'right' },
    }),
    'reject'
  );

  // Off mode allows touch freely
  assert.equal(
    evaluatePalmRejection({
      pointerType: 'touch',
      contactWidth: 40,
      contactHeight: 40,
      normalizedX: 0.8,
      normalizedY: 0.8,
      msSinceLastStylus: 100,
      prefs: { ...DEFAULT_USER_PREFERENCES, palmRejectionMode: 'off' },
    }),
    'allow'
  );
});

test('Double-Tap-to-Undo gesture matches quick same-spot taps and ignores slow or distant taps', () => {
  const first = { x: 120, y: 200, timeMs: 1000 };
  assert.equal(isDoubleTapUndoMatch(first, { x: 125, y: 204, timeMs: 1180 }), true);
  assert.equal(isDoubleTapUndoMatch(first, { x: 125, y: 204, timeMs: 1450 }), false);
  assert.equal(isDoubleTapUndoMatch(first, { x: 200, y: 200, timeMs: 1150 }), false);
  assert.equal(isDoubleTapUndoMatch(null, { x: 120, y: 200, timeMs: 1100 }), false);
});

test('GoodNotes Home Library supports favorites, folders, search, and trash/restore', () => {
  const lib = createDefaultLibrary(10000);
  const all = filterAndSortLibraryItems(lib.items, 'all', '', 'date');
  assert.equal(all.length, 4);

  const favs = filterAndSortLibraryItems(lib.items, 'favorites', '', 'date');
  assert.equal(favs.length, 2);

  const searchRes = filterAndSortLibraryItems(lib.items, 'all', 'cornell', 'date');
  assert.equal(searchRes.length, 1);
  assert.equal(searchRes[0].template, 'cornell');

  const trashed = moveItemToTrashInLibrary(lib, 'lib-ruled-1');
  assert.equal(filterAndSortLibraryItems(trashed.items, 'all', '', 'date').length, 3);
  assert.equal(filterAndSortLibraryItems(trashed.items, 'trash', '', 'date').length, 1);

  const restored = restoreItemFromTrashInLibrary(trashed, 'lib-ruled-1');
  assert.equal(filterAndSortLibraryItems(restored.items, 'all', '', 'date').length, 4);

  const toggled = toggleFavoriteInLibrary(restored, 'lib-ruled-1');
  assert.equal(filterAndSortLibraryItems(toggled.items, 'favorites', '', 'date').length, 3);
});

import {
  GOODNOTES_PAGE_GAP_PX,
  computeAnchoredScroll,
  computeSmoothedPanVelocity,
  computeVerticalPageStackLayout,
  computeVerticalStackAnchoredScroll,
  createEdgeWheelTurnState,
  decideTwoFingerIntent,
  easeOutCubic,
  evaluateEdgeWheelTurn,
  findDominantVisiblePageId,
  isDiscreteWheelEvent,
  shouldTriggerEdgePageTurn,
  stepEasedScroll,
  stepMomentumVelocity,
} from './viewportPhysics';

test('Two-finger gesture arbitrator locks cleanly to scroll or zoom with zero dead-zone freeze', () => {
  // Small jitter stays undecided
  assert.equal(decideTwoFingerIntent(180, 184, 5), 'undecided');
  // Fingers translating 24px together with slight 6px distance drift -> pure scroll (NO zoom!)
  assert.equal(decideTwoFingerIntent(180, 186, 24), 'scroll');
  // Natural 2-finger scroll with involuntary 16px finger relaxation while dragging 40px -> MUST lock scroll (no freeze, no false zoom!)
  assert.equal(decideTwoFingerIntent(110, 126, 40), 'scroll');
  // Larger 2-finger scroll with 20px finger drift while dragging 50px -> still pure scroll
  assert.equal(decideTwoFingerIntent(140, 160, 50), 'scroll');
  // Deliberate 35px spread with small 10px midpoint drift -> pure zoom (NO scroll fight!)
  assert.equal(decideTwoFingerIntent(160, 195, 10), 'zoom');
  // Sustained movement always exits undecided (no dead zone)
  assert.notEqual(decideTwoFingerIntent(120, 137, 19), 'undecided');
});

test('Smoothed pan velocity prevents twin-finger sub-ms spikes and zeroes out after pause', () => {
  // Rapid twin-finger pointermove events arriving 0.2ms apart should compute realistic velocity (~0.75 px/ms, NOT 30 px/ms!)
  const samples = [
    { dx: 0, dy: -6, t: 1000 },
    { dx: 0, dy: -6, t: 1000.2 },
    { dx: 0, dy: -12, t: 1016 },
    { dx: 0, dy: -12, t: 1032 },
  ];
  const vel = computeSmoothedPanVelocity(samples, 1036);
  assert.ok(vel.vy < -0.5 && vel.vy > -2.0, `Expected realistic vy, got ${vel.vy}`);

  // If user held fingers still > 95ms before lifting -> zero momentum glide
  const paused = computeSmoothedPanVelocity(samples, 1180);
  assert.equal(paused.vx, 0);
  assert.equal(paused.vy, 0);
});

test('Focal zoom anchoring keeps the content under the pinch midpoint stationary', () => {
  const anchored = computeAnchoredScroll({
    scrollLeft: 100,
    scrollTop: 200,
    focalClientX: 300,
    focalClientY: 400,
    viewportLeft: 50,
    viewportTop: 100,
    prevZoom: 1,
    nextZoom: 2,
  });
  // relX = 250 -> contentX = 350 -> scaled = 700 -> new scrollLeft = 450
  // relY = 300 -> contentY = 500 -> scaled = 1000 -> new scrollTop = 700
  assert.equal(anchored.scrollLeft, 450);
  assert.equal(anchored.scrollTop, 700);
});

test('Inertial scroll momentum decays smoothly and terminates cleanly below threshold', () => {
  const step1 = stepMomentumVelocity(0, -1.2, 16.667);
  assert.equal(step1.active, true);
  assert.ok(step1.dy < 0);
  assert.ok(Math.abs(step1.vy) < 1.2);

  const stopped = stepMomentumVelocity(0.01, 0.01, 16.667);
  assert.equal(stopped.active, false);
  assert.equal(stopped.dx, 0);
  assert.equal(stopped.dy, 0);
});

test('Horizontal edge page turn respects zoomed-in inspection vs fit-width paging', () => {
  // At fit width (1.0x), swiping left turns to next page
  assert.equal(
    shouldTriggerEdgePageTurn({
      scrollDirection: 'horizontal',
      swipeDx: -110,
      swipeDy: 15,
      zoom: 1.0,
      atLeftEdge: false,
      atRightEdge: false,
    }),
    'next'
  );
  // When zoomed in (1.75x) and NOT at right edge, swiping left pans instead of flipping page
  assert.equal(
    shouldTriggerEdgePageTurn({
      scrollDirection: 'horizontal',
      swipeDx: -110,
      swipeDy: 10,
      zoom: 1.75,
      atLeftEdge: false,
      atRightEdge: false,
    }),
    null
  );
  // When zoomed in AND already at right edge, swiping left turns to next page
  assert.equal(
    shouldTriggerEdgePageTurn({
      scrollDirection: 'horizontal',
      swipeDx: -110,
      swipeDy: 10,
      zoom: 1.75,
      atLeftEdge: false,
      atRightEdge: true,
    }),
    'next'
  );
});

test('Edge wheel overscroll turns one page at boundary and suppresses inertia bounce during cooldown', () => {
  let state = createEdgeWheelTurnState();
  // Mid-page scroll never turns page
  const mid = evaluateEdgeWheelTurn({
    state,
    delta: 200,
    atStartEdge: false,
    atEndEdge: false,
    nowMs: 1000,
  });
  assert.equal(mid.turn, null);
  state = mid.nextState;

  // Pushing past bottom edge accumulates until threshold (135px)
  const stepA = evaluateEdgeWheelTurn({
    state,
    delta: 75,
    atStartEdge: false,
    atEndEdge: true,
    nowMs: 1050,
  });
  assert.equal(stepA.turn, null);
  state = stepA.nextState;

  const stepB = evaluateEdgeWheelTurn({
    state,
    delta: 70,
    atStartEdge: false,
    atEndEdge: true,
    nowMs: 1100,
  });
  assert.equal(stepB.turn, 'next');
  state = stepB.nextState;

  // Residual inertia within cooldown window (520ms) is ignored so it never double-skips
  const duringCooldown = evaluateEdgeWheelTurn({
    state,
    delta: 240,
    atStartEdge: false,
    atEndEdge: true,
    nowMs: 1300,
  });
  assert.equal(duringCooldown.turn, null);

  // Pushing past top edge after cooldown triggers 'prev'
  const prevTurn = evaluateEdgeWheelTurn({
    state: duringCooldown.nextState,
    delta: -150,
    atStartEdge: true,
    atEndEdge: false,
    nowMs: 1700,
  });
  assert.equal(prevTurn.turn, 'prev');
});

test('GoodNotes continuous vertical stack lays out pages with minimal 10px gap and tracks rotation', () => {
  const layout = computeVerticalPageStackLayout(
    [
      { id: 'p1', width: 612, height: 792, rotation: 0 },
      { id: 'p2', width: 612, height: 792, rotation: 90 },
      { id: 'p3', width: 612, height: 792, rotation: 0 },
    ],
    612,
    1.0
  );
  assert.equal(layout.gapPx, GOODNOTES_PAGE_GAP_PX);
  assert.equal(GOODNOTES_PAGE_GAP_PX, 10);
  assert.equal(layout.items.length, 3);
  assert.equal(layout.items[0].top, 0);
  assert.equal(layout.items[0].displayHeight, 792);
  // Exact 10px minimal GoodNotes gap between Page 1 and Page 2
  assert.equal(layout.items[1].top - layout.items[0].bottom, 10);
  // 90° rotated page swaps aspect ratio cleanly
  assert.ok(layout.items[1].displayHeight < layout.items[1].displayWidth);
  assert.equal(layout.items[2].top - layout.items[1].bottom, 10);
  assert.equal(layout.totalHeight, layout.items[2].bottom);
});

test('Dominant visible page detection switches smoothly on scroll and prevents seam flicker', () => {
  const layout = computeVerticalPageStackLayout(
    [
      { id: 'p1', width: 600, height: 800 },
      { id: 'p2', width: 600, height: 800 },
      { id: 'p3', width: 600, height: 800 },
    ],
    600,
    1.0
  );
  // At top of Page 1 -> p1
  assert.equal(
    findDominantVisiblePageId({
      items: layout.items,
      scrollTop: 0,
      viewportHeight: 700,
      topPadding: 12,
      currentActivePageId: 'p1',
    }),
    'p1'
  );
  // Scrolled clearly into Page 2 -> p2
  assert.equal(
    findDominantVisiblePageId({
      items: layout.items,
      scrollTop: 720,
      viewportHeight: 700,
      topPadding: 12,
      currentActivePageId: 'p1',
    }),
    'p2'
  );
  // Scrolled deep into Page 3 -> p3
  assert.equal(
    findDominantVisiblePageId({
      items: layout.items,
      scrollTop: 1550,
      viewportHeight: 700,
      topPadding: 12,
      currentActivePageId: 'p2',
    }),
    'p3'
  );
});

test('Vertical stack focal zoom anchoring keeps exact point on Page 2 stationary across constant 10px gaps', () => {
  const pages = [
    { id: 'p1', width: 600, height: 800 },
    { id: 'p2', width: 600, height: 800 },
  ];
  const prev = computeVerticalPageStackLayout(pages, 600, 1.0, 10);
  const next = computeVerticalPageStackLayout(pages, 600, 2.0, 10);
  // Focal point sits at midpoint of Page 2: stackY = 810 + 400 = 1210
  // If padTop = 12, relY = 300 -> scrollTop = 1210 + 12 - 300 = 922
  const anchored = computeVerticalStackAnchoredScroll({
    prevItems: prev.items,
    nextItems: next.items,
    scrollLeft: 0,
    scrollTop: 922,
    focalClientX: 500,
    focalClientY: 350,
    viewportLeft: 0,
    viewportTop: 50,
    viewportClientWidth: 1000,
    padLeft: 24,
    padTop: 12,
  });
  // At 2.0x zoom, Page 2 top is 1600 + 10 = 1610, height = 1600 -> midpoint is 1610 + 800 = 2410
  // Expected scrollTop = 12 + 2410 - 300 = 2122 (zero drift from constant 10px gap!)
  assert.equal(anchored.scrollTop, 2122);
});

test('Eased scrolling helpers decelerate monotonically and distinguish mouse wheel vs trackpad', () => {
  assert.equal(easeOutCubic(0), 0);
  assert.equal(easeOutCubic(1), 1);
  assert.ok(easeOutCubic(0.5) > 0.8); // fast start, silky ease-out tail

  const s1 = stepEasedScroll(0, 200, 16.667, 13.5);
  assert.equal(s1.settled, false);
  assert.ok(s1.value > 25 && s1.value < 80);

  const sSnap = stepEasedScroll(199.8, 200, 16.667, 13.5, 0.4);
  assert.equal(sSnap.settled, true);
  assert.equal(sSnap.value, 200);

  // Discrete mouse wheel notches vs smooth fine trackpad deltas
  assert.equal(isDiscreteWheelEvent(0, 0, 100), true);
  assert.equal(isDiscreteWheelEvent(1, 0, 3), true);
  assert.equal(isDiscreteWheelEvent(0, 0, 8), false);
  assert.equal(isDiscreteWheelEvent(0, 4.5, 12.25), false);
});



