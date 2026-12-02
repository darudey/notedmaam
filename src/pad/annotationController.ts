import {
  clearTransparentLayer,
  configureCanvasContext,
  drawCompleteStroke,
  drawDotXY,
  drawEphemeralTimerStroke,
  drawIncrementalStroke,
  drawLassoOverlay,
  drawShapeAnnotation,
  drawStudyTape,
  drawZoomTargetBox,
  finalizeIncrementalStroke,
  prepareIncrementalStrokeContext,
  redrawPageAnnotations,
} from './canvasRenderer';
import {
  classifyFreehandShape,
  computeCanvasBackingSize,
  computeStrokesBounds,
  snapPointToRulerEdge,
  type RecognizedShape,
} from './geometry';
import {
  DEFAULT_USER_PREFERENCES,
  evaluatePalmRejection,
  isDoubleTapUndoMatch,
  type TapSample,
  type UserPreferences,
} from './preferences';
import {
  computeEphemeralStrokeOpacity,
  pruneEphemeralStrokes,
  TIMER_PEN_FADE_MS,
  type EphemeralTimerStroke,
  type TimerPenStatusSnapshot,
} from './timerPen';
import {
  computeSmoothedPanVelocity,
  decideTwoFingerIntent,
  type PanVelocitySample,
  type TwoFingerIntent,
} from './viewportPhysics';
import type { PageAnnotationStore } from './pageHistory';
import {
  DEFAULT_PEN_CONFIG,
  DEFAULT_RULER_STATE,
  DEFAULT_TOOL_SETTINGS,
  type BoundingBox,
  type CanvasDimensions,
  type PadMetrics,
  type PadStatus,
  type PageRect,
  type PointerInputType,
  type RectLike,
  type RulerState,
  type ShapeAnnotation,
  type Stroke,
  type StudyTapeAnnotation,
  type ToolSettings,
} from './types';

const PALM_TAKEOVER_WINDOW_MS = 100;
const PALM_TAKEOVER_MAX_POINTS = 3;
const STYLUS_PALM_SUPPRESSION_MS = 600;
const HOLD_TO_SNAP_DELAY_MS = 480;

export interface LassoSelectionState {
  strokeIds: number[];
  bounds: BoundingBox;
}

export interface AnnotationControllerHooks {
  onStatusChange?: (status: PadStatus) => void;
  onMetricsChange?: (metrics: PadMetrics) => void;
  onHistoryStateChange?: (state: {
    hasAnnotations: boolean;
    canUndo: boolean;
    canRedo: boolean;
    tapeTotal: number;
    tapeRevealed: number;
    syncOverlays: boolean;
  }) => void;
  onAnnotationsMutated?: () => void;
  onLassoSelectionChange?: (selection: LassoSelectionState | null) => void;
  onTextPlaceRequest?: (pageX: number, pageY: number) => void;
  onElementPlaceRequest?: (pageX: number, pageY: number) => void;
  onAutoDeselectEraser?: () => void;
  onPinchStart?: (centerX: number, centerY: number) => void;
  onPinchPreview?: (
    liveScale: number,
    anchorX: number,
    anchorY: number,
    panDx: number,
    panDy: number
  ) => void;
  onPinchCommit?: (finalScale: number, focalX: number, focalY: number) => void;
  onPanStart?: () => void;
  onPanDelta?: (dx: number, dy: number) => void;
  onPanEnd?: (vx: number, vy: number, totalDx: number, totalDy: number) => void;
  onPageSwipe?: (direction: 'prev' | 'next') => void;
  onAutoShapeSnapped?: (kind: string) => void;
  onGestureFeedback?: (message: string) => void;
  onTimerPenStateChange?: (state: TimerPenStatusSnapshot) => void;
}

/**
 * High-performance imperative controller for GoodNotes-style PDF annotation.
 *
 * - Keeps React 100% out of pointermove for Pen, Highlighter, Eraser, Shapes, Tape & Lasso
 * - Synchronous O(1) incremental drawing for Pen (Ballpen, Fountain, Dashed) on inkCanvas
 * - GoodNotes "Hold to Snap" Auto-Shape recognition after 480ms stillness
 * - Magnetic Ruler straightedge snapping along the interactive Ruler's top edge
 * - Whole-Stroke AND Precision (stroke-splitting) Eraser + optional Auto-Deselect
 * - GoodNotes Study Tape (swipe to cover answers, tap to peek/hide, opaque over PDF text)
 * - Read-Only reading mode + 2-finger pinch-to-zoom & pan + full iOS Safari hardening
 */
export class AnnotationController {
  private readonly inkCanvas: HTMLCanvasElement;
  private readonly overlayCanvas: HTMLCanvasElement;
  private readonly inkCtx: CanvasRenderingContext2D;
  private readonly overlayCtx: CanvasRenderingContext2D;
  private store: PageAnnotationStore;
  private readonly hooks: AnnotationControllerHooks;

  private settings: ToolSettings = { ...DEFAULT_TOOL_SETTINGS };
  private prefs: UserPreferences = { ...DEFAULT_USER_PREFERENCES };
  private ruler: RulerState = { ...DEFAULT_RULER_STATE };
  private readOnly = false;
  private rulerStrokeLocked = false;
  private activeForcePan = false;
  private pageWidth = 612;
  private pageHeight = 792;
  private dimensions: CanvasDimensions = {
    cssWidth: 612,
    cssHeight: 792,
    pixelWidth: 612,
    pixelHeight: 792,
    dpr: 1,
  };
  private cachedRect: RectLike = { left: 0, top: 0, width: 612, height: 792 };
  private rectDirty = true;
  private overlayRafId: number | null = null;
  private pendingEraserPos: { x: number; y: number } | undefined = undefined;
  private inkStylePrepared = false;

  // Pointer & touch gesture tracking (viewport-wide, anti-freeze & strictly arbitrated)
  private viewportEl: HTMLElement | null = null;
  private activePointerId: number | null = null;
  private viewportPanPointerId: number | null = null;
  private readonly activeTouches = new Map<number, { x: number; y: number; lastSeenMs: number }>();
  private gestureTouchIds: [number, number] | null = null;
  private twoFingerIntent: TwoFingerIntent = 'undecided';
  private postTwoFingerCooldownUntilMs = 0;
  private pinchStartDist = 0;
  private pinchStartMidX = 0;
  private pinchStartMidY = 0;
  private pinchPrevMidX = 0;
  private pinchPrevMidY = 0;
  private pinchLastScale = 1;
  private twoFingerTapStartMs = 0;
  private twoFingerTapMoved = false;
  private panLastClientX = 0;
  private panLastClientY = 0;
  private panStartClientX = 0;
  private panStartClientY = 0;
  private panTotalMove = 0;
  private panDownPageX = 0;
  private panDownPageY = 0;
  private panSamples: PanVelocitySample[] = [];

  // Double-tap-to-undo tracking
  private pointerDownClientX = 0;
  private pointerDownClientY = 0;
  private pointerDownTimeMs = 0;
  private pointerMaxTravelPx = 0;
  private lastTapSample: (TapSample & { createdUndoableStroke: boolean }) | null = null;

  private renderedIndex = -1;
  private initialDotDrawn = false;
  private lastPointerType: PointerInputType | null = null;
  private lastPenTimestamp = -Infinity;
  private lastMetricsEmitTime = 0;
  private diagnosticsEnabled = false;
  private destroyed = false;

  // Hold-to-Snap Auto-Shape state (single-timer zero-churn tracking)
  private holdSnapTimer: number | null = null;
  private holdAnchorX = 0;
  private holdAnchorY = 0;
  private holdMovedAtMs = 0;
  private snappedShapeDraft: RecognizedShape | null = null;

  // Tool transient states
  private erasedStrokesBatch: Stroke[] = [];
  private erasedAddedStrokesBatch: Stroke[] = [];
  private erasedShapesBatch: ShapeAnnotation[] = [];
  private erasedTapesBatch: StudyTapeAnnotation[] = [];
  private erasedUsedPrecision = false;
  private shapeDraft: { x1: number; y1: number; x2: number; y2: number } | null = null;
  private tapeDraft: {
    startX: number;
    startY: number;
    currX: number;
    currY: number;
    moved: boolean;
  } | null = null;

  // Zoom Window target frame displayed on main page
  private zoomTargetRect: PageRect | null = null;

  // Lasso state
  private lassoCoords: Float32Array | null = null;
  private lassoCount = 0;
  private selectedStrokeIds: number[] = [];
  private selectionBounds: BoundingBox | null = null;
  private lassoDragging = false;
  private lassoDragLastX = 0;
  private lassoDragLastY = 0;
  private lassoDragTotalDx = 0;
  private lassoDragTotalDy = 0;

  // Ephemeral Auto-Erase Timer Pen state
  private timerStrokes: EphemeralTimerStroke[] = [];
  private activeTimerStroke: EphemeralTimerStroke | null = null;
  private timerGroupAnchorMs: number | null = null;
  private timerNextId = 1;
  private timerRafId: number | null = null;
  private lastTimerEmitMs = 0;

  // History notification memoization
  private lastHasAnnotations = false;
  private lastCanUndo = false;
  private lastCanRedo = false;
  private lastTapeTotal = 0;
  private lastTapeRevealed = 0;

  constructor(
    inkCanvas: HTMLCanvasElement,
    overlayCanvas: HTMLCanvasElement,
    store: PageAnnotationStore,
    hooks: AnnotationControllerHooks = {}
  ) {
    // Avoid Chromium desynchronized + mix-blend-multiply hardware compositing stall
    const inkCtx = inkCanvas.getContext('2d', { alpha: true });
    const overlayCtx = overlayCanvas.getContext('2d', { alpha: true });

    if (!inkCtx || !overlayCtx) {
      throw new Error('Could not initialize 2D annotation canvas contexts.');
    }

    this.inkCanvas = inkCanvas;
    this.overlayCanvas = overlayCanvas;
    this.inkCtx = inkCtx;
    this.overlayCtx = overlayCtx;
    this.store = store;
    this.hooks = hooks;

    this.bindEvents();
  }

  public setViewportElement(el: HTMLElement | null): void {
    if (this.viewportEl === el) return;
    if (this.viewportEl) {
      this.unbindViewportEvents(this.viewportEl);
    }
    this.viewportEl = el;
    if (this.viewportEl && !this.destroyed) {
      this.bindViewportEvents(this.viewportEl);
    }
  }

