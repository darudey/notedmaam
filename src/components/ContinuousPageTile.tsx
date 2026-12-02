import { memo, useEffect, useRef, useState } from 'react';
import {
  clearTransparentLayer,
  configureCanvasContext,
  drawElementVector,
  drawPaperTemplate,
  drawStudyTape,
  redrawPageAnnotations,
} from '../pad/canvasRenderer';
import { computeCanvasBackingSize } from '../pad/geometry';
import type { PageAnnotationStore } from '../pad/pageHistory';
import type { DocumentPage } from '../pad/types';
import { renderPdfPageToCanvas, type LoadedPdfDocument } from '../pdf/pdfEngine';

export interface ContinuousPageTileProps {
  page: DocumentPage;
  pageIndex: number;
  isActive: boolean;
  isNearActive: boolean;
  effectiveWidth: number;
  effectiveHeight: number;
  displayWidth: number;
  displayHeight: number;
  loadedPdf: LoadedPdfDocument | null;
  store: PageAnnotationStore;
  /** Incremented only when this specific page's annotations changed (or on deactivation). */
  inkVersion: number;
  onRegisterPdfCanvas: (pageId: string, canvas: HTMLCanvasElement | null) => void;
  onActivatePage: (pageId: string, fromHover: boolean) => void;
  onPdfRendered?: (pageId: string) => void;
}

/**
 * High-performance continuous-scroll page sheet tile.
 *
 * - Renders & caches its own PDF / notebook paper template canvas so scrolling smoothly
 *   across pages NEVER triggers redundant PDF.js re-renders or flicker.
 * - When inactive, paints committed strokes, highlights, shapes, study tapes, elements, and
 *   text notes cleanly so multi-page annotations remain 100% visible while scrolling.
 * - When active, hides passive annotation layers while the persistent interactive
 *   AnnotationController stage sits directly on top with zero canvas unmount/remount.
 */
