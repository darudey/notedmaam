import { useCallback, useEffect, useRef } from 'react';
import { ArrowLeft, ArrowRight, CornerDownLeft, X } from 'lucide-react';
import {
  clearTransparentLayer,
  configureCanvasContext,
  drawCompleteStroke,
  drawDotXY,
  drawIncrementalStroke,
  drawShapeAnnotation,
  finalizeIncrementalStroke,
} from '../pad/canvasRenderer';
import type { PageAnnotationStore } from '../pad/pageHistory';
import {
  DEFAULT_PEN_CONFIG,
  type PageRect,
  type ShapeAnnotation,
  type Stroke,
  type StudyTapeAnnotation,
  type ToolSettings,
} from '../pad/types';

interface ZoomWindowPanelProps {
  pdfCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  store: PageAnnotationStore;
  pageWidth: number;
  pageHeight: number;
  zoomRect: PageRect;
  magnification: number;
  settings: ToolSettings;
  renderVersion: number;
  onAdvance: (direction: 'prev' | 'next' | 'newline') => void;
  onChangeMagnification: (mag: number) => void;
  onAnnotationMutated: () => void;
  onClose: () => void;
}

const MAG_OPTIONS = [1.8, 2.4, 3.0] as const;

/**
 * GoodNotes Signature "Zoom Window" — a docked bottom magnified writing strip
 * that lets smartphone/tablet users write large, relaxed handwriting with a finger
 * or stylus while mapping cleanly into tiny, neat ink inside the PDF margins.
 */