  public updateSettings(next: ToolSettings): void {
    const prevTool = this.settings.tool;
    this.settings = { ...next };

    if (prevTool === 'lasso' && next.tool !== 'lasso' && this.selectedStrokeIds.length > 0) {
      this.clearLassoSelection();
    }
    this.updateCursorStyle();
  }

  public setPreferences(next: UserPreferences): void {
    this.prefs = { ...next };
  }

  public setRulerState(ruler: RulerState): void {
    this.ruler = { ...ruler };
  }

  public setReadOnly(readOnly: boolean): void {
    if (this.readOnly === readOnly) return;
    this.readOnly = readOnly;
    if (readOnly) {
      this.clearLassoSelection();
      if (this.activePointerId !== null) {
        this.finishActiveInteraction(true);
      }
    }
    this.updateCursorStyle();
  }

  public keepTimerStrokes(): number {
    if (this.destroyed || this.timerStrokes.length === 0) return 0;
    const pageId = this.store.getActivePageId();
    let promoted = 0;
    for (const ts of this.timerStrokes) {
      if (ts.pageId !== pageId || ts.pointCount === 0) continue;
      this.store.beginStrokeXY(ts.coords[0], ts.coords[1], {
        tool: 'pen',
        color: ts.color,
        lineWidth: ts.lineWidth,
        opacity: 1,
        pointerType: ts.pointerType,
        startedAt: performance.now(),
        penStyle: 'ballpen',
      });
      for (let i = 1; i < ts.pointCount; i++) {
        this.store.appendXY(ts.coords[i * 2], ts.coords[i * 2 + 1], false);
      }
      this.store.endStroke();
      promoted++;
    }
    this.clearTimerStrokes();
    if (promoted > 0) {
      this.redrawInk();
      this.syncHistoryState(true);
      this.emitMetrics(true);
      this.hooks.onAnnotationsMutated?.();
    }
    return promoted;
  }

  public clearTimerStrokes(): void {
    this.timerStrokes = [];
    this.activeTimerStroke = null;
    this.timerGroupAnchorMs = null;
    this.stopTimerLoop();
    this.redrawOverlay();
    this.emitTimerState(true);
  }

  public setStore(nextStore: PageAnnotationStore): void {
    if (this.store === nextStore) return;
    if (this.activePointerId !== null) {
      this.finishActiveInteraction(true);
    }
    this.clearHoldSnapTimer();
    this.clearLassoSelection();
    this.clearTimerStrokes();
    this.store = nextStore;
    this.redrawInk();
    this.redrawOverlay();
    this.syncHistoryState(true);
    this.emitMetrics(true);
  }

  public setDiagnosticsEnabled(enabled: boolean): void {
    this.diagnosticsEnabled = enabled;
    if (enabled) {
      this.emitMetrics(true);
    }
  }

  public setZoomTargetRect(rect: PageRect | null): void {
    this.zoomTargetRect = rect ? { ...rect } : null;
    this.redrawOverlay();
  }

  public setPageGeometry(
    pageId: string,
    pageWidth: number,
    pageHeight: number,
    cssWidth: number,
    cssHeight: number
  ): void {
    if (this.destroyed) return;

    const pageChanged = this.store.getActivePageId() !== pageId;
    if (pageChanged) {
      if (this.activePointerId !== null) {
        this.finishActiveInteraction(true);
      }
      this.clearHoldSnapTimer();
      this.clearLassoSelection();
      this.clearTimerStrokes();
      this.store.setActivePage(pageId);
    }

    this.pageWidth = Math.max(1, pageWidth);
    this.pageHeight = Math.max(1, pageHeight);

    const nextDims = computeCanvasBackingSize(
      cssWidth,
      cssHeight,
      window.devicePixelRatio || 1,
      2,
      7_500_000
    );

    const backingChanged =
      nextDims.pixelWidth !== this.dimensions.pixelWidth ||
      nextDims.pixelHeight !== this.dimensions.pixelHeight ||
      nextDims.cssWidth !== this.dimensions.cssWidth ||
      nextDims.cssHeight !== this.dimensions.cssHeight ||
      nextDims.dpr !== this.dimensions.dpr;

    if (backingChanged) {
      this.dimensions = nextDims;
      this.inkStylePrepared = false;
      this.inkCanvas.width = nextDims.pixelWidth;
      this.inkCanvas.height = nextDims.pixelHeight;
      this.inkCanvas.style.width = `${nextDims.cssWidth}px`;
      this.inkCanvas.style.height = `${nextDims.cssHeight}px`;

      this.overlayCanvas.width = nextDims.pixelWidth;
      this.overlayCanvas.height = nextDims.pixelHeight;
      this.overlayCanvas.style.width = `${nextDims.cssWidth}px`;
      this.overlayCanvas.style.height = `${nextDims.cssHeight}px`;
    }

    this.refreshRect();
    if (backingChanged || pageChanged) {
      this.redrawInk();
      this.redrawOverlay();
      this.syncHistoryState(true, true);
      this.emitMetrics(true);
    }
  }

  public isWriting(): boolean {
    return this.activePointerId !== null || this.store.isWriting() || this.activeTimerStroke !== null;
  }

  public isTouchInteracting(): boolean {
    return (
      this.isWriting() ||
      this.viewportPanPointerId !== null ||
      this.activeTouches.size > 0 ||
      this.gestureTouchIds !== null ||
      this.twoFingerIntent !== 'undecided'
    );
  }

  public canActivatePageOnTap(): boolean {
    return (
      !this.isWriting() &&
      this.viewportPanPointerId === null &&
      this.gestureTouchIds === null &&
      this.twoFingerIntent === 'undecided' &&
      this.activeTouches.size <= 1 &&
      performance.now() >= this.postTwoFingerCooldownUntilMs
    );
  }

  public markRectDirty(): void {
    this.rectDirty = true;
  }