export const ContinuousPageTile = memo(function ContinuousPageTile({
  page,
  pageIndex,
  isActive,
  isNearActive,
  effectiveWidth,
  effectiveHeight,
  displayWidth,
  displayHeight,
  loadedPdf,
  store,
  inkVersion,
  onRegisterPdfCanvas,
  onActivatePage,
  onPdfRendered,
}: ContinuousPageTileProps) {
  const tileRef = useRef<HTMLDivElement | null>(null);
  const pdfCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const passiveInkCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const passiveTopCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isNearViewport, setIsNearViewport] = useState(isNearActive);

  // Track proximity to scroll viewport bidirectionally so off-screen pages release GPU VRAM
  useEffect(() => {
    if (isNearActive) {
      setIsNearViewport(true);
      return;
    }
    const el = tileRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setIsNearViewport(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          setIsNearViewport(entry.isIntersecting);
        }
      },
      { rootMargin: '1100px 0px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [isNearActive]);

  // Register PDF canvas ref with parent and reclaim all tile canvas VRAM on unmount
  useEffect(() => {
    const pdfCanvas = pdfCanvasRef.current;
    onRegisterPdfCanvas(page.id, pdfCanvas);
    return () => {
      onRegisterPdfCanvas(page.id, null);
      if (pdfCanvas) {
        pdfCanvas.width = 0;
        pdfCanvas.height = 0;
      }
      const inkC = passiveInkCanvasRef.current;
      if (inkC) {
        inkC.width = 0;
        inkC.height = 0;
      }
      const topC = passiveTopCanvasRef.current;
      if (topC) {
        topC.width = 0;
        topC.height = 0;
      }
    };
  }, [onRegisterPdfCanvas, page.id]);

  // Render PDF page or paper template when near viewport; release GPU backing store when far offscreen
  useEffect(() => {
    const pdfCanvas = pdfCanvasRef.current;
    if (!pdfCanvas) return;
    if (!isNearViewport) {
      if (pdfCanvas.width !== 0 || pdfCanvas.height !== 0) {
        pdfCanvas.width = 0;
        pdfCanvas.height = 0;
      }
      return;
    }

    const dims = computeCanvasBackingSize(
      displayWidth,
      displayHeight,
      window.devicePixelRatio || 1,
      2,
      7_500_000
    );

    if (page.pdfPageIndex !== null && loadedPdf) {
      let cancelled = false;
      void renderPdfPageToCanvas(
        loadedPdf.proxy,
        page.pdfPageIndex,
        pdfCanvas,
        dims.cssWidth,
        dims.cssHeight,
        dims.dpr,
        page.rotation ?? 0
      )
        .then(() => {
          if (!cancelled) onPdfRendered?.(page.id);
        })
        .catch(() => {
          // Safely ignored if superseded by zoom/tab switch
        });
      return () => {
        cancelled = true;
      };
    } else {
      pdfCanvas.width = dims.pixelWidth;
      pdfCanvas.height = dims.pixelHeight;
      pdfCanvas.style.width = `${dims.cssWidth}px`;
      pdfCanvas.style.height = `${dims.cssHeight}px`;
      const ctx = pdfCanvas.getContext('2d', { alpha: false });
      if (ctx) {
        const sx = dims.pixelWidth / effectiveWidth;
        const sy = dims.pixelHeight / effectiveHeight;
        ctx.setTransform(sx, 0, 0, sy, 0, 0);
        drawPaperTemplate(ctx, effectiveWidth, effectiveHeight, page.template);
      }
      onPdfRendered?.(page.id);
    }
  }, [
    displayHeight,
    displayWidth,
    effectiveHeight,
    effectiveWidth,
    isNearViewport,
    loadedPdf,
    onPdfRendered,
    page.id,
    page.pdfPageIndex,
    page.rotation,
    page.template,
  ]);

  const pageState = !isActive ? store.getPageState(page.id) : null;
  const hasPassiveInk = Boolean(
    pageState && (pageState.strokes.length > 0 || pageState.shapes.length > 0)
  );
  const hasPassiveTop = Boolean(
    pageState &&
      (pageState.tapes.length > 0 ||
        pageState.elements.some((el) => el.kind !== 'image'))
  );
  const passiveTexts = pageState?.texts ?? [];
  const passiveImages = pageState
    ? pageState.elements.filter((el) => el.kind === 'image' && el.imageDataUrl)
    : [];

  // Paint passive static ink/shapes when this page is NOT the active interactive page
  useEffect(() => {
    const canvas = passiveInkCanvasRef.current;
    if (!canvas) return;
    if (isActive || !isNearViewport || !hasPassiveInk) {
      if (canvas.width !== 0 || canvas.height !== 0) {
        canvas.width = 0;
        canvas.height = 0;
      }
      return;
    }
    const st = store.getPageState(page.id);

    const dims = computeCanvasBackingSize(
      displayWidth,
      displayHeight,
      window.devicePixelRatio || 1,
      2,
      5_000_000
    );
    canvas.width = dims.pixelWidth;
    canvas.height = dims.pixelHeight;
    canvas.style.width = `${dims.cssWidth}px`;
    canvas.style.height = `${dims.cssHeight}px`;

    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;
    const scaleX = dims.pixelWidth / Math.max(1, effectiveWidth);
    const scaleY = dims.pixelHeight / Math.max(1, effectiveHeight);
    redrawPageAnnotations(
      ctx,
      st.strokes,
      st.shapes,
      null,
      effectiveWidth,
      effectiveHeight,
      scaleX,
      scaleY
    );
  }, [
    displayHeight,
    displayWidth,
    effectiveHeight,
    effectiveWidth,
    hasPassiveInk,
    inkVersion,
    isActive,
    isNearViewport,
    page.id,
    store,
  ]);

  // Paint passive opaque study tapes & vector elements when this page is NOT active
  useEffect(() => {
    const canvas = passiveTopCanvasRef.current;
    if (!canvas) return;
    if (isActive || !isNearViewport || !hasPassiveTop) {
      if (canvas.width !== 0 || canvas.height !== 0) {
        canvas.width = 0;
        canvas.height = 0;
      }
      return;
    }
    const st = store.getPageState(page.id);

    const dims = computeCanvasBackingSize(
      displayWidth,
      displayHeight,
      window.devicePixelRatio || 1,
      2,
      5_000_000
    );
    canvas.width = dims.pixelWidth;
    canvas.height = dims.pixelHeight;
    canvas.style.width = `${dims.cssWidth}px`;
    canvas.style.height = `${dims.cssHeight}px`;

    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;
    const scaleX = dims.pixelWidth / Math.max(1, effectiveWidth);
    const scaleY = dims.pixelHeight / Math.max(1, effectiveHeight);
    configureCanvasContext(ctx, scaleX, scaleY);
    clearTransparentLayer(ctx, effectiveWidth, effectiveHeight);
    for (const tape of st.tapes) {
      drawStudyTape(ctx, tape);
    }
    for (const el of st.elements) {
      if (el.kind !== 'image') {
        drawElementVector(ctx, el);
      }
    }
  }, [
    displayHeight,
    displayWidth,
    effectiveHeight,
    effectiveWidth,
    hasPassiveTop,
    inkVersion,
    isActive,
    isNearViewport,
    page.id,
    store,
  ]);

  const scaleToDisplayX = displayWidth / Math.max(1, effectiveWidth);
  const scaleToDisplayY = displayHeight / Math.max(1, effectiveHeight);

  return (
    <div
      ref={tileRef}
      data-testid="page-tile"
      data-page-id={page.id}
      data-page-index={pageIndex}
      data-active={isActive ? 'true' : 'false'}
      onPointerEnter={(e) => {
        if (!isActive && (e.pointerType === 'mouse' || e.pointerType === 'pen')) {
          onActivatePage(page.id, true);
        }
      }}
      onPointerDown={(e) => {
        if (!isActive && e.isPrimary && (e.pointerType !== 'mouse' || e.button === 0)) {
          onActivatePage(page.id, false);
        }
      }}
      className="relative shrink-0 bg-white shadow-[0_1px_10px_rgba(15,23,42,0.08)] ring-1 ring-black/8"
      style={{
        width: `${displayWidth}px`,
        height: `${displayHeight}px`,
      }}
    >
      {/* Layer 1: Static High-DPI PDF / Notebook Paper Template */}
      <canvas
        ref={pdfCanvasRef}
        data-testid={isActive ? 'pdf-canvas' : 'pdf-canvas-passive'}
        className="pointer-events-none absolute inset-0 block h-full w-full"
      />

      {/* Passive Layer 2: Committed Ink & Highlighter Preview (hidden when active stage overlays this sheet) */}
      {!isActive && isNearViewport && hasPassiveInk && (
        <canvas
          ref={passiveInkCanvasRef}
          className="pointer-events-none absolute inset-0 block h-full w-full mix-blend-multiply"
        />
      )}

      {/* Passive Layer 3: Study Tapes & Vector Diagrams/Stamps */}
      {!isActive && isNearViewport && hasPassiveTop && (
        <canvas
          ref={passiveTopCanvasRef}
          className="pointer-events-none absolute inset-0 block h-full w-full"
        />
      )}

      {/* Passive Layer 4: Inserted Photos */}
      {!isActive &&
        passiveImages.map((img) => (
          <img
            key={img.id}
            src={img.imageDataUrl}
            alt=""
            draggable={false}
            className="pointer-events-none absolute select-none object-contain"
            style={{
              left: `${img.x * scaleToDisplayX}px`,
              top: `${img.y * scaleToDisplayY}px`,
              width: `${img.width * scaleToDisplayX}px`,
              height: `${img.height * scaleToDisplayY}px`,
            }}
          />
        ))}

      {/* Passive Layer 5: Read-Only Text & Sticky Notes Preview */}
      {!isActive &&
        passiveTexts.map((t) =>
          t.variant === 'sticky' ? (
            t.collapsed ? (
              <div
                key={t.id}
                className="pointer-events-none absolute rounded-md border border-black/10 px-1.5 py-0.5 text-[10px] font-semibold shadow-xs"
                style={{
                  left: `${t.x * scaleToDisplayX}px`,
                  top: `${t.y * scaleToDisplayY}px`,
                  backgroundColor: t.bgColor ?? '#FEF3C7',
                  color: t.color,
                }}
              >
                Note
              </div>
            ) : (
              <div
                key={t.id}
                className="pointer-events-none absolute rounded-md border border-black/10 px-2 py-1.5 shadow-xs"
                style={{
                  left: `${t.x * scaleToDisplayX}px`,
                  top: `${t.y * scaleToDisplayY}px`,
                  width: `${150 * scaleToDisplayX}px`,
                  backgroundColor: t.bgColor ?? '#FEF3C7',
                  color: t.color,
                  fontSize: `${Math.max(9, t.fontSize * scaleToDisplayY)}px`,
                  lineHeight: 1.35,
                }}
              >
                <div className="whitespace-pre-wrap break-words">{t.text}</div>
              </div>
            )
          ) : (
            <div
              key={t.id}
              className="pointer-events-none absolute whitespace-pre-wrap break-words"
              style={{
                left: `${t.x * scaleToDisplayX}px`,
                top: `${t.y * scaleToDisplayY}px`,
                color: t.color,
                fontSize: `${Math.max(9, t.fontSize * scaleToDisplayY)}px`,
                lineHeight: 1.35,
              }}
            >
              {t.text}
            </div>
          )
        )}
    </div>
  );
});