export function ZoomWindowPanel({
  pdfCanvasRef,
  store,
  pageWidth,
  pageHeight,
  zoomRect,
  magnification,
  settings,
  renderVersion,
  onAdvance,
  onChangeMagnification,
  onAnnotationMutated,
  onClose,
}: ZoomWindowPanelProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activePointerRef = useRef<number | null>(null);
  const renderedIndexRef = useRef<number>(-1);
  const initialDotRef = useRef<boolean>(false);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const zoomRectRef = useRef(zoomRect);
  zoomRectRef.current = zoomRect;

  const getVisiblePageDims = useCallback((cssW: number, cssH: number) => {
    const rect = zoomRectRef.current;
    const width = Math.max(1, rect.width);
    const height = Math.max(1, (width * cssH) / Math.max(1, cssW));
    return { x: rect.x, y: rect.y, width, height };
  }, []);

  const paintZoomCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const cssWidth = Math.max(240, Math.floor(container.clientWidth));
    const cssHeight = Math.max(116, Math.floor(container.clientHeight));
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    const pixelW = Math.round(cssWidth * dpr);
    const pixelH = Math.round(cssHeight * dpr);
    if (canvas.width !== pixelW || canvas.height !== pixelH) {
      canvas.width = pixelW;
      canvas.height = pixelH;
      canvas.style.width = `${cssWidth}px`;
      canvas.style.height = `${cssHeight}px`;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, pixelW, pixelH);

    // 1. Copy magnified 1:1 aspect-ratio slice of the underlying PDF / paper canvas
    const pdfCanvas = pdfCanvasRef.current;
    const vis = getVisiblePageDims(cssWidth, cssHeight);
    if (pdfCanvas && pdfCanvas.width > 0 && pdfCanvas.height > 0) {
      const clampedSrcH = Math.min(vis.height, Math.max(1, pageHeight - vis.y));
      const srcX = (vis.x / Math.max(1, pageWidth)) * pdfCanvas.width;
      const srcY = (vis.y / Math.max(1, pageHeight)) * pdfCanvas.height;
      const srcW = (vis.width / Math.max(1, pageWidth)) * pdfCanvas.width;
      const srcH = (clampedSrcH / Math.max(1, pageHeight)) * pdfCanvas.height;
      const dstH = (clampedSrcH / vis.height) * pixelH;
      ctx.drawImage(pdfCanvas, srcX, srcY, srcW, srcH, 0, 0, pixelW, dstH);
    }

    // 2. Transform into page coordinates with uniform isotropic scale (sx === sy)
    const scale = pixelW / vis.width;
    ctx.save();
    ctx.setTransform(scale, 0, 0, scale, -vis.x * scale, -vis.y * scale);

    const page = store.getPageState();
    for (let i = 0; i < page.strokes.length; i++) {
      if (page.strokes[i].tool === 'highlighter') {
        drawCompleteStroke(ctx, page.strokes[i], DEFAULT_PEN_CONFIG.dotThresholdPx);
      }
    }
    for (let i = 0; i < page.strokes.length; i++) {
      if (page.strokes[i].tool === 'pen') {
        drawCompleteStroke(ctx, page.strokes[i], DEFAULT_PEN_CONFIG.dotThresholdPx);
      }
    }
    for (let i = 0; i < page.shapes.length; i++) {
      drawShapeAnnotation(ctx, page.shapes[i]);
    }

    // Subtle right-hand auto-advance zone hint (just like GoodNotes!)
    ctx.fillStyle = 'rgba(37, 99, 235, 0.05)';
    ctx.fillRect(vis.x + vis.width * 0.82, vis.y, vis.width * 0.18, vis.height);
    ctx.strokeStyle = 'rgba(37, 99, 235, 0.25)';
    ctx.lineWidth = 1 / Math.max(1, scale / dpr);
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(vis.x + vis.width * 0.82, vis.y);
    ctx.lineTo(vis.x + vis.width * 0.82, vis.y + vis.height);
    ctx.stroke();

    ctx.restore();
  }, [getVisiblePageDims, pageHeight, pageWidth, pdfCanvasRef, store]);

  useEffect(() => {
    paintZoomCanvas();
  }, [paintZoomCanvas, zoomRect, renderVersion]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => paintZoomCanvas());
    ro.observe(el);
    return () => ro.disconnect();
  }, [paintZoomCanvas]);

  // Direct zero-React-render writing inside the magnified Zoom Window
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const toPageCoords = (clientX: number, clientY: number) => {
      const bounds = canvas.getBoundingClientRect();
      const vis = getVisiblePageDims(bounds.width, bounds.height);
      const nx = (clientX - bounds.left) / Math.max(1, bounds.width);
      const ny = (clientY - bounds.top) / Math.max(1, bounds.height);
      return {
        x: vis.x + nx * vis.width,
        y: vis.y + ny * vis.height,
      };
    };

    const getZoomCtxTransform = () => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      const bounds = canvas.getBoundingClientRect();
      const vis = getVisiblePageDims(bounds.width, bounds.height);
      const scale = canvas.width / Math.max(1, vis.width);
      configureCanvasContext(ctx, scale, scale);
      ctx.setTransform(scale, 0, 0, scale, -vis.x * scale, -vis.y * scale);
      return ctx;
    };

    let erasedStrokes: Stroke[] = [];
    let erasedAddedStrokes: Stroke[] = [];
    let erasedShapes: ShapeAnnotation[] = [];
    let erasedTapes: StudyTapeAnnotation[] = [];
    let activeToolAtDown: 'pen' | 'highlighter' | 'eraser' | null = null;
    let usedPrecision = false;

    const performZoomErase = (x: number, y: number, cur: ToolSettings): boolean => {
      if (usedPrecision) {
        const res = store.erasePrecisionAt(x, y, cur.eraserRadius, cur.eraserHighlighterOnly);
        if (
          res.removedStrokes.length === 0 &&
          res.removedShapes.length === 0 &&
          res.removedTapes.length === 0
        ) {
          return false;
        }
        const addedSet = new Set(erasedAddedStrokes.map((s) => s.id));
        for (const rem of res.removedStrokes) {
          if (addedSet.has(rem.id)) {
            erasedAddedStrokes = erasedAddedStrokes.filter((s) => s.id !== rem.id);
          } else {
            erasedStrokes.push(rem);
          }
        }
        erasedAddedStrokes.push(...res.addedStrokes);
        erasedShapes.push(...res.removedShapes);
        erasedTapes.push(...res.removedTapes);
        return true;
      }

      const res = store.eraseAt(x, y, cur.eraserRadius, cur.eraserHighlighterOnly);
      if (res.strokes.length === 0 && res.shapes.length === 0 && res.tapes.length === 0) {
        return false;
      }
      erasedStrokes.push(...res.strokes);
      erasedShapes.push(...res.shapes);
      erasedTapes.push(...res.tapes);
      return true;
    };

    const onDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (activePointerRef.current !== null) return;
      e.preventDefault();
      activePointerRef.current = e.pointerId;
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic events
      }

      const { x, y } = toPageCoords(e.clientX, e.clientY);
      const cur = settingsRef.current;

      if (cur.tool === 'eraser') {
        activeToolAtDown = 'eraser';
        usedPrecision = cur.eraserMode === 'precision';
        erasedStrokes = [];
        erasedAddedStrokes = [];
        erasedShapes = [];
        erasedTapes = [];
        if (performZoomErase(x, y, cur)) {
          paintZoomCanvas();
        }
        return;
      }

      const isHighlighter = cur.tool === 'highlighter';
      activeToolAtDown = isHighlighter ? 'highlighter' : 'pen';
      const stroke = store.beginStrokeXY(x, y, {
        tool: activeToolAtDown,
        color: isHighlighter ? cur.highlighterColor : cur.penColor,
        lineWidth: isHighlighter ? cur.highlighterWidth : cur.penWidth,
        opacity: isHighlighter ? 0.42 : 1,
        pointerType: e.pointerType || 'touch',
        startedAt: e.timeStamp || performance.now(),
        penStyle: isHighlighter ? undefined : cur.penStyle,
      });

      renderedIndexRef.current = -1;
      initialDotRef.current = true;
      const ctx = getZoomCtxTransform();
      if (ctx) {
        drawDotXY(ctx, x, y, stroke.lineWidth, stroke.color, stroke.opacity);
      }
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== activePointerRef.current) return;
      e.preventDefault();
      const { x, y } = toPageCoords(e.clientX, e.clientY);
      const cur = settingsRef.current;

      if (activeToolAtDown === 'eraser') {
        if (performZoomErase(x, y, cur)) {
          paintZoomCanvas();
        }
        return;
      }

      if (store.appendXY(x, y, true)) {
        const active = store.getActiveStroke();
        const ctx = getZoomCtxTransform();
        if (active && ctx) {
          renderedIndexRef.current = drawIncrementalStroke(ctx, active, renderedIndexRef.current);
        }
      }
    };

    const finishPointer = (pointerId: number, isCancel: boolean) => {
      if (pointerId !== activePointerRef.current) return;
      activePointerRef.current = null;
      const toolUsed = activeToolAtDown;
      activeToolAtDown = null;
      try {
        if (canvas.hasPointerCapture(pointerId)) {
          canvas.releasePointerCapture(pointerId);
        }
      } catch {
        // Ignore
      }

      if (toolUsed === 'eraser') {
        const hadErased =
          erasedStrokes.length > 0 ||
          erasedAddedStrokes.length > 0 ||
          erasedShapes.length > 0 ||
          erasedTapes.length > 0;
        if (usedPrecision) {
          store.commitPrecisionEraseBatch(
            erasedStrokes,
            erasedAddedStrokes,
            erasedShapes,
            erasedTapes
          );
        } else {
          store.commitEraseBatch(erasedStrokes, erasedShapes, erasedTapes);
        }
        erasedStrokes = [];
        erasedAddedStrokes = [];
        erasedShapes = [];
        erasedTapes = [];
        usedPrecision = false;
        if (hadErased) {
          onAnnotationMutated();
        }
        paintZoomCanvas();
        return;
      }

      const active = store.getActiveStroke();
      if (active) {
        if (isCancel) {
          store.discardActiveStroke();
        } else {
          const ctx = getZoomCtxTransform();
          if (ctx) {
            finalizeIncrementalStroke(
              ctx,
              active,
              renderedIndexRef.current,
              DEFAULT_PEN_CONFIG.dotThresholdPx,
              initialDotRef.current
            );
          }
          store.endStroke();
        }
      }
      renderedIndexRef.current = -1;
      initialDotRef.current = false;
      if (!isCancel) {
        onAnnotationMutated();
      }
      paintZoomCanvas();
    };

    const onUp = (e: PointerEvent) => {
      if (e.pointerId !== activePointerRef.current) return;
      e.preventDefault();
      finishPointer(e.pointerId, false);
    };

    const onCancel = (e: PointerEvent) => {
      if (e.pointerId !== activePointerRef.current) return;
      finishPointer(e.pointerId, true);
    };

    const preventTouch = (e: Event) => {
      if (e.cancelable) e.preventDefault();
    };

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onCancel);
    canvas.addEventListener('lostpointercapture', onCancel);
    canvas.addEventListener('touchstart', preventTouch, { passive: false });
    canvas.addEventListener('touchmove', preventTouch, { passive: false });

    return () => {
      if (activePointerRef.current !== null) {
        finishPointer(activePointerRef.current, true);
      }
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onCancel);
      canvas.removeEventListener('lostpointercapture', onCancel);
      canvas.removeEventListener('touchstart', preventTouch);
      canvas.removeEventListener('touchmove', preventTouch);
      const ctx = canvas.getContext('2d');
      if (ctx) clearTransparentLayer(ctx, canvas.width, canvas.height);
    };
  }, [onAnnotationMutated, paintZoomCanvas, store]);

  return (
    <section
      aria-label="Zoom writing window"
      data-testid="zoom-window-panel"
      className="shrink-0 border-t-2 border-blue-500/80 bg-white shadow-[0_-4px_16px_rgba(15,23,42,0.10)] select-none"
    >
      {/* Compact Zoom Window Header */}
      <div className="flex h-9 items-center justify-between gap-2 border-b border-neutral-200 bg-neutral-50 px-3">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-blue-700 whitespace-nowrap">
            Zoom Box
          </span>
          <div className="flex items-center gap-0.5 rounded bg-neutral-200/70 p-0.5">
            {MAG_OPTIONS.map((mag) => (
              <button
                key={mag}
                type="button"
                onClick={() => onChangeMagnification(mag)}
                className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-medium transition-colors ${
                  Math.abs(magnification - mag) < 0.05
                    ? 'bg-white text-neutral-950 shadow-xs'
                    : 'text-neutral-600 hover:text-neutral-900'
                }`}
              >
                {mag.toFixed(1)}×
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onAdvance('prev')}
            aria-label="Move zoom box left"
            title="Move left"
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-100"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => onAdvance('next')}
            aria-label="Advance zoom box right"
            title="Advance right"
            className="inline-flex h-7 items-center gap-1 rounded border border-neutral-200 bg-white px-2 text-xs font-medium text-neutral-700 hover:bg-neutral-100 whitespace-nowrap"
          >
            <span>Next</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => onAdvance('newline')}
            aria-label="Zoom box new line"
            title="Return to next line"
            className="inline-flex h-7 items-center gap-1 rounded border border-neutral-200 bg-white px-2 text-xs font-medium text-neutral-700 hover:bg-neutral-100 whitespace-nowrap"
          >
            <CornerDownLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Line</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close zoom window"
            className="ml-1 inline-flex h-7 w-7 items-center justify-center rounded text-neutral-500 hover:bg-neutral-200/70 hover:text-neutral-900"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Magnified Interactive Writing Surface */}
      <div
        ref={containerRef}
        className="relative h-[156px] sm:h-[188px] w-full overflow-hidden bg-white"
      >
        <canvas
          ref={canvasRef}
          data-testid="zoom-window-canvas"
          aria-label="Magnified zoom writing canvas"
          className="writing-surface block h-full w-full cursor-crosshair"
        />
      </div>
    </section>
  );
}