  public refreshRect(): void {
    const rect = this.overlayCanvas.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      this.cachedRect = {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      };
      this.rectDirty = false;
    }
  }

  public getMetrics(): PadMetrics {
    return {
      strokeCount: this.store.getPageStrokeCount(),
      pointCount: this.store.getPagePointCount(),
      status: this.store.isWriting() ? 'writing' : 'ready',
      hasAnnotations: this.store.hasAnnotations(),
      canUndo: this.store.canUndo(),
      canRedo: this.store.canRedo(),
      lastPointerType: this.lastPointerType,
      dimensions: this.dimensions,
    };
  }

  public undo(): void {
    if (this.destroyed) return;
    this.clearLassoSelection();
    if (this.store.undo()) {
      this.redrawInk();
      this.redrawOverlay();
      this.syncHistoryState(true, true);
      this.emitMetrics(true);
      this.hooks.onAnnotationsMutated?.();
    }
  }

  public redo(): void {
    if (this.destroyed) return;
    this.clearLassoSelection();
    if (this.store.redo()) {
      this.redrawInk();
      this.redrawOverlay();
      this.syncHistoryState(true, true);
      this.emitMetrics(true);
      this.hooks.onAnnotationsMutated?.();
    }
  }

  public clearPage(): void {
    if (this.destroyed) return;
    this.clearLassoSelection();
    if (this.store.clearActivePage()) {
      this.redrawInk();
      this.redrawOverlay();
      this.syncHistoryState(true, true);
      this.emitMetrics(true);
      this.hooks.onAnnotationsMutated?.();
    }
  }

  public setAllTapesRevealed(revealed: boolean): void {
    if (this.destroyed) return;
    if (this.store.setAllTapesRevealed(revealed)) {
      this.redrawOverlay();
      this.syncHistoryState(true);
      this.hooks.onAnnotationsMutated?.();
    }
  }

  public recolorLassoSelection(color: string): void {
    if (this.selectedStrokeIds.length === 0) return;
    if (this.store.recolorStrokes(this.selectedStrokeIds, color)) {
      this.redrawInk();
      this.syncHistoryState(true);
      this.hooks.onAnnotationsMutated?.();
    }
  }

  public scaleLassoSelection(factor: number): void {
    if (this.selectedStrokeIds.length === 0 || !this.selectionBounds) return;
    const cx = (this.selectionBounds.minX + this.selectionBounds.maxX) * 0.5;
    const cy = (this.selectionBounds.minY + this.selectionBounds.maxY) * 0.5;
    if (this.store.scaleStrokes(this.selectedStrokeIds, factor, cx, cy)) {
      this.selectionBounds = computeStrokesBounds(this.store.getStrokesByIds(this.selectedStrokeIds));
      this.redrawInk();
      this.redrawOverlay();
      this.syncHistoryState(true);
      this.emitLassoSelection();
      this.hooks.onAnnotationsMutated?.();
    }
  }

  public duplicateLassoSelection(): void {
    if (this.selectedStrokeIds.length === 0) return;
    const newIds = this.store.duplicateStrokes(this.selectedStrokeIds, 18, 18);
    if (newIds.length > 0) {
      this.selectedStrokeIds = newIds;
      const strokes = this.store.getStrokesByIds(newIds);
      this.selectionBounds = computeStrokesBounds(strokes);
      this.redrawInk();
      this.redrawOverlay();
      this.syncHistoryState(true);
      this.emitMetrics(true);
      this.emitLassoSelection();
      this.hooks.onAnnotationsMutated?.();
    }
  }

  public deleteLassoSelection(): void {
    if (this.selectedStrokeIds.length === 0) return;
    if (this.store.deleteStrokes(this.selectedStrokeIds)) {
      this.clearLassoSelection();
      this.redrawInk();
      this.syncHistoryState(true);
      this.emitMetrics(true);
      this.hooks.onAnnotationsMutated?.();
    }
  }

  public clearLassoSelection(): void {
    const hadSelection = this.selectedStrokeIds.length > 0 || this.selectionBounds !== null;
    this.selectedStrokeIds = [];
    this.selectionBounds = null;
    this.lassoCoords = null;
    this.lassoCount = 0;
    this.lassoDragging = false;
    this.redrawOverlay();
    if (hadSelection) {
      this.hooks.onLassoSelectionChange?.(null);
    }
  }

  public notifyExternalMutation(triggerSave = true): void {
    this.redrawInk();
    this.redrawOverlay();
    this.syncHistoryState(true);
    this.emitMetrics(true);
    if (triggerSave) {
      this.hooks.onAnnotationsMutated?.();
    }
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;

    this.clearHoldSnapTimer();
    this.stopTimerLoop();
    if (this.overlayRafId !== null) {
      cancelAnimationFrame(this.overlayRafId);
      this.overlayRafId = null;
    }
    this.timerStrokes = [];
    this.activeTimerStroke = null;
    if (this.activePointerId !== null) {
      this.releaseCaptureSafely(this.activePointerId);
      this.activePointerId = null;
    }
    this.viewportPanPointerId = null;
    this.gestureTouchIds = null;
    this.twoFingerIntent = 'undecided';
    this.activeTouches.clear();
    if (this.viewportEl) {
      this.unbindViewportEvents(this.viewportEl);
      this.viewportEl = null;
    }
    this.unbindEvents();

    // Immediately free GPU backing surfaces on WebKit
    this.inkCanvas.width = 0;
    this.inkCanvas.height = 0;
    this.overlayCanvas.width = 0;
    this.overlayCanvas.height = 0;
  }

  private getScaleXY(): { sx: number; sy: number } {
    return {
      sx: this.dimensions.pixelWidth / this.pageWidth,
      sy: this.dimensions.pixelHeight / this.pageHeight,
    };
  }

  private toPageXY(clientX: number, clientY: number): { x: number; y: number } {
    const w = this.cachedRect.width > 0 ? this.cachedRect.width : 1;
    const h = this.cachedRect.height > 0 ? this.cachedRect.height : 1;
    return {
      x: ((clientX - this.cachedRect.left) * this.pageWidth) / w,
      y: ((clientY - this.cachedRect.top) * this.pageHeight) / h,
    };
  }

  private clearHoldSnapTimer(): void {
    if (this.holdSnapTimer !== null) {
      window.clearTimeout(this.holdSnapTimer);
      this.holdSnapTimer = null;
    }
  }

  /**
   * Zero-churn Hold-to-Snap timer: allocates ONE timeout per stroke instead of
   * clearing & recreating 200 timers/sec inside pointermove.
   */
  private armHoldSnapTimer(delayMs: number = HOLD_TO_SNAP_DELAY_MS): void {
    if (!this.settings.penHoldToSnap || this.settings.tool !== 'pen') return;
    if (this.snappedShapeDraft) return;
    this.clearHoldSnapTimer();

    this.holdSnapTimer = window.setTimeout(() => {
      this.holdSnapTimer = null;
      if (this.destroyed || this.activePointerId === null || this.settings.tool !== 'pen') return;
      const active = this.store.getActiveStroke();
      if (!active || active.tool !== 'pen') return;

      const elapsed = performance.now() - this.holdMovedAtMs;
      if (elapsed < HOLD_TO_SNAP_DELAY_MS - 18) {
        this.armHoldSnapTimer(Math.max(24, HOLD_TO_SNAP_DELAY_MS - elapsed));
        return;
      }

      const recognized = classifyFreehandShape(active.coords, active.pointCount);
      if (recognized) {
        this.snappedShapeDraft = recognized;
        this.inkStylePrepared = false;
        this.store.discardActiveStroke();
        this.redrawInk();
        this.redrawOverlay();
        this.hooks.onAutoShapeSnapped?.(recognized.kind);
      }
    }, delayMs);
  }

  /**
   * Coalesces high-frequency (120-240Hz) overlay redraw requests into at most
   * ONE paint per display animation frame, eliminating GPU thrashing during moves.
   */
  private scheduleOverlayRedraw(eraserPos?: { x: number; y: number }): void {
    this.pendingEraserPos = eraserPos;
    if (this.overlayRafId !== null || this.destroyed) return;
    this.overlayRafId = requestAnimationFrame(() => {
      this.overlayRafId = null;
      const pos = this.pendingEraserPos;
      this.pendingEraserPos = undefined;
      this.redrawOverlay(pos);
    });
  }

  private redrawInk(): void {
    if (this.destroyed) return;
    this.inkStylePrepared = false;
    const { sx, sy } = this.getScaleXY();
    const page = this.store.getPageState();
    redrawPageAnnotations(
      this.inkCtx,
      page.strokes,
      page.shapes,
      this.store.getActiveStroke(),
      this.pageWidth,
      this.pageHeight,
      sx,
      sy,
      DEFAULT_PEN_CONFIG.dotThresholdPx
    );
    const active = this.store.getActiveStroke();
    if (active && active.tool === 'pen') {
      this.renderedIndex = Math.max(-1, active.pointCount - 2);
      this.initialDotDrawn = true;
    } else {
      this.renderedIndex = -1;
      this.initialDotDrawn = false;
    }
  }

  private redrawOverlay(eraserPos?: { x: number; y: number }): void {
    if (this.destroyed) return;
    if (this.overlayRafId !== null) {
      cancelAnimationFrame(this.overlayRafId);
      this.overlayRafId = null;
    }
    this.pendingEraserPos = undefined;
    const { sx, sy } = this.getScaleXY();
    configureCanvasContext(this.overlayCtx, sx, sy);
    clearTransparentLayer(this.overlayCtx, this.pageWidth, this.pageHeight);

    const page = this.store.getPageState();

    // Pass 1: Committed Study Tape strips (normal compositing so opaque cover hides PDF text!)
    for (let i = 0; i < page.tapes.length; i++) {
      drawStudyTape(this.overlayCtx, page.tapes[i]);
    }

    // Live Study Tape drag preview
    if (this.tapeDraft && this.tapeDraft.moved) {
      const x = Math.min(this.tapeDraft.startX, this.tapeDraft.currX);
      const width = Math.max(18, Math.abs(this.tapeDraft.currX - this.tapeDraft.startX));
      const height = this.settings.tapeThickness;
      const y = this.tapeDraft.startY - height * 0.5;
      drawStudyTape(this.overlayCtx, {
        x,
        y,
        width,
        height,
        color: this.settings.tapeColor,
        revealed: false,
      });
    }

    // Live translucent highlighter stroke
    const active = this.store.getActiveStroke();
    if (active && active.tool === 'highlighter') {
      drawCompleteStroke(this.overlayCtx, active, DEFAULT_PEN_CONFIG.dotThresholdPx);
    }

    // Live shape preview (Shape tool OR Pen Hold-to-Snap)
    const activeShape = this.shapeDraft
      ? {
          kind: this.settings.shapeKind,
          x1: this.shapeDraft.x1,
          y1: this.shapeDraft.y1,
          x2: this.shapeDraft.x2,
          y2: this.shapeDraft.y2,
          filled: this.settings.shapeFill,
        }
      : this.snappedShapeDraft
        ? { ...this.snappedShapeDraft, filled: false }
        : null;

    if (activeShape) {
      drawShapeAnnotation(this.overlayCtx, {
        kind: activeShape.kind,
        x1: activeShape.x1,
        y1: activeShape.y1,
        x2: activeShape.x2,
        y2: activeShape.y2,
        color: this.settings.penColor,
        lineWidth: this.settings.penWidth,
        filled: activeShape.filled,
      });
    }

    // Lasso polygon & selection bounding box
    if (this.lassoCoords || this.selectionBounds) {
      drawLassoOverlay(this.overlayCtx, this.lassoCoords, this.lassoCount, this.selectionBounds);
    }

    // Zoom Window target frame on main page
    if (this.zoomTargetRect) {
      drawZoomTargetBox(this.overlayCtx, this.zoomTargetRect);
    }

    // Eraser live radius ring
    if (eraserPos) {
      this.overlayCtx.save();
      this.overlayCtx.strokeStyle = 'rgba(17, 17, 17, 0.55)';
      this.overlayCtx.fillStyle = 'rgba(255, 255, 255, 0.45)';
      this.overlayCtx.lineWidth = 1.25;
      this.overlayCtx.setLineDash([]);
      this.overlayCtx.beginPath();
      this.overlayCtx.arc(eraserPos.x, eraserPos.y, this.settings.eraserRadius, 0, Math.PI * 2);
      this.overlayCtx.fill();
      this.overlayCtx.stroke();
      this.overlayCtx.restore();
    }

    // Ephemeral Auto-Erase Timer Pen strokes
    if (this.timerStrokes.length > 0) {
      const now = performance.now();
      const isDrawingTimer = this.activeTimerStroke !== null;
      const activePageId = this.store.getActivePageId();
      for (let i = 0; i < this.timerStrokes.length; i++) {
        const ts = this.timerStrokes[i];
        if (ts.pageId !== activePageId) continue;
        const opacity = computeEphemeralStrokeOpacity(
          ts,
          now,
          this.settings.timerPenMode,
          this.timerGroupAnchorMs,
          isDrawingTimer,
          TIMER_PEN_FADE_MS
        );
        if (opacity > 0.01) {
          drawEphemeralTimerStroke(
            this.overlayCtx,
            ts,
            opacity,
            DEFAULT_PEN_CONFIG.dotThresholdPx,
            ts === this.activeTimerStroke
          );
        }
      }
    }
  }

  private updateCursorStyle(): void {
    if (this.readOnly) {
      this.overlayCanvas.style.cursor = 'grab';
      return;
    }
    const tool = this.settings.tool;
    if (tool === 'pan') {
      this.overlayCanvas.style.cursor = 'grab';
    } else if (tool === 'text') {
      this.overlayCanvas.style.cursor = 'text';
    } else if (tool === 'eraser') {
      this.overlayCanvas.style.cursor = 'cell';
    } else if (tool === 'element') {
      this.overlayCanvas.style.cursor = 'copy';
    } else {
      this.overlayCanvas.style.cursor = 'crosshair';
    }
  }

  private bindEvents(): void {
    const target = this.overlayCanvas;
    target.addEventListener('pointerdown', this.handlePointerDown);
    target.addEventListener('pointermove', this.handlePointerMove);
    target.addEventListener('pointerup', this.handlePointerUp);
    target.addEventListener('pointercancel', this.handlePointerCancel);
    target.addEventListener('lostpointercapture', this.handleLostPointerCapture);
    target.addEventListener('contextmenu', this.handlePreventDefault);
    target.addEventListener('selectstart', this.handlePreventDefault);

    // iOS Safari safeguards against rubber-banding, magnifier loupe, & native pinch
    target.addEventListener('touchstart', this.handlePreventDefault, { passive: false });
    target.addEventListener('touchmove', this.handlePreventDefault, { passive: false });
    target.addEventListener('gesturestart', this.handlePreventDefault, { passive: false });
    target.addEventListener('gesturechange', this.handlePreventDefault, { passive: false });
    target.addEventListener('gestureend', this.handlePreventDefault, { passive: false });

    window.addEventListener('pointermove', this.handleWindowPointerMove);
    window.addEventListener('pointerup', this.handleWindowPointerEnd);
    window.addEventListener('pointercancel', this.handleWindowPointerCancel);
    window.addEventListener('touchend', this.handleWindowTouchReconcile, { passive: true });
    window.addEventListener('touchcancel', this.handleWindowTouchReconcile, { passive: true });
    window.addEventListener('blur', this.handleWindowBlur);
    document.addEventListener('visibilitychange', this.handleVisibilityRestore);
    window.addEventListener('pageshow', this.handlePageShow);
    this.updateCursorStyle();
  }

  private unbindEvents(): void {
    const target = this.overlayCanvas;
    target.removeEventListener('pointerdown', this.handlePointerDown);
    target.removeEventListener('pointermove', this.handlePointerMove);
    target.removeEventListener('pointerup', this.handlePointerUp);
    target.removeEventListener('pointercancel', this.handlePointerCancel);
    target.removeEventListener('lostpointercapture', this.handleLostPointerCapture);
    target.removeEventListener('contextmenu', this.handlePreventDefault);
    target.removeEventListener('selectstart', this.handlePreventDefault);
    target.removeEventListener('touchstart', this.handlePreventDefault);
    target.removeEventListener('touchmove', this.handlePreventDefault);
    target.removeEventListener('gesturestart', this.handlePreventDefault);
    target.removeEventListener('gesturechange', this.handlePreventDefault);
    target.removeEventListener('gestureend', this.handlePreventDefault);

    window.removeEventListener('pointermove', this.handleWindowPointerMove);
    window.removeEventListener('pointerup', this.handleWindowPointerEnd);
    window.removeEventListener('pointercancel', this.handleWindowPointerCancel);
    window.removeEventListener('touchend', this.handleWindowTouchReconcile);
    window.removeEventListener('touchcancel', this.handleWindowTouchReconcile);
    window.removeEventListener('blur', this.handleWindowBlur);
    document.removeEventListener('visibilitychange', this.handleVisibilityRestore);
    window.removeEventListener('pageshow', this.handlePageShow);
  }

  private bindViewportEvents(vp: HTMLElement): void {
    // Capture-phase touch tracking ensures 2-finger scroll/zoom & margin/inactive-page panning work
    // seamlessly across ALL pages without native browser scroll/zoom fighting JS handlers.
    vp.addEventListener('pointerdown', this.handleViewportPointerDownCapture, { capture: true });
    vp.addEventListener('touchstart', this.handleViewportTouchGuard, { passive: false });
    vp.addEventListener('touchmove', this.handleViewportTouchGuard, { passive: false });
    vp.addEventListener('gesturestart', this.handlePreventDefault, { passive: false });
    vp.addEventListener('gesturechange', this.handlePreventDefault, { passive: false });
    vp.addEventListener('gestureend', this.handlePreventDefault, { passive: false });
  }

  private unbindViewportEvents(vp: HTMLElement): void {
    vp.removeEventListener('pointerdown', this.handleViewportPointerDownCapture, { capture: true });
    vp.removeEventListener('touchstart', this.handleViewportTouchGuard);
    vp.removeEventListener('touchmove', this.handleViewportTouchGuard);
    vp.removeEventListener('gesturestart', this.handlePreventDefault);
    vp.removeEventListener('gesturechange', this.handlePreventDefault);
    vp.removeEventListener('gestureend', this.handlePreventDefault);
  }

  private isInteractiveUiTarget(target: EventTarget | null): boolean {
    const el = target as HTMLElement | null;
    if (!el || typeof el.closest !== 'function') return false;
    return Boolean(
      el.closest(
        'button, input, textarea, select, a, [contenteditable="true"], [data-interactive-overlay="true"], [data-testid="lasso-actions"], [data-testid="ruler-overlay"], [data-testid^="element-item-"], [data-testid^="sticky-card-"], [data-testid^="sticky-pin-"], [data-testid="zoom-window-panel"]'
      )
    );
  }

  private readonly handleViewportTouchGuard = (event: TouchEvent): void => {
    if (this.isInteractiveUiTarget(event.target)) return;
    if (event.cancelable) {
      event.preventDefault();
    }
  };

  private readonly handlePreventDefault = (event: Event): void => {
    if (event.cancelable) {
      event.preventDefault();
    }
  };

  private pruneStaleTouches(nowMs: number): void {
    for (const [id, info] of this.activeTouches) {
      if (nowMs - info.lastSeenMs > 3000) {
        this.activeTouches.delete(id);
      }
    }
    if (
      this.gestureTouchIds !== null &&
      (!this.activeTouches.has(this.gestureTouchIds[0]) ||
        !this.activeTouches.has(this.gestureTouchIds[1]))
    ) {
      this.finishTwoFingerGesture(true);
    }
  }

  private recordPanSample(dx: number, dy: number, nowMs: number): void {
    this.panSamples.push({ dx, dy, t: nowMs });
    if (this.panSamples.length > 10) {
      this.panSamples.shift();
    }
  }

  private resetAllTouchState(isCancel: boolean): void {
    if (this.gestureTouchIds !== null || this.twoFingerIntent !== 'undecided') {
      this.finishTwoFingerGesture(isCancel);
    }
    if (this.viewportPanPointerId !== null) {
      this.finishViewportPan(isCancel);
    }
    this.activeTouches.clear();
    if (this.activePointerId !== null && this.lastPointerType === 'touch') {
      this.finishActiveInteraction(isCancel);
    }
  }

  private readonly handleWindowTouchReconcile = (event: TouchEvent): void => {
    if (this.destroyed) return;
    // Ultimate anti-freeze guarantee: when ZERO fingers remain on glass, clear any lingering touch state!
    if (event.touches.length === 0) {
      const hadStuck =
        this.activeTouches.size > 0 ||
        this.gestureTouchIds !== null ||
        this.viewportPanPointerId !== null;
      if (hadStuck) {
        this.resetAllTouchState(event.type === 'touchcancel');
      }
    }
  };

  private readonly handleWindowBlur = (): void => {
    this.resetAllTouchState(true);
    if (this.activePointerId !== null) {
      this.finishActiveInteraction(true);
    }
  };

  private readonly handleVisibilityRestore = (): void => {
    if (this.destroyed) return;
    if (document.visibilityState === 'visible') {
      this.refreshRect();
      this.redrawInk();
      this.redrawOverlay();
    } else {
      this.resetAllTouchState(true);
      if (this.activePointerId !== null) {
        this.finishActiveInteraction(true);
      }
    }
  };

  private readonly handlePageShow = (): void => {
    if (this.destroyed) return;
    this.refreshRect();
    this.redrawInk();
    this.redrawOverlay();
  };

  private startTwoFingerGesture(id0: number, id1: number, nowMs: number): void {
    const p0 = this.activeTouches.get(id0);
    const p1 = this.activeTouches.get(id1);
    if (!p0 || !p1) return;

    this.clearHoldSnapTimer();
    this.hooks.onPanStart?.();

    // Cancel any in-progress single-finger pan or accidental micro-stroke started by finger 1
    if (this.viewportPanPointerId !== null) {
      this.viewportPanPointerId = null;
      this.panSamples = [];
    }
    if (this.activePointerId !== null) {
      const active = this.store.getActiveStroke();
      if (active && active.pointCount <= 5) {
        this.store.discardActiveStroke();
        this.renderedIndex = -1;
        this.initialDotDrawn = false;
        this.inkStylePrepared = false;
        this.rulerStrokeLocked = false;
        this.redrawInk();
        this.redrawOverlay();
        this.releaseCaptureSafely(this.activePointerId);
        this.activePointerId = null;
        this.activeForcePan = false;
        this.hooks.onStatusChange?.('ready');
      } else {
        this.finishActiveInteraction(true);
      }
    }

    const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    const midX = (p0.x + p1.x) * 0.5;
    const midY = (p0.y + p1.y) * 0.5;

    this.gestureTouchIds = [id0, id1];
    this.twoFingerIntent = 'undecided';
    this.pinchStartDist = dist;
    this.pinchStartMidX = midX;
    this.pinchStartMidY = midY;
    this.pinchPrevMidX = midX;
    this.pinchPrevMidY = midY;
    this.pinchLastScale = 1;
    this.panSamples = [];
    this.twoFingerTapStartMs = nowMs;
    this.twoFingerTapMoved = false;
  }

  private finishTwoFingerGesture(isCancel: boolean): void {
    const intent = this.twoFingerIntent;
    this.twoFingerIntent = 'undecided';
    this.gestureTouchIds = null;
    this.postTwoFingerCooldownUntilMs = performance.now() + 180;

    if (intent === 'zoom') {
      // Commit PURE focal zoom anchored to pinchStartMid (matches GPU transformOrigin pixel-for-pixel, ZERO scroll jump!)
      this.hooks.onPinchCommit?.(
        isCancel ? 1 : this.pinchLastScale,
        this.pinchStartMidX,
        this.pinchStartMidY
      );
      this.pinchLastScale = 1;
      this.panSamples = [];
    } else if (intent === 'scroll') {
      const { vx, vy } = isCancel
        ? { vx: 0, vy: 0 }
        : computeSmoothedPanVelocity(this.panSamples, performance.now());
      this.hooks.onPanEnd?.(
        vx,
        vy,
        this.pinchPrevMidX - this.pinchStartMidX,
        this.pinchPrevMidY - this.pinchStartMidY
      );
      this.panSamples = [];
    }
  }

  private finishViewportPan(isCancel: boolean): void {
    this.viewportPanPointerId = null;
    const swipeDx = this.panLastClientX - this.panStartClientX;
    const swipeDy = this.panLastClientY - this.panStartClientY;
    if (!isCancel && this.panTotalMove >= 4) {
      const { vx, vy } = computeSmoothedPanVelocity(this.panSamples, performance.now());
      this.hooks.onPanEnd?.(vx, vy, swipeDx, swipeDy);
    }
    this.panSamples = [];
  }

  private readonly handleViewportPointerDownCapture = (event: PointerEvent): void => {
    if (this.destroyed || event.pointerType !== 'touch') return;
    if (this.isInteractiveUiTarget(event.target)) return;

    const nowMs = performance.now();
    this.pruneStaleTouches(nowMs);
    this.activeTouches.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
      lastSeenMs: nowMs,
    });

    if (this.activeTouches.size === 2 && this.gestureTouchIds === null) {
      const ids = Array.from(this.activeTouches.keys());
      this.startTwoFingerGesture(ids[0], ids[1], nowMs);
      event.stopPropagation();
      if (event.cancelable) event.preventDefault();
      return;
    }

    if (this.activeTouches.size > 2) {
      this.twoFingerTapMoved = true;
      event.stopPropagation();
      if (event.cancelable) event.preventDefault();
      return;
    }

    // Single touch landing outside active overlayCanvas (on inactive page tile, inter-page gap, or desk margin)
    if (event.target !== this.overlayCanvas && this.activeTouches.size === 1) {
      if (nowMs < this.postTwoFingerCooldownUntilMs) {
        event.stopPropagation();
        if (event.cancelable) event.preventDefault();
        return;
      }

      const isPanOnlyMode =
        this.readOnly ||
        this.settings.tool === 'pan' ||
        this.prefs.palmRejectionMode === 'stylus-only';
      const targetEl = event.target as HTMLElement | null;
      const onPageSurface = Boolean(
        targetEl?.closest?.('[data-testid="page-tile"], [data-testid="page-sheet"]')
      );

      // On gray margins/gaps OR whenever in Pan / Read-Only / Stylus-Only mode, pan smoothly across the whole document!
      if (isPanOnlyMode || !onPageSurface) {
        this.viewportPanPointerId = event.pointerId;
        this.panStartClientX = event.clientX;
        this.panStartClientY = event.clientY;
        this.panLastClientX = event.clientX;
        this.panLastClientY = event.clientY;
        this.panTotalMove = 0;
        this.panSamples = [];
        this.hooks.onPanStart?.();
        event.stopPropagation();
        if (event.cancelable) event.preventDefault();
      }
    }
  };

  private readonly handleWindowPointerMove = (event: PointerEvent): void => {
    if (this.destroyed || event.pointerType !== 'touch') return;
    const nowMs = performance.now();

    if (this.activeTouches.has(event.pointerId)) {
      this.activeTouches.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
        lastSeenMs: nowMs,
      });
    }

    // 1) Strictly arbitrated 2-finger Scroll OR Pinch-to-Zoom (tracked globally on window so fingers NEVER stall!)
    if (this.gestureTouchIds !== null) {
      const p0 = this.activeTouches.get(this.gestureTouchIds[0]);
      const p1 = this.activeTouches.get(this.gestureTouchIds[1]);
      if (!p0 || !p1) {
        this.finishTwoFingerGesture(false);
        return;
      }

      const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
      const midX = (p0.x + p1.x) * 0.5;
      const midY = (p0.y + p1.y) * 0.5;
      const midTravel = Math.hypot(midX - this.pinchStartMidX, midY - this.pinchStartMidY);

      if (Math.abs(dist - this.pinchStartDist) > 10 || midTravel > 8) {
        this.twoFingerTapMoved = true;
      }

      if (this.twoFingerIntent === 'undecided') {
        const decided = decideTwoFingerIntent(this.pinchStartDist, dist, midTravel);
        if (decided !== 'undecided') {
          this.twoFingerIntent = decided;
          if (decided === 'zoom') {
            this.hooks.onPinchStart?.(this.pinchStartMidX, this.pinchStartMidY);
          } else {
            // Re-anchor prev midpoint cleanly so locking into scroll has zero initial jump
            this.pinchPrevMidX = midX;
            this.pinchPrevMidY = midY;
            this.panSamples = [];
          }
        }
      }

      if (this.twoFingerIntent === 'scroll') {
        // STRICT SCROLL ONLY — ZERO zoom!
        const panDx = midX - this.pinchPrevMidX;
        const panDy = midY - this.pinchPrevMidY;
        if (Math.abs(panDx) > 0.05 || Math.abs(panDy) > 0.05) {
          this.recordPanSample(panDx, panDy, nowMs);
          this.hooks.onPanDelta?.(panDx, panDy);
        }
      } else if (this.twoFingerIntent === 'zoom' && this.pinchStartDist > 10 && dist > 10) {
        // STRICT ZOOM ONLY — ZERO scroll drift!
        const liveScale = Math.max(0.35, Math.min(4.0, dist / this.pinchStartDist));
        this.pinchLastScale = liveScale;
        this.hooks.onPinchPreview?.(
          liveScale,
          this.pinchStartMidX,
          this.pinchStartMidY,
          0,
          0
        );
      }

      this.pinchPrevMidX = midX;
      this.pinchPrevMidY = midY;
      return;
    }

    // 2) Single-finger viewport pan (margin / inactive page / Pan / Read-Only / Stylus-Only mode)
    if (this.viewportPanPointerId !== null && event.pointerId === this.viewportPanPointerId) {
      const dx = event.clientX - this.panLastClientX;
      const dy = event.clientY - this.panLastClientY;
      this.panLastClientX = event.clientX;
      this.panLastClientY = event.clientY;
      this.panTotalMove += Math.hypot(dx, dy);
      if (Math.abs(dx) > 0.05 || Math.abs(dy) > 0.05) {
        this.recordPanSample(dx, dy, nowMs);
        this.hooks.onPanDelta?.(dx, dy);
      }
    }
  };

  private handleTouchRelease(pointerId: number, isCancel: boolean): boolean {
    const wasInPair =
      this.gestureTouchIds !== null &&
      (this.gestureTouchIds[0] === pointerId || this.gestureTouchIds[1] === pointerId);
    const hadTwoTouches = this.activeTouches.size === 2 && this.activeTouches.has(pointerId);
    this.activeTouches.delete(pointerId);

    if (wasInPair) {
      const wasUndecided = this.twoFingerIntent === 'undecided';
      if (!wasUndecided) {
        this.finishTwoFingerGesture(isCancel);
        this.twoFingerTapStartMs = 0;
        return true;
      }

      this.gestureTouchIds = null;
      this.twoFingerIntent = 'undecided';
      this.postTwoFingerCooldownUntilMs = performance.now() + 180;

      // Two-finger quick tap to Undo (GoodNotes iPad/iOS gesture!)
      if (
        !isCancel &&
        hadTwoTouches &&
        this.prefs.twoFingerTapToUndo &&
        !this.readOnly &&
        !this.twoFingerTapMoved &&
        performance.now() - this.twoFingerTapStartMs < 260
      ) {
        if (this.store.canUndo()) {
          this.undo();
          this.hooks.onGestureFeedback?.('Undid · Two-finger tap');
        }
      }
      this.twoFingerTapStartMs = 0;
      return true;
    }

    if (this.viewportPanPointerId === pointerId) {
      this.finishViewportPan(isCancel);
      return true;
    }

    return false;
  }

  private readonly handleWindowPointerEnd = (event: PointerEvent): void => {
    if (this.handleTouchRelease(event.pointerId, false)) {
      return;
    }
    if (event.pointerId !== this.activePointerId) return;
    this.finishActiveInteraction(false);
  };

  private readonly handleWindowPointerCancel = (event: PointerEvent): void => {
    if (this.handleTouchRelease(event.pointerId, true)) {
      return;
    }
    if (event.pointerId !== this.activePointerId) return;
    this.finishActiveInteraction(true);
  };

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (this.destroyed) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;

    const pointerType = event.pointerType || 'unknown';
    const now = event.timeStamp || performance.now();
    const nowMs = performance.now();

    // Touch pointers: sync with activeTouches (fallback if viewportEl isn't attached in isolated tests)
    if (pointerType === 'touch') {
      this.pruneStaleTouches(nowMs);
      if (!this.activeTouches.has(event.pointerId)) {
        this.activeTouches.set(event.pointerId, {
          x: event.clientX,
          y: event.clientY,
          lastSeenMs: nowMs,
        });
      }
      if (this.gestureTouchIds !== null || this.activeTouches.size >= 2) {
        if (this.activeTouches.size === 2 && this.gestureTouchIds === null) {
          const ids = Array.from(this.activeTouches.keys());
          this.startTwoFingerGesture(ids[0], ids[1], nowMs);
        } else if (this.activeTouches.size > 2) {
          this.twoFingerTapMoved = true;
        }
        return;
      }
      // Prevent stray dot from the second finger resting momentarily right after a 2-finger gesture lifts
      if (nowMs < this.postTwoFingerCooldownUntilMs) {
        return;
      }
    }

    // Only force getBoundingClientRect() when layout/scroll invalidated our cached rect!
    if (this.rectDirty || this.cachedRect.width <= 0) {
      this.refreshRect();
    }
    const { x, y } = this.toPageXY(event.clientX, event.clientY);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;

    // Configurable Smart Palm Rejection (Auto / Stylus-Only / Off + Handedness + Sensitivity)
    const palmDecision = evaluatePalmRejection({
      pointerType,
      contactWidth: event.width || 0,
      contactHeight: event.height || 0,
      normalizedX: x / Math.max(1, this.pageWidth),
      normalizedY: y / Math.max(1, this.pageHeight),
      msSinceLastStylus: now - this.lastPenTimestamp,
      prefs: this.prefs,
    });
    if (palmDecision === 'reject') {
      return;
    }

    // Palm-before-stylus immediate takeover
    if (this.activePointerId !== null) {
      const current = this.store.getActiveStroke();
      const canTakeOver =
        pointerType === 'pen' &&
        current !== null &&
        current.pointerType === 'touch' &&
        current.pointCount <= PALM_TAKEOVER_MAX_POINTS &&
        now - current.startedAt <= PALM_TAKEOVER_WINDOW_MS;

      if (!canTakeOver) return;

      this.clearHoldSnapTimer();
      this.releaseCaptureSafely(this.activePointerId);
      this.activePointerId = null;
      this.store.discardActiveStroke();
      this.redrawInk();
      this.redrawOverlay();
    }

    event.preventDefault();
    if (pointerType === 'pen') {
      this.lastPenTimestamp = now;
    }

    this.lastPointerType = pointerType;
    this.pointerDownClientX = event.clientX;
    this.pointerDownClientY = event.clientY;
    this.pointerDownTimeMs = performance.now();
    this.pointerMaxTravelPx = 0;

    // Effective tool is 'pan' in Read-Only mode OR when Stylus-Only palm rejection converts finger touch to pan!
    this.activeForcePan = palmDecision === 'pan-only';
    const effectiveTool = this.readOnly || this.activeForcePan ? 'pan' : this.settings.tool;

    // Text tool: single tap places a text box or sticky note directly at page coordinates
    if (effectiveTool === 'text') {
      this.hooks.onTextPlaceRequest?.(x, y);
      return;
    }

    // Elements tool: single tap places the selected Study Stamp or Math/Physics Diagram
    if (effectiveTool === 'element') {
      this.hooks.onElementPlaceRequest?.(x, y);
      return;
    }

    this.activePointerId = event.pointerId;
    try {
      this.overlayCanvas.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events may not support capture.
    }

    const tool = effectiveTool;

    if (tool === 'pan') {
      this.hooks.onPanStart?.();
      this.panLastClientX = event.clientX;
      this.panLastClientY = event.clientY;
      this.panStartClientX = event.clientX;
      this.panStartClientY = event.clientY;
      this.panTotalMove = 0;
      this.panDownPageX = x;
      this.panDownPageY = y;
      this.panSamples = [];
      this.overlayCanvas.style.cursor = 'grabbing';
      return;
    }

    if (tool === 'timer-pen') {
      const rulerSnap = snapPointToRulerEdge(x, y, this.ruler, 24, false);
      this.rulerStrokeLocked = rulerSnap.snapped;
      const sx = rulerSnap.x;
      const sy = rulerSnap.y;
      const coords = new Float32Array(128);
      coords[0] = sx;
      coords[1] = sy;
      const ts: EphemeralTimerStroke = {
        id: this.timerNextId++,
        pageId: this.store.getActivePageId(),
        color: this.settings.timerPenColor,
        lineWidth: this.settings.timerPenWidth,
        pointerType,
        style: this.settings.timerPenStyle,
        coords,
        pointCount: 1,
        finishedAt: null,
        durationMs: Math.max(1000, this.settings.timerPenDurationSec * 1000),
      };
      this.activeTimerStroke = ts;
      this.timerStrokes.push(ts);
      this.redrawOverlay();
      this.startTimerLoop();
      this.hooks.onStatusChange?.('writing');
      this.emitTimerState(true);
      return;
    }

    if (tool === 'tape') {
      this.tapeDraft = { startX: x, startY: y, currX: x, currY: y, moved: false };
      this.hooks.onStatusChange?.('writing');
      return;
    }

    if (tool === 'pen' || tool === 'highlighter') {
      const isHighlighter = tool === 'highlighter';
      this.snappedShapeDraft = null;
      this.clearHoldSnapTimer();

      // Magnetic Ruler straightedge snap check
      const rulerSnap = snapPointToRulerEdge(x, y, this.ruler, 24, false);
      this.rulerStrokeLocked = rulerSnap.snapped;
      const startX = rulerSnap.x;
      const startY = rulerSnap.y;

      const stroke = this.store.beginStrokeXY(startX, startY, {
        tool,
        color: isHighlighter ? this.settings.highlighterColor : this.settings.penColor,
        lineWidth: isHighlighter ? this.settings.highlighterWidth : this.settings.penWidth,
        opacity: isHighlighter ? 0.42 : 1,
        pointerType,
        startedAt: now,
        penStyle: isHighlighter ? undefined : this.settings.penStyle,
      });

      this.renderedIndex = -1;
      if (isHighlighter) {
        this.initialDotDrawn = false;
        this.inkStylePrepared = false;
        this.scheduleOverlayRedraw();
      } else {
        const { sx, sy } = this.getScaleXY();
        configureCanvasContext(this.inkCtx, sx, sy);
        drawDotXY(this.inkCtx, startX, startY, stroke.lineWidth, stroke.color, 1);
        this.initialDotDrawn = true;
        // Pre-configure inkCtx ONCE so every pointermove draws with zero save/restore/setLineDash overhead!
        if (!this.rulerStrokeLocked && stroke.penStyle !== 'fountain') {
          prepareIncrementalStrokeContext(this.inkCtx, stroke, sx, sy);
          this.inkStylePrepared = true;
        } else {
          this.inkStylePrepared = false;
        }
        if (this.settings.penHoldToSnap && !this.rulerStrokeLocked) {
          this.holdAnchorX = startX;
          this.holdAnchorY = startY;
          this.holdMovedAtMs = performance.now();
          this.armHoldSnapTimer();
        }
      }

      this.hooks.onStatusChange?.('writing');
      if (this.diagnosticsEnabled) {
        this.emitMetrics(false);
      }
      return;
    }

    if (tool === 'eraser') {
      this.erasedStrokesBatch = [];
      this.erasedAddedStrokesBatch = [];
      this.erasedShapesBatch = [];
      this.erasedTapesBatch = [];
      this.erasedUsedPrecision = this.settings.eraserMode === 'precision';
      this.performEraseAt(x, y);
      this.redrawOverlay({ x, y });
      this.hooks.onStatusChange?.('writing');
      return;
    }

    if (tool === 'shape') {
      this.shapeDraft = { x1: x, y1: y, x2: x, y2: y };
      this.redrawOverlay();
      this.hooks.onStatusChange?.('writing');
      return;
    }

    if (tool === 'lasso') {
      if (
        this.selectionBounds &&
        this.selectedStrokeIds.length > 0 &&
        x >= this.selectionBounds.minX - 10 &&
        x <= this.selectionBounds.maxX + 10 &&
        y >= this.selectionBounds.minY - 10 &&
        y <= this.selectionBounds.maxY + 10
      ) {
        this.lassoDragging = true;
        this.lassoDragLastX = x;
        this.lassoDragLastY = y;
        this.lassoDragTotalDx = 0;
        this.lassoDragTotalDy = 0;
        return;
      }

      this.clearLassoSelection();
      this.lassoCoords = new Float32Array(128);
      this.lassoCoords[0] = x;
      this.lassoCoords[1] = y;
      this.lassoCount = 1;
      this.redrawOverlay();
      return;
    }
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (this.destroyed) return;

    // Two-finger gestures are tracked globally on window (handleWindowPointerMove) — never double-process here!
    if (this.gestureTouchIds !== null) {
      return;
    }

    if (event.pointerId !== this.activePointerId) return;

    const travel = Math.hypot(
      event.clientX - this.pointerDownClientX,
      event.clientY - this.pointerDownClientY
    );
    if (travel > this.pointerMaxTravelPx) {
      this.pointerMaxTravelPx = travel;
    }

    if (event.pointerType === 'mouse' && event.buttons === 0) {
      this.finishActiveInteraction(false);
      return;
    }

    event.preventDefault();
    const tool = this.readOnly || this.activeForcePan ? 'pan' : this.settings.tool;

    if (tool === 'pan') {
      const now = performance.now();
      const dx = event.clientX - this.panLastClientX;
      const dy = event.clientY - this.panLastClientY;
      this.panLastClientX = event.clientX;
      this.panLastClientY = event.clientY;
      this.panTotalMove += Math.hypot(dx, dy);
      if (Math.abs(dx) > 0.05 || Math.abs(dy) > 0.05) {
        this.recordPanSample(dx, dy, now);
        this.hooks.onPanDelta?.(dx, dy);
      }
      return;
    }

    const rectLeft = this.cachedRect.left;
    const rectTop = this.cachedRect.top;
    const scaleX = this.pageWidth / (this.cachedRect.width > 0 ? this.cachedRect.width : 1);
    const scaleY = this.pageHeight / (this.cachedRect.height > 0 ? this.cachedRect.height : 1);

    if (tool === 'timer-pen' && this.activeTimerStroke) {
      const ts = this.activeTimerStroke;
      const rawX = (event.clientX - rectLeft) * scaleX;
      const rawY = (event.clientY - rectTop) * scaleY;
      if (Number.isFinite(rawX) && Number.isFinite(rawY)) {
        if (this.rulerStrokeLocked && this.ruler.visible) {
          const snapped = snapPointToRulerEdge(rawX, rawY, this.ruler, 24, true);
          ts.coords[2] = snapped.x;
          ts.coords[3] = snapped.y;
          ts.pointCount = 2;
        } else {
          const coalesced =
            typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : null;
          const samples = coalesced && coalesced.length > 0 ? coalesced : [event];
          for (let i = 0; i < samples.length; i++) {
            const s = samples[i];
            if (!Number.isFinite(s.clientX) || !Number.isFinite(s.clientY)) continue;
            const px = (s.clientX - rectLeft) * scaleX;
            const py = (s.clientY - rectTop) * scaleY;
            const lastX = ts.coords[(ts.pointCount - 1) * 2];
            const lastY = ts.coords[(ts.pointCount - 1) * 2 + 1];
            const dx = px - lastX;
            const dy = py - lastY;
            if (dx * dx + dy * dy < 0.56) continue;
            if ((ts.pointCount + 1) * 2 > ts.coords.length) {
              const grown = new Float32Array(ts.coords.length * 2);
              grown.set(ts.coords);
              ts.coords = grown;
            }
            ts.coords[ts.pointCount * 2] = px;
            ts.coords[ts.pointCount * 2 + 1] = py;
            ts.pointCount++;
          }
        }
        // Let the single 60Hz timerRafId loop paint cleanly — never double-redraw synchronously at 240Hz!
        if (this.timerRafId === null) {
          this.scheduleOverlayRedraw();
        }
      }
      return;
    }

    if (tool === 'pen' || tool === 'highlighter') {
      // Ruler-locked straightedge mode draws cleanly along the Ruler's top edge!
      if (this.rulerStrokeLocked && this.ruler.visible) {
        if (Number.isFinite(event.clientX) && Number.isFinite(event.clientY)) {
          const rawX = (event.clientX - rectLeft) * scaleX;
          const rawY = (event.clientY - rectTop) * scaleY;
          const snapped = snapPointToRulerEdge(rawX, rawY, this.ruler, 24, true);
          this.store.setStraightLineEndXY(snapped.x, snapped.y, 0);
          if (tool === 'pen') {
            this.redrawInk();
          } else {
            this.scheduleOverlayRedraw();
          }
        }
        return;
      }

      const isStraightHighlighter =
        tool === 'highlighter' && this.settings.highlighterStraightLine;

      if (isStraightHighlighter) {
        if (Number.isFinite(event.clientX) && Number.isFinite(event.clientY)) {
          this.store.setStraightLineEndXY(
            (event.clientX - rectLeft) * scaleX,
            (event.clientY - rectTop) * scaleY
          );
          this.scheduleOverlayRedraw();
        }
        return;
      }

      // If Hold-to-Snap already locked onto a shape, let the user drag to resize the snapped line/shape!
      if (tool === 'pen' && this.snappedShapeDraft) {
        const px = (event.clientX - rectLeft) * scaleX;
        const py = (event.clientY - rectTop) * scaleY;
        if (Number.isFinite(px) && Number.isFinite(py)) {
          this.snappedShapeDraft.x2 = px;
          this.snappedShapeDraft.y2 = py;
          this.scheduleOverlayRedraw();
        }
        return;
      }

      const coalesced =
        typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : null;
      let addedAny = false;
      let latestX = 0;
      let latestY = 0;

      if (coalesced && coalesced.length > 0) {
        for (let i = 0; i < coalesced.length; i++) {
          const sample = coalesced[i];
          if (!Number.isFinite(sample.clientX) || !Number.isFinite(sample.clientY)) continue;
          const px = (sample.clientX - rectLeft) * scaleX;
          const py = (sample.clientY - rectTop) * scaleY;
          if (this.store.appendXY(px, py, true)) {
            addedAny = true;
            latestX = px;
            latestY = py;
          }
        }
      }

      if (!addedAny && Number.isFinite(event.clientX) && Number.isFinite(event.clientY)) {
        const px = (event.clientX - rectLeft) * scaleX;
        const py = (event.clientY - rectTop) * scaleY;
        addedAny = this.store.appendXY(px, py, true);
        if (addedAny) {
          latestX = px;
          latestY = py;
        }
      }

      if (addedAny) {
        const active = this.store.getActiveStroke();
        if (active) {
          if (tool === 'pen') {
            this.renderedIndex = drawIncrementalStroke(
              this.inkCtx,
              active,
              this.renderedIndex,
              this.inkStylePrepared
            );
            // Zero-allocation Hold-to-Snap stillness tracking (updates 3 primitives, 0 timers created!)
            if (this.settings.penHoldToSnap) {
              const hdx = latestX - this.holdAnchorX;
              const hdy = latestY - this.holdAnchorY;
              if (hdx * hdx + hdy * hdy > 16) {
                this.holdAnchorX = latestX;
                this.holdAnchorY = latestY;
                this.holdMovedAtMs = performance.now();
              }
            }
          } else {
            this.scheduleOverlayRedraw();
          }
        }
        if (this.diagnosticsEnabled) {
          this.emitMetrics(false);
        }
      }
      return;
    }

    const { x, y } = this.toPageXY(event.clientX, event.clientY);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;

    if (tool === 'tape' && this.tapeDraft) {
      this.tapeDraft.currX = x;
      this.tapeDraft.currY = y;
      const tdx = x - this.tapeDraft.startX;
      const tdy = y - this.tapeDraft.startY;
      if (tdx * tdx + tdy * tdy > 100) {
        this.tapeDraft.moved = true;
      }
      this.scheduleOverlayRedraw();
      return;
    }

    if (tool === 'eraser') {
      this.performEraseAt(x, y);
      this.scheduleOverlayRedraw({ x, y });
      return;
    }

    if (tool === 'shape' && this.shapeDraft) {
      this.shapeDraft.x2 = x;
      this.shapeDraft.y2 = y;
      this.scheduleOverlayRedraw();
      return;
    }

    if (tool === 'lasso') {
      if (this.lassoDragging && this.selectionBounds) {
        const dx = x - this.lassoDragLastX;
        const dy = y - this.lassoDragLastY;
        this.lassoDragLastX = x;
        this.lassoDragLastY = y;
        this.lassoDragTotalDx += dx;
        this.lassoDragTotalDy += dy;

        this.store.translateStrokesLive(this.selectedStrokeIds, dx, dy);
        this.selectionBounds = {
          minX: this.selectionBounds.minX + dx,
          minY: this.selectionBounds.minY + dy,
          maxX: this.selectionBounds.maxX + dx,
          maxY: this.selectionBounds.maxY + dy,
        };
        this.redrawInk();
        this.scheduleOverlayRedraw();
        return;
      }

      if (this.lassoCoords) {
        const needed = (this.lassoCount + 1) * 2;
        if (needed > this.lassoCoords.length) {
          const grown = new Float32Array(this.lassoCoords.length * 2);
          grown.set(this.lassoCoords);
          this.lassoCoords = grown;
        }
        this.lassoCoords[this.lassoCount * 2] = x;
        this.lassoCoords[this.lassoCount * 2 + 1] = y;
        this.lassoCount++;
        this.scheduleOverlayRedraw();
      }
      return;
    }
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    if (this.handleTouchRelease(event.pointerId, false)) {
      return;
    }

    if (event.pointerId !== this.activePointerId || this.destroyed) return;
    event.preventDefault();

    const tool = this.readOnly || this.activeForcePan ? 'pan' : this.settings.tool;
    if (
      (tool === 'pen' || tool === 'highlighter') &&
      !this.snappedShapeDraft &&
      Number.isFinite(event.clientX) &&
      Number.isFinite(event.clientY)
    ) {
      const { x, y } = this.toPageXY(event.clientX, event.clientY);
      if (this.rulerStrokeLocked && this.ruler.visible) {
        const snapped = snapPointToRulerEdge(x, y, this.ruler, 24, true);
        this.store.setStraightLineEndXY(snapped.x, snapped.y, 0);
      } else if (tool === 'highlighter' && this.settings.highlighterStraightLine) {
        this.store.setStraightLineEndXY(x, y);
      } else {
        this.store.appendXY(x, y, false);
      }
    }

    this.finishActiveInteraction(false);
  };

  private readonly handlePointerCancel = (event: PointerEvent): void => {
    if (this.handleTouchRelease(event.pointerId, true)) {
      return;
    }
    if (event.pointerId !== this.activePointerId) return;
    this.finishActiveInteraction(true);
  };

  private readonly handleLostPointerCapture = (event: PointerEvent): void => {
    if (this.handleTouchRelease(event.pointerId, true)) {
      return;
    }
    if (event.pointerId !== this.activePointerId) return;
    this.finishActiveInteraction(true);
  };

  private finishActiveInteraction(isCancel: boolean): void {
    const pointerId = this.activePointerId;
    this.activePointerId = null;
    this.clearHoldSnapTimer();

    if (pointerId !== null) {
      this.releaseCaptureSafely(pointerId);
    }

    const wasForcePan = this.activeForcePan;
    this.activeForcePan = false;
    const tool = this.readOnly || wasForcePan ? 'pan' : this.settings.tool;

    // Detect crisp Double-Tap-to-Undo gesture when enabled in Profile Settings
    const nowMs = performance.now();
    const isQuickTap =
      !isCancel &&
      this.pointerMaxTravelPx < 6 &&
      nowMs - this.pointerDownTimeMs < 240;

    if (tool === 'pan') {
      this.updateCursorStyle();
      // Quick tap in Pan mode peeks/hides Study Tape underneath, or triggers Double-Tap-to-Undo
      if (!isCancel && this.panTotalMove < 6) {
        const hitTape = this.store.findTapeAt(this.panDownPageX, this.panDownPageY);
        if (hitTape) {
          this.store.toggleTapeRevealed(hitTape.id);
          this.redrawOverlay();
          this.syncHistoryState(true);
          this.hooks.onAnnotationsMutated?.();
          this.lastTapSample = null;
          return;
        }
        if (this.prefs.doubleTapToUndo && !this.readOnly) {
          const tapNow = {
            x: this.pointerDownClientX,
            y: this.pointerDownClientY,
            timeMs: nowMs,
          };
          if (isDoubleTapUndoMatch(this.lastTapSample, tapNow)) {
            this.lastTapSample = null;
            if (this.store.canUndo()) {
              this.undo();
              this.hooks.onGestureFeedback?.('Undid · Double-tap');
            }
            return;
          }
          this.lastTapSample = { ...tapNow, createdUndoableStroke: false };
        }
      } else if (!isCancel) {
        const swipeDx = this.panLastClientX - this.panStartClientX;
        const swipeDy = this.panLastClientY - this.panStartClientY;
        const { vx, vy } = computeSmoothedPanVelocity(this.panSamples, nowMs);
        this.hooks.onPanEnd?.(vx, vy, swipeDx, swipeDy);
      }
      this.panSamples = [];
      return;
    }

    if (tool === 'timer-pen') {
      this.rulerStrokeLocked = false;
      const active = this.activeTimerStroke;
      this.activeTimerStroke = null;
      if (active) {
        if (isCancel) {
          this.timerStrokes = this.timerStrokes.filter((s) => s.id !== active.id);
        } else {
          const finishedAt = performance.now();
          active.finishedAt = finishedAt;
          this.timerGroupAnchorMs = finishedAt;
          this.startTimerLoop();
        }
      }
      this.redrawOverlay();
      this.hooks.onStatusChange?.('ready');
      this.emitTimerState(true);
      return;
    }

    if (tool === 'tape') {
      const draft = this.tapeDraft;
      this.tapeDraft = null;
      if (!isCancel && draft) {
        if (!draft.moved) {
          // Tap on existing Study Tape toggles peek/hide!
          const hit = this.store.findTapeAt(draft.startX, draft.startY);
          if (hit) {
            this.store.toggleTapeRevealed(hit.id);
          }
        } else {
          const x = Math.min(draft.startX, draft.currX);
          const width = Math.max(20, Math.abs(draft.currX - draft.startX));
          const height = this.settings.tapeThickness;
          const y = draft.startY - height * 0.5;
          this.store.addTape(x, y, width, height, this.settings.tapeColor);
        }
      }
      this.redrawOverlay();
      this.hooks.onStatusChange?.('ready');
      this.syncHistoryState(true);
      this.emitMetrics(true);
      this.hooks.onAnnotationsMutated?.();
      return;
    }

    if (tool === 'pen' || tool === 'highlighter') {
      // If Hold-to-Snap produced a crisp geometric shape, commit it as a ShapeAnnotation!
      if (this.snappedShapeDraft) {
        const snapped = this.snappedShapeDraft;
        this.snappedShapeDraft = null;
        if (!isCancel) {
          this.store.addShape(
            snapped.kind,
            snapped.x1,
            snapped.y1,
            snapped.x2,
            snapped.y2,
            this.settings.penColor,
            this.settings.penWidth,
            false
          );
          this.redrawInk();
        }
        this.redrawOverlay();
        this.renderedIndex = -1;
        this.initialDotDrawn = false;
        this.hooks.onStatusChange?.('ready');
        this.syncHistoryState(true);
        this.emitMetrics(true);
        this.hooks.onAnnotationsMutated?.();
        return;
      }

      const wasRulerLocked = this.rulerStrokeLocked;
      this.rulerStrokeLocked = false;

      const active = this.store.getActiveStroke();
      if (active) {
        // Double-Tap-to-Undo while holding Pen/Highlighter:
        // If two rapid stationary taps land on the same spot, discard this tap dot,
        // undo the first tap's stray dot, AND undo the prior real annotation!
        if (isQuickTap && this.prefs.doubleTapToUndo) {
          const tapNow = {
            x: this.pointerDownClientX,
            y: this.pointerDownClientY,
            timeMs: nowMs,
          };
          if (isDoubleTapUndoMatch(this.lastTapSample, tapNow)) {
            const firstWasStroke = this.lastTapSample?.createdUndoableStroke ?? false;
            this.lastTapSample = null;
            this.store.discardActiveStroke();
            if (firstWasStroke && this.store.canUndo()) {
              this.store.undo(); // remove stray first tap dot
            }
            if (this.store.canUndo()) {
              this.store.undo(); // undo the actual prior action
              this.hooks.onGestureFeedback?.('Undid · Double-tap');
            }
            this.redrawInk();
            this.redrawOverlay();
            this.renderedIndex = -1;
            this.initialDotDrawn = false;
            this.hooks.onStatusChange?.('ready');
            this.syncHistoryState(true);
            this.emitMetrics(true);
            this.hooks.onAnnotationsMutated?.();
            return;
          }
          this.lastTapSample = { ...tapNow, createdUndoableStroke: true };
        } else {
          this.lastTapSample = null;
        }

        if (active.tool === 'pen' && !wasRulerLocked) {
          finalizeIncrementalStroke(
            this.inkCtx,
            active,
            this.renderedIndex,
            DEFAULT_PEN_CONFIG.dotThresholdPx,
            this.initialDotDrawn
          );
          this.store.endStroke();
        } else {
          this.store.endStroke();
          this.redrawInk();
          this.redrawOverlay();
        }
      }
      this.renderedIndex = -1;
      this.initialDotDrawn = false;
      this.inkStylePrepared = false;
      this.hooks.onStatusChange?.('ready');
      this.syncHistoryState(false);
      this.emitMetrics(true);
      this.hooks.onAnnotationsMutated?.();
      return;
    }

    if (tool === 'eraser') {
      const hadErased =
        this.erasedStrokesBatch.length > 0 ||
        this.erasedAddedStrokesBatch.length > 0 ||
        this.erasedShapesBatch.length > 0 ||
        this.erasedTapesBatch.length > 0;
      if (this.erasedUsedPrecision) {
        this.store.commitPrecisionEraseBatch(
          this.erasedStrokesBatch,
          this.erasedAddedStrokesBatch,
          this.erasedShapesBatch,
          this.erasedTapesBatch
        );
      } else {
        this.store.commitEraseBatch(
          this.erasedStrokesBatch,
          this.erasedShapesBatch,
          this.erasedTapesBatch
        );
      }
      this.erasedStrokesBatch = [];
      this.erasedAddedStrokesBatch = [];
      this.erasedShapesBatch = [];
      this.erasedTapesBatch = [];
      this.erasedUsedPrecision = false;
      this.redrawOverlay();
      this.hooks.onStatusChange?.('ready');
      this.syncHistoryState(false);
      this.emitMetrics(true);
      if (hadErased) {
        this.hooks.onAnnotationsMutated?.();
      }
      if (!isCancel && this.settings.eraserAutoDeselect) {
        this.hooks.onAutoDeselectEraser?.();
      }
      return;
    }

    if (tool === 'shape') {
      const draft = this.shapeDraft;
      this.shapeDraft = null;
      if (!isCancel && draft && Math.hypot(draft.x2 - draft.x1, draft.y2 - draft.y1) > 3) {
        this.store.addShape(
          this.settings.shapeKind,
          draft.x1,
          draft.y1,
          draft.x2,
          draft.y2,
          this.settings.penColor,
          this.settings.penWidth,
          this.settings.shapeFill
        );
        this.redrawInk();
        this.hooks.onAnnotationsMutated?.();
      }
      this.redrawOverlay();
      this.hooks.onStatusChange?.('ready');
      this.syncHistoryState(false);
      this.emitMetrics(true);
      return;
    }

    if (tool === 'lasso') {
      if (this.lassoDragging) {
        this.lassoDragging = false;
        this.store.commitMoveStrokes(
          this.selectedStrokeIds,
          this.lassoDragTotalDx,
          this.lassoDragTotalDy
        );
        this.lassoDragTotalDx = 0;
        this.lassoDragTotalDy = 0;
        this.syncHistoryState(false);
        this.emitLassoSelection();
        this.hooks.onAnnotationsMutated?.();
        return;
      }

      if (!isCancel && this.lassoCoords && this.lassoCount >= 3) {
        const ids = this.store.selectStrokesByLasso(this.lassoCoords, this.lassoCount);
        this.lassoCoords = null;
        this.lassoCount = 0;
        if (ids.length > 0) {
          this.selectedStrokeIds = ids;
          this.selectionBounds = computeStrokesBounds(this.store.getStrokesByIds(ids));
          this.redrawOverlay();
          this.emitLassoSelection();
        } else {
          this.clearLassoSelection();
        }
      } else {
        this.clearLassoSelection();
      }
      return;
    }

    this.hooks.onStatusChange?.('ready');
  }

  private performEraseAt(x: number, y: number): void {
    if (this.erasedUsedPrecision) {
      const res = this.store.erasePrecisionAt(
        x,
        y,
        this.settings.eraserRadius,
        this.settings.eraserHighlighterOnly
      );
      if (
        res.removedStrokes.length > 0 ||
        res.removedShapes.length > 0 ||
        res.removedTapes.length > 0
      ) {
        // If a sub-stroke created earlier in this same drag gets sliced again,
        // prune it from erasedAddedStrokesBatch rather than recording it as an originally-present stroke.
        const addedSet = new Set(this.erasedAddedStrokesBatch.map((s) => s.id));
        for (const rem of res.removedStrokes) {
          if (addedSet.has(rem.id)) {
            this.erasedAddedStrokesBatch = this.erasedAddedStrokesBatch.filter((s) => s.id !== rem.id);
          } else {
            this.erasedStrokesBatch.push(rem);
          }
        }
        this.erasedAddedStrokesBatch.push(...res.addedStrokes);
        this.erasedShapesBatch.push(...res.removedShapes);
        this.erasedTapesBatch.push(...res.removedTapes);
        this.redrawInk();
        this.emitMetrics(false);
      }
      return;
    }

    const removed = this.store.eraseAt(
      x,
      y,
      this.settings.eraserRadius,
      this.settings.eraserHighlighterOnly
    );
    if (
      removed.strokes.length > 0 ||
      removed.shapes.length > 0 ||
      removed.tapes.length > 0
    ) {
      this.erasedStrokesBatch.push(...removed.strokes);
      this.erasedShapesBatch.push(...removed.shapes);
      this.erasedTapesBatch.push(...removed.tapes);
      this.redrawInk();
      this.emitMetrics(false);
    }
  }

  private startTimerLoop(): void {
    if (this.timerRafId !== null) return;
    const tick = (): void => {
      if (this.destroyed) {
        this.timerRafId = null;
        return;
      }
      const now = performance.now();
      const isDrawingTimer = this.activeTimerStroke !== null;
      const pruned = pruneEphemeralStrokes(
        this.timerStrokes,
        now,
        this.settings.timerPenMode,
        this.timerGroupAnchorMs,
        isDrawingTimer
      );
      this.timerStrokes = pruned.kept;
      if (this.timerStrokes.length === 0) {
        this.timerGroupAnchorMs = null;
      }
      this.redrawOverlay();
      this.emitTimerState(false, pruned.maxRemainingMs);

      if (this.timerStrokes.length > 0) {
        this.timerRafId = requestAnimationFrame(tick);
      } else {
        this.timerRafId = null;
        this.emitTimerState(true, 0);
      }
    };
    this.timerRafId = requestAnimationFrame(tick);
  }

  private stopTimerLoop(): void {
    if (this.timerRafId !== null) {
      cancelAnimationFrame(this.timerRafId);
      this.timerRafId = null;
    }
  }

  private emitTimerState(force: boolean, precomputedRemainingMs?: number): void {
    if (!this.hooks.onTimerPenStateChange || this.destroyed) return;
    const now = performance.now();
    if (!force && now - this.lastTimerEmitMs < 110) return;
    this.lastTimerEmitMs = now;

    const isWriting = this.activeTimerStroke !== null;
    let remainingMs = precomputedRemainingMs ?? 0;
    if (precomputedRemainingMs === undefined && this.timerStrokes.length > 0) {
      const pruned = pruneEphemeralStrokes(
        this.timerStrokes,
        now,
        this.settings.timerPenMode,
        this.timerGroupAnchorMs,
        isWriting
      );
      remainingMs = pruned.maxRemainingMs;
    }
    this.hooks.onTimerPenStateChange({
      activeCount: this.timerStrokes.length,
      remainingMs,
      isWriting,
    });
  }

  private emitLassoSelection(): void {
    if (this.selectedStrokeIds.length > 0 && this.selectionBounds) {
      this.hooks.onLassoSelectionChange?.({
        strokeIds: [...this.selectedStrokeIds],
        bounds: { ...this.selectionBounds },
      });
    } else {
      this.hooks.onLassoSelectionChange?.(null);
    }
  }

  private releaseCaptureSafely(pointerId: number): void {
    try {
      if (this.overlayCanvas.hasPointerCapture(pointerId)) {
        this.overlayCanvas.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore if capture was already released.
    }
  }

  private syncHistoryState(force: boolean, syncOverlays = false): void {
    const hasAnnotations = this.store.hasAnnotations();
    const canUndo = this.store.canUndo();
    const canRedo = this.store.canRedo();
    const tapeStats = this.store.getTapeStats();

    if (
      force ||
      syncOverlays ||
      hasAnnotations !== this.lastHasAnnotations ||
      canUndo !== this.lastCanUndo ||
      canRedo !== this.lastCanRedo ||
      tapeStats.total !== this.lastTapeTotal ||
      tapeStats.revealed !== this.lastTapeRevealed
    ) {
      this.lastHasAnnotations = hasAnnotations;
      this.lastCanUndo = canUndo;
      this.lastCanRedo = canRedo;
      this.lastTapeTotal = tapeStats.total;
      this.lastTapeRevealed = tapeStats.revealed;
      this.hooks.onHistoryStateChange?.({
        hasAnnotations,
        canUndo,
        canRedo,
        tapeTotal: tapeStats.total,
        tapeRevealed: tapeStats.revealed,
        syncOverlays,
      });
    }
  }

  private emitMetrics(force: boolean): void {
    if (!this.hooks.onMetricsChange || this.destroyed) return;
    if (!force && !this.diagnosticsEnabled) return;

    const now = performance.now();
    if (!force && now - this.lastMetricsEmitTime < 100) return;
    this.lastMetricsEmitTime = now;
    this.hooks.onMetricsChange(this.getMetrics());
  }
}
