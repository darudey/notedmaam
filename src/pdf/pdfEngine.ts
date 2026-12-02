import type * as PdfJsTypes from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { DocumentPage } from '../pad/types';

// Lazy-load PDF.js on demand so the initial app shell paints immediately without parsing PDF.js.
let pdfjsPromise: Promise<typeof PdfJsTypes> | null = null;
function getPdfJs(): Promise<typeof PdfJsTypes> {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist').then((mod) => {
      // Bind bundled local worker URL (works offline & in Vite dev/build without external CDNs).
      mod.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
      return mod;
    });
  }
  return pdfjsPromise;
}

export interface LoadedPdfDocument {
  readonly proxy: PdfJsTypes.PDFDocumentProxy;
  readonly bytes: Uint8Array;
  readonly pages: DocumentPage[];
  readonly destroy: () => Promise<void>;
}

export interface PdfSearchMatch {
  readonly pdfPageIndex: number;
  readonly count: number;
  readonly snippet: string;
}

/**
 * Loads raw PDF bytes into PDF.js and extracts logical page dimensions for every page.
 */
export async function loadPdfFromBytes(
  rawBytes: Uint8Array,
  idPrefix = 'pdf'
): Promise<LoadedPdfDocument> {
  if (!rawBytes || rawBytes.byteLength === 0) {
    throw new Error('The selected PDF file is empty.');
  }
  const pdfjsLib = await getPdfJs();
  const exportCopy = rawBytes.slice();
  const workerCopy = rawBytes.slice();

  const loadingTask = pdfjsLib.getDocument({ data: workerCopy });
  const proxy = await loadingTask.promise;

  const pages: DocumentPage[] = [];
  for (let pageNum = 1; pageNum <= proxy.numPages; pageNum++) {
    const pdfPage = await proxy.getPage(pageNum);
    try {
      const viewport = pdfPage.getViewport({ scale: 1 });
      pages.push({
        id: `${idPrefix}-p${pageNum}`,
        pdfPageIndex: pageNum,
        width: Math.round(viewport.width),
        height: Math.round(viewport.height),
        template: 'blank',
        bookmarked: false,
        rotation: 0,
      });
    } finally {
      try {
        pdfPage.cleanup();
      } catch {
        // Ignore cleanup errors if document was destroyed mid-load.
      }
    }
  }

  return {
    proxy,
    bytes: exportCopy,
    pages,
    destroy: async () => {
      try {
        await loadingTask.destroy();
      } catch {
        // Ignore teardown errors if worker was already terminated.
      }
    },
  };
}

/**
 * Searches real PDF text content across all pages via PDF.js getTextContent().
 */
export async function searchPdfText(
  proxy: PdfJsTypes.PDFDocumentProxy,
  rawQuery: string
): Promise<PdfSearchMatch[]> {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return [];

  const matches: PdfSearchMatch[] = [];
  for (let pageNum = 1; pageNum <= proxy.numPages; pageNum++) {
    const page = await proxy.getPage(pageNum);
    try {
      const textContent = await page.getTextContent();
      const combined = textContent.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();

      const lower = combined.toLowerCase();
      let idx = lower.indexOf(query);
      if (idx === -1) continue;

      let count = 0;
      const firstIdx = idx;
      while (idx !== -1) {
        count++;
        idx = lower.indexOf(query, idx + query.length);
      }

      const start = Math.max(0, firstIdx - 28);
      const end = Math.min(combined.length, firstIdx + query.length + 44);
      const snippet =
        (start > 0 ? '…' : '') +
        combined.slice(start, end) +
        (end < combined.length ? '…' : '');

      matches.push({ pdfPageIndex: pageNum, count, snippet });
    } finally {
      try {
        page.cleanup();
      } catch {
        // Ignore cleanup errors if document was destroyed mid-search.
      }
    }
  }

  return matches;
}

/**
 * Renders a PDF.js page onto a target canvas at exact backing pixel resolution,
 * supporting page rotation and safely cancelling superseded in-flight renders.
 */
