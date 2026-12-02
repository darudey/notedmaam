import { LineCapStyle, PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import type { PageAnnotationStore } from '../pad/pageHistory';
import type {
  DocumentPage,
  ElementAnnotation,
  PaperTemplate,
  ShapeAnnotation,
  Stroke,
  StudyTapeAnnotation,
  TextAnnotation,
} from '../pad/types';

function hexToPdfRgb(hex: string) {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0');
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  return rgb(
    Number.isFinite(r) ? r : 0,
    Number.isFinite(g) ? g : 0,
    Number.isFinite(b) ? b : 0
  );
}

function drawTemplateOnPdfPage(
  page: ReturnType<PDFDocument['addPage']>,
  width: number,
  height: number,
  template: PaperTemplate
): void {
  if (template === 'blank') return;

  if (template === 'ruled') {
    const lineColor = rgb(0.9, 0.91, 0.94);
    for (let y = 64; y < height - 24; y += 28) {
      const pdfY = height - y;
      page.drawLine({ start: { x: 0, y: pdfY }, end: { x: width, y: pdfY }, thickness: 0.75, color: lineColor });
    }
    page.drawLine({
      start: { x: 58, y: 0 },
      end: { x: 58, y: height },
      thickness: 0.75,
      color: rgb(0.96, 0.76, 0.78),
    });
  } else if (template === 'grid') {
    const lineColor = rgb(0.91, 0.92, 0.95);
    for (let x = 22; x < width; x += 22) {
      page.drawLine({ start: { x, y: 0 }, end: { x, y: height }, thickness: 0.6, color: lineColor });
    }
    for (let y = 22; y < height; y += 22) {
      const pdfY = height - y;
      page.drawLine({ start: { x: 0, y: pdfY }, end: { x: width, y: pdfY }, thickness: 0.6, color: lineColor });
    }
  } else if (template === 'dotted') {
    const dotColor = rgb(0.8, 0.84, 0.88);
    for (let y = 22; y < height - 10; y += 22) {
      for (let x = 22; x < width - 10; x += 22) {
        page.drawCircle({ x, y: height - y, size: 0.8, color: dotColor });
      }
    }
  } else if (template === 'cornell') {
    const headerY = 76;
    const cueX = Math.round(width * 0.28);
    const summaryY = Math.round(height - 132);
    const lineColor = rgb(0.9, 0.91, 0.94);
    const dividerColor = rgb(0.58, 0.64, 0.72);
    for (let y = headerY + 26; y < summaryY - 8; y += 26) {
      const pdfY = height - y;
      page.drawLine({ start: { x: cueX, y: pdfY }, end: { x: width - 20, y: pdfY }, thickness: 0.7, color: lineColor });
    }
    for (let y = summaryY + 26; y < height - 18; y += 26) {
      const pdfY = height - y;
      page.drawLine({ start: { x: 24, y: pdfY }, end: { x: width - 20, y: pdfY }, thickness: 0.7, color: lineColor });
    }
    page.drawLine({ start: { x: 20, y: height - headerY }, end: { x: width - 20, y: height - headerY }, thickness: 1.1, color: dividerColor });
    page.drawLine({ start: { x: cueX, y: height - headerY }, end: { x: cueX, y: height - summaryY }, thickness: 1.1, color: dividerColor });
    page.drawLine({ start: { x: 20, y: height - summaryY }, end: { x: width - 20, y: height - summaryY }, thickness: 1.1, color: dividerColor });
  }
}

function drawStrokeOnPdfPage(
  page: ReturnType<PDFDocument['addPage']>,
  stroke: Stroke,
  pageHeight: number
): void {
  const count = stroke.pointCount;
  if (count <= 0) return;

  const color = hexToPdfRgb(stroke.color);
  const coords = stroke.coords;

  if (count === 1) {
    page.drawCircle({
      x: coords[0],
      y: pageHeight - coords[1],
      size: stroke.lineWidth * 0.5,
      color,
      opacity: stroke.opacity,
    });
    return;
  }

  const parts: string[] = [];
  const x0 = coords[0];
  const y0 = coords[1];

  if (count === 2) {
    parts.push(`M ${x0.toFixed(2)} ${y0.toFixed(2)} L ${coords[2].toFixed(2)} ${coords[3].toFixed(2)}`);
  } else {
    const x1 = coords[2];
    const y1 = coords[3];
    parts.push(`M ${x0.toFixed(2)} ${y0.toFixed(2)}`);
    parts.push(`L ${((x0 + x1) * 0.5).toFixed(2)} ${((y0 + y1) * 0.5).toFixed(2)}`);
    for (let i = 1; i < count - 1; i++) {
      const o = i * 2;
      const cx = coords[o];
      const cy = coords[o + 1];
      const nx = coords[o + 2];
      const ny = coords[o + 3];
      parts.push(`Q ${cx.toFixed(2)} ${cy.toFixed(2)} ${((cx + nx) * 0.5).toFixed(2)} ${((cy + ny) * 0.5).toFixed(2)}`);
    }
    const lastO = (count - 1) * 2;
    parts.push(`L ${coords[lastO].toFixed(2)} ${coords[lastO + 1].toFixed(2)}`);
  }

  page.drawSvgPath(parts.join(' '), {
    x: 0,
    y: pageHeight,
    borderColor: color,
    borderWidth: stroke.lineWidth,
    borderOpacity: stroke.opacity,
    borderLineCap: stroke.tool === 'highlighter' ? LineCapStyle.Butt : LineCapStyle.Round,
    borderDashArray:
      stroke.tool === 'pen' && stroke.penStyle === 'dashed'
        ? [Math.max(5, stroke.lineWidth * 3), Math.max(4, stroke.lineWidth * 2.2)]
        : undefined,
  });
}

function drawShapeOnPdfPage(
  page: ReturnType<PDFDocument['addPage']>,
  shape: ShapeAnnotation,
  pageHeight: number
): void {
  const color = hexToPdfRgb(shape.color);
  const y1 = pageHeight - shape.y1;
  const y2 = pageHeight - shape.y2;

  if (shape.kind === 'line' || shape.kind === 'arrow') {
    page.drawLine({
      start: { x: shape.x1, y: y1 },
      end: { x: shape.x2, y: y2 },
      thickness: shape.lineWidth,
      color,
      lineCap: LineCapStyle.Round,
    });
    if (shape.kind === 'arrow') {
      const angle = Math.atan2(y2 - y1, shape.x2 - shape.x1);
      const headLen = Math.max(10, shape.lineWidth * 4.2);
      const spread = Math.PI / 6;
      page.drawLine({
        start: { x: shape.x2, y: y2 },
        end: {
          x: shape.x2 - headLen * Math.cos(angle - spread),
          y: y2 - headLen * Math.sin(angle - spread),
        },
        thickness: shape.lineWidth,
        color,
        lineCap: LineCapStyle.Round,
      });
      page.drawLine({
        start: { x: shape.x2, y: y2 },
        end: {
          x: shape.x2 - headLen * Math.cos(angle + spread),
          y: y2 - headLen * Math.sin(angle + spread),
        },
        thickness: shape.lineWidth,
        color,
        lineCap: LineCapStyle.Round,
      });
    }
  } else if (shape.kind === 'rectangle') {
    const x = Math.min(shape.x1, shape.x2);
    const bottomY = Math.min(y1, y2);
    const w = Math.abs(shape.x2 - shape.x1);
    const h = Math.abs(y2 - y1);
    page.drawRectangle({
      x,
      y: bottomY,
      width: w,
      height: h,
      borderColor: color,
      borderWidth: shape.lineWidth,
      color: shape.filled ? color : undefined,
      opacity: shape.filled ? 0.14 : undefined,
    });
  } else if (shape.kind === 'ellipse') {
    const cx = (shape.x1 + shape.x2) * 0.5;
    const cy = (y1 + y2) * 0.5;
    const rx = Math.max(1, Math.abs(shape.x2 - shape.x1) * 0.5);
    const ry = Math.max(1, Math.abs(y2 - y1) * 0.5);
    page.drawEllipse({
      x: cx,
      y: cy,
      xScale: rx,
      yScale: ry,
      borderColor: color,
      borderWidth: shape.lineWidth,
      color: shape.filled ? color : undefined,
      opacity: shape.filled ? 0.14 : undefined,
    });
  } else if (shape.kind === 'triangle') {
    const minX = Math.min(shape.x1, shape.x2);
    const maxX = Math.max(shape.x1, shape.x2);
    const minY = Math.min(shape.y1, shape.y2);
    const maxY = Math.max(shape.y1, shape.y2);
    const topX = (minX + maxX) * 0.5;
    const svg = `M ${topX.toFixed(2)} ${minY.toFixed(2)} L ${maxX.toFixed(2)} ${maxY.toFixed(2)} L ${minX.toFixed(2)} ${maxY.toFixed(2)} Z`;
    page.drawSvgPath(svg, {
      x: 0,
      y: pageHeight,
      borderColor: color,
      borderWidth: shape.lineWidth,
      color: shape.filled ? color : undefined,
      opacity: shape.filled ? 0.14 : undefined,
    });
  }
}

function drawTapeOnPdfPage(
  page: ReturnType<PDFDocument['addPage']>,
  tape: StudyTapeAnnotation,
  pageHeight: number
): void {
  // Only opaque (unrevealed) study tapes are burned into exported PDFs
  if (tape.revealed) return;
  const color = hexToPdfRgb(tape.color);
  page.drawRectangle({
    x: tape.x,
    y: pageHeight - tape.y - tape.height,
    width: tape.width,
    height: tape.height,
    color,
    opacity: 0.96,
  });
}

function drawTextOnPdfPage(
  page: ReturnType<PDFDocument['addPage']>,
  item: TextAnnotation,
  pageHeight: number,
  font: Awaited<ReturnType<PDFDocument['embedFont']>>
): void {
  const trimmed = item.text.trim();
  if (!trimmed) return;

  const color = hexToPdfRgb(item.color);
  const lines = trimmed.split(/\r?\n/);
  const lineHeight = item.fontSize * 1.25;

  if (item.variant === 'sticky') {
    const padX = 8;
    const padY = 8;
    const maxLineChars = Math.max(...lines.map((l) => l.length), 10);
    const boxW = Math.max(120, Math.min(260, maxLineChars * item.fontSize * 0.56 + padX * 2));
    const boxH = lines.length * lineHeight + padY * 2;
    const bg = hexToPdfRgb(item.bgColor ?? '#FEF3C7');
    page.drawRectangle({
      x: item.x,
      y: pageHeight - item.y - boxH,
      width: boxW,
      height: boxH,
      color: bg,
      borderColor: rgb(0.85, 0.78, 0.52),
      borderWidth: 0.8,
    });
    for (let i = 0; i < lines.length; i++) {
      const safeLine = lines[i].replace(/[^\x20-\x7E]/g, '?');
      page.drawText(safeLine, {
        x: item.x + padX,
        y: pageHeight - item.y - padY - item.fontSize - i * lineHeight,
        size: item.fontSize,
        font,
        color,
      });
    }
    return;
  }

  for (let i = 0; i < lines.length; i++) {
    const safeLine = lines[i].replace(/[^\x20-\x7E]/g, '?');
    page.drawText(safeLine, {
      x: item.x,
      y: pageHeight - item.y - item.fontSize - i * lineHeight,
      size: item.fontSize,
      font,
      color,
    });
  }
}

function dataUrlToUint8Array(dataUrl: string): { mime: string; bytes: Uint8Array } | null {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (!match) return null;
  const mime = match[1].toLowerCase();
  const base64 = match[2];
  const binary =
    typeof atob === 'function'
      ? atob(base64)
      : Buffer.from(base64, 'base64').toString('binary');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { mime, bytes };
}

async function drawElementOnPdfPage(
  outDoc: PDFDocument,
  page: ReturnType<PDFDocument['addPage']>,
  el: ElementAnnotation,
  pageHeight: number,
  font: Awaited<ReturnType<PDFDocument['embedFont']>>
): Promise<void> {
  const { x, y, width: w, height: h, kind } = el;
  const color = hexToPdfRgb(el.color);

  if (kind === 'image' && el.imageDataUrl) {
    const parsed = dataUrlToUint8Array(el.imageDataUrl);
    if (!parsed) return;
    try {
      const img =
        parsed.mime.includes('png')
          ? await outDoc.embedPng(parsed.bytes)
          : await outDoc.embedJpg(parsed.bytes);
      page.drawImage(img, {
        x,
        y: pageHeight - y - h,
        width: w,
        height: h,
      });
    } catch {
      // Skip unsupported image payload without breaking export
    }
    return;
  }

  if (kind === 'stamp-check') {
    const cx = x + w * 0.5;
    const cy = pageHeight - (y + h * 0.5);
    const r = Math.min(w, h) * 0.44;
    page.drawCircle({ x: cx, y: cy, size: r, borderColor: color, borderWidth: 2, color, opacity: 0.12 });
    page.drawLine({
      start: { x: cx - r * 0.42, y: cy - r * 0.02 },
      end: { x: cx - r * 0.1, y: cy - r * 0.34 },
      thickness: 2.2,
      color,
    });
    page.drawLine({
      start: { x: cx - r * 0.1, y: cy - r * 0.34 },
      end: { x: cx + r * 0.46, y: cy + r * 0.3 },
      thickness: 2.2,
      color,
    });
  } else if (kind === 'stamp-star') {
    const cx = x + w * 0.5;
    const cy = y + h * 0.52;
    const outerR = Math.min(w, h) * 0.44;
    const innerR = outerR * 0.44;
    const pts: string[] = [];
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? outerR : innerR;
      const angle = -Math.PI / 2 + (i * Math.PI) / 5;
      pts.push(`${i === 0 ? 'M' : 'L'} ${(cx + Math.cos(angle) * r).toFixed(2)} ${(cy + Math.sin(angle) * r).toFixed(2)}`);
    }
    pts.push('Z');
    page.drawSvgPath(pts.join(' '), {
      x: 0,
      y: pageHeight,
      borderColor: color,
      borderWidth: 1.8,
      color,
      opacity: 0.2,
    });
  } else if (kind === 'stamp-alert') {
    const cx = x + w * 0.5;
    const svg = `M ${cx.toFixed(2)} ${(y + h * 0.1).toFixed(2)} L ${(x + w * 0.9).toFixed(2)} ${(y + h * 0.88).toFixed(2)} L ${(x + w * 0.1).toFixed(2)} ${(y + h * 0.88).toFixed(2)} Z`;
    page.drawSvgPath(svg, { x: 0, y: pageHeight, borderColor: color, borderWidth: 2, color, opacity: 0.14 });
    page.drawLine({
      start: { x: cx, y: pageHeight - (y + h * 0.36) },
      end: { x: cx, y: pageHeight - (y + h * 0.63) },
      thickness: 2,
      color,
    });
    page.drawCircle({ x: cx, y: pageHeight - (y + h * 0.76), size: 2, color });
  } else if (kind === 'stamp-question') {
    const cx = x + w * 0.5;
    const cy = pageHeight - (y + h * 0.5);
    const r = Math.min(w, h) * 0.44;
    page.drawCircle({ x: cx, y: cy, size: r, borderColor: color, borderWidth: 2, color, opacity: 0.12 });
    const fontSize = Math.max(12, Math.round(r * 1.1));
    page.drawText('?', { x: cx - fontSize * 0.28, y: cy - fontSize * 0.36, size: fontSize, font, color });
  } else if (kind === 'diagram-axes') {
    const cx = x + w * 0.5;
    const cy = pageHeight - (y + h * 0.5);
    const pad = 10;
    page.drawLine({ start: { x: x + pad, y: cy }, end: { x: x + w - pad, y: cy }, thickness: 1.5, color });
    page.drawLine({ start: { x: cx, y: pageHeight - (y + h - pad) }, end: { x: cx, y: pageHeight - (y + pad) }, thickness: 1.5, color });
    page.drawText('x', { x: x + w - pad - 6, y: cy + 6, size: 10, font, color });
    page.drawText('y', { x: cx + 6, y: pageHeight - (y + pad + 10), size: 10, font, color });
  } else if (kind === 'diagram-triangle') {
    const x1 = x + w * 0.14;
    const y1 = y + h * 0.84;
    const x2 = x + w * 0.86;
    const y3 = y + h * 0.16;
    const svg = `M ${x1.toFixed(2)} ${y3.toFixed(2)} L ${x1.toFixed(2)} ${y1.toFixed(2)} L ${x2.toFixed(2)} ${y1.toFixed(2)} Z`;
    page.drawSvgPath(svg, { x: 0, y: pageHeight, borderColor: color, borderWidth: 1.8 });
  } else if (kind === 'diagram-numberline') {
    const cy = pageHeight - (y + h * 0.5);
    const x1 = x + 12;
    const x2 = x + w - 12;
    page.drawLine({ start: { x: x1, y: cy }, end: { x: x2, y: cy }, thickness: 1.5, color });
    for (let i = 0; i <= 6; i++) {
      const tx = x1 + 14 + ((x2 - x1 - 28) * i) / 6;
      page.drawLine({ start: { x: tx, y: cy - 4 }, end: { x: tx, y: cy + 4 }, thickness: 1.2, color });
      page.drawText(String(i - 3), { x: tx - 4, y: cy - 16, size: 9, font, color });
    }
  }
}

/**
 * Exports the active PDF + any inserted scratchpad pages with all GoodNotes annotations
 * (highlighters, handwritten vector strokes, dashed strokes, filled shapes, triangles,
 * study tape covers, sticky notes, and text boxes) burned in.
 */
export async function exportAnnotatedPdfBytes(
  sourcePdfBytes: Uint8Array | null,
  pages: readonly DocumentPage[],
  store: PageAnnotationStore
): Promise<Uint8Array> {
  const outDoc = await PDFDocument.create();
  const sourceDoc = sourcePdfBytes ? await PDFDocument.load(sourcePdfBytes) : null;
  const textFont = await outDoc.embedFont(StandardFonts.Helvetica);

  for (let i = 0; i < pages.length; i++) {
    const docPage = pages[i];
    let outPage: ReturnType<PDFDocument['addPage']>;

    if (docPage.pdfPageIndex !== null && sourceDoc) {
      const [copied] = await outDoc.copyPages(sourceDoc, [docPage.pdfPageIndex - 1]);
      outPage = outDoc.addPage(copied);
      if (docPage.rotation) {
        outPage.setRotation(degrees(docPage.rotation));
      }
    } else {
      outPage = outDoc.addPage([docPage.width, docPage.height]);
      drawTemplateOnPdfPage(outPage, docPage.width, docPage.height, docPage.template);
    }

    const { height } = outPage.getSize();
    const annotations = store.getPageState(docPage.id);

    // Pass 1: Highlighters beneath pen ink
    for (const s of annotations.strokes) {
      if (s.tool === 'highlighter') {
        drawStrokeOnPdfPage(outPage, s, height);
      }
    }
    // Pass 2: Pen strokes (ballpen, fountain, dashed)
    for (const s of annotations.strokes) {
      if (s.tool === 'pen') {
        drawStrokeOnPdfPage(outPage, s, height);
      }
    }
    // Pass 3: Geometric shapes (including filled & triangles)
    for (const sh of annotations.shapes) {
      drawShapeOnPdfPage(outPage, sh, height);
    }
    // Pass 4: Active opaque Study Tapes
    for (const tp of annotations.tapes) {
      drawTapeOnPdfPage(outPage, tp, height);
    }
    // Pass 5: GoodNotes Elements (study stamps, math diagrams, & inserted images)
    for (const el of annotations.elements) {
      await drawElementOnPdfPage(outDoc, outPage, el, height, textFont);
    }
    // Pass 6: Text & Sticky Notes
    for (const t of annotations.texts) {
      drawTextOnPdfPage(outPage, t, height, textFont);
    }
  }

  return outDoc.save();
}