const activeRenderTasks = new WeakMap<HTMLCanvasElement, PdfJsTypes.RenderTask>();
const activeRenderSeq = new WeakMap<HTMLCanvasElement, number>();

/** Safe cap well below iPad Safari's ~16.7 MP hard canvas backing-store crash limit */
const MAX_PDF_CANVAS_PIXELS = 12_000_000;

export async function renderPdfPageToCanvas(
  proxy: PdfJsTypes.PDFDocumentProxy,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  rotation: 0 | 90 | 180 | 270 = 0
): Promise<void> {
  const nextSeq = (activeRenderSeq.get(canvas) ?? 0) + 1;
  activeRenderSeq.set(canvas, nextSeq);

  const existingTask = activeRenderTasks.get(canvas);
  if (existingTask) {
    try {
      existingTask.cancel();
    } catch {
      // Ignore cancellation errors on already-completed tasks.
    }
    activeRenderTasks.delete(canvas);
  }

  const page = await proxy.getPage(pageNumber);
  // Abort if a newer render request superseded this one while awaiting getPage()
  if (activeRenderSeq.get(canvas) !== nextSeq) {
    return;
  }

  let effectiveDpr = Math.max(1, dpr);
  const rawPixels = Math.max(1, cssWidth * effectiveDpr) * Math.max(1, cssHeight * effectiveDpr);
  if (rawPixels > MAX_PDF_CANVAS_PIXELS) {
    effectiveDpr *= Math.sqrt(MAX_PDF_CANVAS_PIXELS / rawPixels);
  }

  const pixelWidth = Math.max(1, Math.round(cssWidth * effectiveDpr));
  const pixelHeight = Math.max(1, Math.round(cssHeight * effectiveDpr));

  const baseViewport = page.getViewport({ scale: 1, rotation });
  const scaleX = pixelWidth / Math.max(1, baseViewport.width);
  const scaleY = pixelHeight / Math.max(1, baseViewport.height);
  const scale = Math.min(scaleX, scaleY);
  const viewport = page.getViewport({ scale, rotation });

  canvas.width = pixelWidth;
  canvas.height = pixelHeight;
  canvas.style.width = `${cssWidth}px`;
  canvas.style.height = `${cssHeight}px`;

  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return;

  ctx.save();
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, pixelWidth, pixelHeight);
  ctx.restore();

  const renderTask = page.render({
    canvas,
    canvasContext: ctx,
    viewport,
  });

  activeRenderTasks.set(canvas, renderTask);
  try {
    await renderTask.promise;
  } catch (error) {
    if (error && typeof error === 'object' && 'name' in error && error.name === 'RenderingCancelledException') {
      return;
    }
    throw error;
  } finally {
    if (activeRenderTasks.get(canvas) === renderTask) {
      activeRenderTasks.delete(canvas);
    }
  }
}

/**
 * Renders a lightweight sidebar thumbnail DataURL for a PDF page.
 */
export async function renderPdfThumbnailDataUrl(
  proxy: PdfJsTypes.PDFDocumentProxy,
  pageNumber: number,
  targetWidth = 136
): Promise<string> {
  const page = await proxy.getPage(pageNumber);
  const offscreen = document.createElement('canvas');
  try {
    const base = page.getViewport({ scale: 1 });
    const scale = targetWidth / Math.max(1, base.width);
    const viewport = page.getViewport({ scale });

    offscreen.width = Math.max(1, Math.round(viewport.width));
    offscreen.height = Math.max(1, Math.round(viewport.height));
    const ctx = offscreen.getContext('2d', { alpha: false });
    if (!ctx) return '';

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, offscreen.width, offscreen.height);

    await page.render({ canvas: offscreen, canvasContext: ctx, viewport }).promise;
    return offscreen.toDataURL('image/jpeg', 0.78);
  } finally {
    offscreen.width = 0;
    offscreen.height = 0;
    try {
      page.cleanup();
    } catch {
      // Ignore cleanup errors if document was destroyed.
    }
  }
}
