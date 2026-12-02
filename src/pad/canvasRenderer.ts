import { isDotCoords } from './geometry';
import {
  DEFAULT_PEN_CONFIG,
  type BoundingBox,
  type ElementAnnotation,
  type PageRect,
  type PaperTemplate,
  type PenConfig,
  type ShapeAnnotation,
  type Stroke,
  type StudyTapeAnnotation,
} from './types';

const CANVAS_BACKGROUND = '#FFFFFF';

/**
 * Applies page-to-backing-pixel transform and round stroke defaults onto a 2D context.
 */
export function configureCanvasContext(
  ctx: CanvasRenderingContext2D,
  scaleX: number,
  scaleY: number = scaleX,
  penConfig: PenConfig = DEFAULT_PEN_CONFIG
): void {
  ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = penConfig.color;
  ctx.fillStyle = penConfig.color;
  ctx.lineWidth = penConfig.lineWidth;
  ctx.globalAlpha = 1;
  ctx.setLineDash([]);
}

/**
 * Configures context specifically for a stroke's tool, color, width, opacity, and pen style.
 */
export function applyStrokeStyle(
  ctx: CanvasRenderingContext2D,
  stroke: Pick<Stroke, 'tool' | 'color' | 'lineWidth' | 'opacity' | 'penStyle'>
): void {
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineWidth = stroke.lineWidth;
  ctx.lineCap = stroke.tool === 'highlighter' ? 'butt' : 'round';
  ctx.lineJoin = 'round';
  ctx.globalAlpha = stroke.opacity;
  if (stroke.tool === 'pen' && stroke.penStyle === 'dashed') {
    ctx.setLineDash([Math.max(5, stroke.lineWidth * 3), Math.max(4, stroke.lineWidth * 2.2)]);
  } else {
    ctx.setLineDash([]);
  }
}

/**
 * Clears a transparent annotation layer cleanly without leaving white fill behind.
 */
export function clearTransparentLayer(
  ctx: CanvasRenderingContext2D,
  pageWidth: number,
  pageHeight: number
): void {
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, pageWidth, pageHeight);
  ctx.restore();
}

/**
 * Fills the logical page area with crisp solid white paper.
 */
export function clearCanvasSurface(
  ctx: CanvasRenderingContext2D,
  cssWidth: number,
  cssHeight: number
): void {
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.fillStyle = CANVAS_BACKGROUND;
  ctx.fillRect(0, 0, cssWidth, cssHeight);
  ctx.restore();
}

/**
 * Renders GoodNotes-style notebook paper templates (blank, ruled, grid, dotted)
 * onto the background layer when using inserted scratchpad pages.
 */
export function drawPaperTemplate(
  ctx: CanvasRenderingContext2D,
  pageWidth: number,
  pageHeight: number,
  template: PaperTemplate
): void {
  clearCanvasSurface(ctx, pageWidth, pageHeight);
  if (template === 'blank') {
    return;
  }

  ctx.save();
  ctx.globalAlpha = 1;
  ctx.setLineDash([]);

  if (template === 'ruled') {
    const lineSpacing = 28;
    const topMargin = 64;
    const leftMargin = 58;

    ctx.strokeStyle = '#E5E9F0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let y = topMargin; y < pageHeight - 24; y += lineSpacing) {
      ctx.moveTo(0, y);
      ctx.lineTo(pageWidth, y);
    }
    ctx.stroke();

    ctx.strokeStyle = '#F5C2C7';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(leftMargin, 0);
    ctx.lineTo(leftMargin, pageHeight);
    ctx.stroke();
  } else if (template === 'grid') {
    const step = 22;
    ctx.strokeStyle = '#E8ECF2';
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    for (let x = step; x < pageWidth; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, pageHeight);
    }
    for (let y = step; y < pageHeight; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(pageWidth, y);
    }
    ctx.stroke();
  } else if (template === 'dotted') {
    const step = 22;
    ctx.fillStyle = '#CBD5E1';
    for (let y = step; y < pageHeight - 10; y += step) {
      for (let x = step; x < pageWidth - 10; x += step) {
        ctx.fillRect(x - 0.8, y - 0.8, 1.6, 1.6);
      }
    }
  } else if (template === 'cornell') {
    const headerY = 76;
    const cueX = Math.round(pageWidth * 0.28);
    const summaryY = Math.round(pageHeight - 132);
    const lineSpacing = 26;

    // Horizontal note lines in main notes column
    ctx.strokeStyle = '#E5E9F0';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    for (let y = headerY + lineSpacing; y < summaryY - 8; y += lineSpacing) {
      ctx.moveTo(cueX, y);
      ctx.lineTo(pageWidth - 20, y);
    }
    // Horizontal lines in summary section
    for (let y = summaryY + lineSpacing; y < pageHeight - 18; y += lineSpacing) {
      ctx.moveTo(24, y);
      ctx.lineTo(pageWidth - 20, y);
    }
    ctx.stroke();

    // Structural Cornell dividers
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    // Top title rule
    ctx.moveTo(20, headerY);
    ctx.lineTo(pageWidth - 20, headerY);
    // Cue column vertical rule
    ctx.moveTo(cueX, headerY);
    ctx.lineTo(cueX, summaryY);
    // Bottom summary divider
    ctx.moveTo(20, summaryY);
    ctx.lineTo(pageWidth - 20, summaryY);
    ctx.stroke();

    // Subtle Cornell labels
    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 9px system-ui, -apple-system, sans-serif';
    ctx.fillText('TOPIC / DATE', 24, 28);
    ctx.fillText('CUES & QUESTIONS', 24, headerY + 14);
    ctx.fillText('NOTES', cueX + 12, headerY + 14);
    ctx.fillText('SUMMARY', 24, summaryY + 14);
  }

  ctx.restore();
}

/**
 * Renders a circular ink dot at raw (x, y) coordinates.
 */
export function drawDotXY(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  lineWidth: number,
  color: string,
  opacity = 1
): void {
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.fillStyle = color;
  ctx.arc(x, y, lineWidth * 0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/**
 * Configures the 2D context transform and stroke style ONCE on pointerdown
 * so subsequent pointermove calls to drawIncrementalStroke(..., true) run with
 * zero ctx.save/restore and zero setLineDash array allocations.
 */
export function prepareIncrementalStrokeContext(
  ctx: CanvasRenderingContext2D,
  stroke: Pick<Stroke, 'tool' | 'color' | 'lineWidth' | 'opacity' | 'penStyle'>,
  scaleX: number,
  scaleY: number = scaleX
): void {
  ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
  applyStrokeStyle(ctx, stroke);
}

/**
 * Incrementally renders ONLY newly arrived quadratic midpoint segments of an active pen stroke.
 * Supports Ballpen (uniform), Fountain (velocity-modulated nib), and Dashed styles in O(k).
 * When `stylePrepared` is true (Ballpen/Dashed), skips redundant save/restore/style mutations.
 */
export function drawIncrementalStroke(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  renderedIndex: number,
  stylePrepared = false
): number {
  const count = stroke.pointCount;
  if (count < 2) {
    return renderedIndex;
  }

  const coords = stroke.coords;
  const targetIndex = count - 2;
  if (renderedIndex >= targetIndex && count > 2) {
    return renderedIndex;
  }

  // Fountain pen uses subtle per-segment width modulation based on local movement speed
  if (stroke.tool === 'pen' && stroke.penStyle === 'fountain') {
    ctx.save();
    applyStrokeStyle(ctx, stroke);
    const startIdx = Math.max(0, renderedIndex + 1);
    for (let k = startIdx; k <= targetIndex; k++) {
      const o = k * 2;
      const x0 = coords[o];
      const y0 = coords[o + 1];
      const x1 = coords[o + 2];
      const y1 = coords[o + 3];
      const segLen = Math.hypot(x1 - x0, y1 - y0);
      // Fast strokes taper crisply (~0.72x); slower expressive turns swell (~1.30x)
      const speedFactor = Math.max(0.72, Math.min(1.3, 1.3 - (segLen / 22) * 0.58));
      ctx.lineWidth = stroke.lineWidth * speedFactor;
      ctx.beginPath();
      if (k === 0) {
        ctx.moveTo(x0, y0);
        ctx.lineTo((x0 + x1) * 0.5, (y0 + y1) * 0.5);
      } else {
        const prevX = coords[(k - 1) * 2];
        const prevY = coords[(k - 1) * 2 + 1];
        ctx.moveTo((prevX + x0) * 0.5, (prevY + y0) * 0.5);
        ctx.quadraticCurveTo(x0, y0, (x0 + x1) * 0.5, (y0 + y1) * 0.5);
      }
      ctx.stroke();
    }
    ctx.restore();
    return targetIndex;
  }

  if (!stylePrepared) {
    ctx.save();
    applyStrokeStyle(ctx, stroke);
  }
  ctx.beginPath();

  if (count === 2 && renderedIndex < 0) {
    const x0 = coords[0];
    const y0 = coords[1];
    const x1 = coords[2];
    const y1 = coords[3];
    ctx.moveTo(x0, y0);
    ctx.lineTo((x0 + x1) * 0.5, (y0 + y1) * 0.5);
    ctx.stroke();
    if (!stylePrepared) {
      ctx.restore();
    }
    return 0;
  }

  let i = renderedIndex;
  if (i < 0) {
    const x0 = coords[0];
    const y0 = coords[1];
    const x1 = coords[2];
    const y1 = coords[3];
    ctx.moveTo(x0, y0);
    ctx.lineTo((x0 + x1) * 0.5, (y0 + y1) * 0.5);
    i = 0;
  } else {
    const prevOffset = i * 2;
    const prevX = coords[prevOffset];
    const prevY = coords[prevOffset + 1];
    const nextX = coords[prevOffset + 2];
    const nextY = coords[prevOffset + 3];
    ctx.moveTo((prevX + nextX) * 0.5, (prevY + nextY) * 0.5);
  }

  for (let k = i + 1; k <= targetIndex; k++) {
    const ctrlOffset = k * 2;
    const ctrlX = coords[ctrlOffset];
    const ctrlY = coords[ctrlOffset + 1];
    const nextX = coords[ctrlOffset + 2];
    const nextY = coords[ctrlOffset + 3];
    ctx.quadraticCurveTo(ctrlX, ctrlY, (ctrlX + nextX) * 0.5, (ctrlY + nextY) * 0.5);
  }

  ctx.stroke();
  if (!stylePrepared) {
    ctx.restore();
  }
  return targetIndex;
}

/**
 * Finishes an active pen stroke by stamping the final tail segment.
 */
export function finalizeIncrementalStroke(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  renderedIndex: number,
  dotThresholdPx: number = DEFAULT_PEN_CONFIG.dotThresholdPx,
  initialDotDrawn = true
): void {
  const count = stroke.pointCount;
  if (count === 0) {
    return;
  }

  const coords = stroke.coords;

  if (isDotCoords(coords, count, dotThresholdPx)) {
    if (!initialDotDrawn) {
      drawDotXY(ctx, coords[0], coords[1], stroke.lineWidth, stroke.color, stroke.opacity);
    }
    return;
  }

  const latestIndex = drawIncrementalStroke(ctx, stroke, renderedIndex);
  const lastOffset = (count - 1) * 2;
  const lastX = coords[lastOffset];
  const lastY = coords[lastOffset + 1];

  ctx.save();
  applyStrokeStyle(ctx, stroke);
  ctx.beginPath();
  if (latestIndex >= 0 && latestIndex + 1 < count) {
    const aOffset = latestIndex * 2;
    const aX = coords[aOffset];
    const aY = coords[aOffset + 1];
    const bX = coords[aOffset + 2];
    const bY = coords[aOffset + 3];
    ctx.moveTo((aX + bX) * 0.5, (aY + bY) * 0.5);
    ctx.lineTo(lastX, lastY);
  } else {
    ctx.moveTo(coords[0], coords[1]);
    ctx.lineTo(lastX, lastY);
  }
  ctx.stroke();
  ctx.restore();
}

/**
 * Renders a complete finalized stroke in a single path call (or fountain nib segments)
 * so translucent highlighters have completely uniform alpha with zero dark joint overlaps.
 */
export function drawCompleteStroke(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  dotThresholdPx: number = DEFAULT_PEN_CONFIG.dotThresholdPx
): void {
  const count = stroke.pointCount;
  if (count === 0) {
    return;
  }

  const coords = stroke.coords;

  if (isDotCoords(coords, count, dotThresholdPx)) {
    drawDotXY(ctx, coords[0], coords[1], stroke.lineWidth, stroke.color, stroke.opacity);
    return;
  }

  if (stroke.tool === 'pen' && stroke.penStyle === 'fountain') {
    const lastIdx = drawIncrementalStroke(ctx, stroke, -1);
    finalizeIncrementalStroke(ctx, stroke, lastIdx, dotThresholdPx, true);
    return;
  }

  ctx.save();
  applyStrokeStyle(ctx, stroke);
  ctx.beginPath();

  if (count === 2) {
    ctx.moveTo(coords[0], coords[1]);
    ctx.lineTo(coords[2], coords[3]);
    ctx.stroke();
    ctx.restore();
    return;
  }

  const x0 = coords[0];
  const y0 = coords[1];
  const x1 = coords[2];
  const y1 = coords[3];
  ctx.moveTo(x0, y0);
  ctx.lineTo((x0 + x1) * 0.5, (y0 + y1) * 0.5);

  for (let i = 1; i < count - 1; i++) {
    const ctrlOffset = i * 2;
    const ctrlX = coords[ctrlOffset];
    const ctrlY = coords[ctrlOffset + 1];
    const nextX = coords[ctrlOffset + 2];
    const nextY = coords[ctrlOffset + 3];
    ctx.quadraticCurveTo(ctrlX, ctrlY, (ctrlX + nextX) * 0.5, (ctrlY + nextY) * 0.5);
  }

  const lastOffset = (count - 1) * 2;
  ctx.lineTo(coords[lastOffset], coords[lastOffset + 1]);
  ctx.stroke();
  ctx.restore();
}

/**
 * Renders geometric GoodNotes shapes: line, arrow, rectangle, ellipse, triangle,
 * with optional subtle translucent tint fill.
 */
export function drawShapeAnnotation(
  ctx: CanvasRenderingContext2D,
  shape: Pick<ShapeAnnotation, 'kind' | 'x1' | 'y1' | 'x2' | 'y2' | 'color' | 'lineWidth' | 'filled'>
): void {
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = shape.color;
  ctx.fillStyle = shape.color;
  ctx.lineWidth = shape.lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);

  if (shape.kind === 'line' || shape.kind === 'arrow') {
    ctx.beginPath();
    ctx.moveTo(shape.x1, shape.y1);
    ctx.lineTo(shape.x2, shape.y2);
    ctx.stroke();

    if (shape.kind === 'arrow') {
      const angle = Math.atan2(shape.y2 - shape.y1, shape.x2 - shape.x1);
      const headLen = Math.max(10, shape.lineWidth * 4.2);
      const spread = Math.PI / 6;
      ctx.beginPath();
      ctx.moveTo(shape.x2, shape.y2);
      ctx.lineTo(
        shape.x2 - headLen * Math.cos(angle - spread),
        shape.y2 - headLen * Math.sin(angle - spread)
      );
      ctx.moveTo(shape.x2, shape.y2);
      ctx.lineTo(
        shape.x2 - headLen * Math.cos(angle + spread),
        shape.y2 - headLen * Math.sin(angle + spread)
      );
      ctx.stroke();
    }
  } else if (shape.kind === 'rectangle') {
    const x = Math.min(shape.x1, shape.x2);
    const y = Math.min(shape.y1, shape.y2);
    const w = Math.abs(shape.x2 - shape.x1);
    const h = Math.abs(shape.y2 - shape.y1);
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    if (shape.filled) {
      ctx.save();
      ctx.globalAlpha = 0.14;
      ctx.fill();
      ctx.restore();
    }
    ctx.stroke();
  } else if (shape.kind === 'ellipse') {
    const cx = (shape.x1 + shape.x2) * 0.5;
    const cy = (shape.y1 + shape.y2) * 0.5;
    const rx = Math.max(1, Math.abs(shape.x2 - shape.x1) * 0.5);
    const ry = Math.max(1, Math.abs(shape.y2 - shape.y1) * 0.5);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    if (shape.filled) {
      ctx.save();
      ctx.globalAlpha = 0.14;
      ctx.fill();
      ctx.restore();
    }
    ctx.stroke();
  } else if (shape.kind === 'triangle') {
    const minX = Math.min(shape.x1, shape.x2);
    const maxX = Math.max(shape.x1, shape.x2);
    const minY = Math.min(shape.y1, shape.y2);
    const maxY = Math.max(shape.y1, shape.y2);
    const topX = (minX + maxX) * 0.5;
    ctx.beginPath();
    ctx.moveTo(topX, minY);
    ctx.lineTo(maxX, maxY);
    ctx.lineTo(minX, maxY);
    ctx.closePath();
    if (shape.filled) {
      ctx.save();
      ctx.globalAlpha = 0.14;
      ctx.fill();
      ctx.restore();
    }
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Renders a GoodNotes Study Tape cover strip (for active-recall exam practice).
 * When covered: opaque colored strip with crisp diagonal tape hatch stripes.
 * When revealed (tapped to peek): subtle dashed outline so you know where to tap to re-cover.
 */
export function drawStudyTape(
  ctx: CanvasRenderingContext2D,
  tape: Pick<StudyTapeAnnotation, 'x' | 'y' | 'width' | 'height' | 'color' | 'revealed'>
): void {
  ctx.save();
  const r = Math.min(4, tape.height * 0.25);

  if (tape.revealed) {
    ctx.globalAlpha = 0.55;
    ctx.strokeStyle = tape.color;
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.roundRect(tape.x, tape.y, tape.width, tape.height, r);
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Solid cover fill
  ctx.globalAlpha = 0.96;
  ctx.fillStyle = tape.color;
  ctx.beginPath();
  ctx.roundRect(tape.x, tape.y, tape.width, tape.height, r);
  ctx.fill();

  // Subtle diagonal white stripes clipped cleanly inside the tape strip
  ctx.save();
  ctx.clip();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
  ctx.lineWidth = 3;
  ctx.setLineDash([]);
  const step = 11;
  ctx.beginPath();
  for (let offset = -tape.height; offset < tape.width + tape.height; offset += step) {
    ctx.moveTo(tape.x + offset, tape.y + tape.height);
    ctx.lineTo(tape.x + offset + tape.height, tape.y);
  }
  ctx.stroke();
  ctx.restore();

  // Crisp subtle border
  ctx.globalAlpha = 0.35;
  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = 0.8;
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.roundRect(tape.x, tape.y, tape.width, tape.height, r);
  ctx.stroke();

  ctx.restore();
}

/**
 * Replays all committed highlighters, pen strokes, and shapes onto the transparent ink layer.
 * Note: Study Tapes are painted on the non-multiplied overlay/tape pass so opaque cover tape
 * genuinely hides black PDF text underneath!
 */
export function redrawPageAnnotations(
  ctx: CanvasRenderingContext2D,
  strokes: readonly Stroke[],
  shapes: readonly ShapeAnnotation[],
  activeStroke: Stroke | null,
  pageWidth: number,
  pageHeight: number,
  scaleX: number,
  scaleY: number,
  dotThresholdPx = DEFAULT_PEN_CONFIG.dotThresholdPx
): void {
  configureCanvasContext(ctx, scaleX, scaleY);
  clearTransparentLayer(ctx, pageWidth, pageHeight);

  // Pass 1: Highlighters (uniform translucent layer underneath pen ink)
  for (let i = 0; i < strokes.length; i++) {
    if (strokes[i].tool === 'highlighter') {
      drawCompleteStroke(ctx, strokes[i], dotThresholdPx);
    }
  }

  // Pass 2: Pen strokes
  for (let i = 0; i < strokes.length; i++) {
    if (strokes[i].tool === 'pen') {
      drawCompleteStroke(ctx, strokes[i], dotThresholdPx);
    }
  }

  // Pass 3: Geometric shapes
  for (let i = 0; i < shapes.length; i++) {
    drawShapeAnnotation(ctx, shapes[i]);
  }

  // Pass 4: Active in-progress pen stroke (if resizing mid-stroke)
  if (activeStroke && activeStroke.tool === 'pen' && activeStroke.pointCount > 0) {
    if (activeStroke.pointCount === 1) {
      drawDotXY(
        ctx,
        activeStroke.coords[0],
        activeStroke.coords[1],
        activeStroke.lineWidth,
        activeStroke.color,
        activeStroke.opacity
      );
    } else {
      drawDotXY(
        ctx,
        activeStroke.coords[0],
        activeStroke.coords[1],
        activeStroke.lineWidth,
        activeStroke.color,
        activeStroke.opacity
      );
      drawIncrementalStroke(ctx, activeStroke, -1);
    }
  }
}

/**
 * Draws transient lasso selection polygon / selected bounding box onto the overlay canvas.
 */
export function drawLassoOverlay(
  ctx: CanvasRenderingContext2D,
  lassoCoords: Float32Array | null,
  lassoCount: number,
  selectionBounds: BoundingBox | null
): void {
  ctx.save();
  ctx.lineWidth = 1.5;
  ctx.setLineDash([5, 4]);
  ctx.strokeStyle = '#2563EB';
  ctx.fillStyle = 'rgba(37, 99, 235, 0.07)';

  if (lassoCoords && lassoCount >= 2) {
    ctx.beginPath();
    ctx.moveTo(lassoCoords[0], lassoCoords[1]);
    for (let i = 1; i < lassoCount; i++) {
      ctx.lineTo(lassoCoords[i * 2], lassoCoords[i * 2 + 1]);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  if (selectionBounds) {
    const pad = 6;
    const x = selectionBounds.minX - pad;
    const y = selectionBounds.minY - pad;
    const w = selectionBounds.maxX - selectionBounds.minX + pad * 2;
    const h = selectionBounds.maxY - selectionBounds.minY + pad * 2;
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.fill();
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Draws the subtle GoodNotes blue target box showing the active Zoom Window region on the page.
 */
export function drawZoomTargetBox(ctx: CanvasRenderingContext2D, rect: PageRect): void {
  ctx.save();
  ctx.strokeStyle = '#2563EB';
  ctx.fillStyle = 'rgba(37, 99, 235, 0.06)';
  ctx.lineWidth = 1.6;
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.roundRect(rect.x, rect.y, rect.width, rect.height, 4);
  ctx.fill();
  ctx.stroke();

  // Small blue corner grab dots
  ctx.fillStyle = '#2563EB';
  const corners = [
    [rect.x, rect.y],
    [rect.x + rect.width, rect.y],
    [rect.x, rect.y + rect.height],
    [rect.x + rect.width, rect.y + rect.height],
  ];
  for (let i = 0; i < corners.length; i++) {
    ctx.beginPath();
    ctx.arc(corners[i][0], corners[i][1], 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/**
 * Renders vector GoodNotes Elements (study stamps & math/physics diagrams) onto a 2D canvas
 * for crisp PNG exports.
 */
export function drawElementVector(
  ctx: CanvasRenderingContext2D,
  el: Pick<ElementAnnotation, 'kind' | 'x' | 'y' | 'width' | 'height' | 'color'>
): void {
  const { x, y, width: w, height: h, color, kind } = el;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);

  if (kind === 'stamp-check') {
    const cx = x + w * 0.5;
    const cy = y + h * 0.5;
    const r = Math.min(w, h) * 0.44;
    ctx.fillStyle = 'rgba(21, 128, 61, 0.12)';
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2, r * 0.11);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.42, cy + r * 0.02);
    ctx.lineTo(cx - r * 0.1, cy + r * 0.34);
    ctx.lineTo(cx + r * 0.46, cy - r * 0.3);
    ctx.stroke();
  } else if (kind === 'stamp-star') {
    const cx = x + w * 0.5;
    const cy = y + h * 0.52;
    const outerR = Math.min(w, h) * 0.44;
    const innerR = outerR * 0.44;
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? outerR : innerR;
      const angle = -Math.PI / 2 + (i * Math.PI) / 5;
      const px = cx + Math.cos(angle) * r;
      const py = cy + Math.sin(angle) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.globalAlpha = 0.2;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.lineWidth = Math.max(1.8, outerR * 0.09);
    ctx.stroke();
  } else if (kind === 'stamp-alert') {
    const cx = x + w * 0.5;
    const topY = y + h * 0.1;
    const botY = y + h * 0.88;
    const leftX = x + w * 0.1;
    const rightX = x + w * 0.9;
    ctx.beginPath();
    ctx.moveTo(cx, topY);
    ctx.lineTo(rightX, botY);
    ctx.lineTo(leftX, botY);
    ctx.closePath();
    ctx.globalAlpha = 0.14;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.lineWidth = Math.max(2, Math.min(w, h) * 0.055);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx, y + h * 0.36);
    ctx.lineTo(cx, y + h * 0.63);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, y + h * 0.76, Math.max(1.8, Math.min(w, h) * 0.038), 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'stamp-question') {
    const cx = x + w * 0.5;
    const cy = y + h * 0.5;
    const r = Math.min(w, h) * 0.44;
    ctx.globalAlpha = 0.12;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.lineWidth = Math.max(2, r * 0.1);
    ctx.stroke();
    ctx.font = `700 ${Math.round(r * 1.15)}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', cx, cy + r * 0.05);
  } else if (kind === 'diagram-axes') {
    const cx = x + w * 0.5;
    const cy = y + h * 0.5;
    const pad = 10;
    ctx.lineWidth = 1.6;
    // X axis
    ctx.beginPath();
    ctx.moveTo(x + pad, cy);
    ctx.lineTo(x + w - pad, cy);
    // Arrow right
    ctx.moveTo(x + w - pad - 6, cy - 4);
    ctx.lineTo(x + w - pad, cy);
    ctx.lineTo(x + w - pad - 6, cy + 4);
    // Y axis
    ctx.moveTo(cx, y + h - pad);
    ctx.lineTo(cx, y + pad);
    // Arrow top
    ctx.moveTo(cx - 4, y + pad + 6);
    ctx.lineTo(cx, y + pad);
    ctx.lineTo(cx + 4, y + pad + 6);
    ctx.stroke();

    // Ticks
    const tickStep = Math.max(16, Math.min(w, h) / 7);
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let dx = tickStep; dx < w * 0.42; dx += tickStep) {
      ctx.moveTo(cx + dx, cy - 3);
      ctx.lineTo(cx + dx, cy + 3);
      ctx.moveTo(cx - dx, cy - 3);
      ctx.lineTo(cx - dx, cy + 3);
    }
    for (let dy = tickStep; dy < h * 0.42; dy += tickStep) {
      ctx.moveTo(cx - 3, cy + dy);
      ctx.lineTo(cx + 3, cy + dy);
      ctx.moveTo(cx - 3, cy - dy);
      ctx.lineTo(cx + 3, cy - dy);
    }
    ctx.stroke();

    ctx.font = '600 11px system-ui, sans-serif';
    ctx.fillText('x', x + w - pad - 4, cy - 8);
    ctx.fillText('y', cx + 8, y + pad + 8);
  } else if (kind === 'diagram-triangle') {
    const x1 = x + w * 0.14;
    const y1 = y + h * 0.84;
    const x2 = x + w * 0.86;
    const y2 = y1;
    const x3 = x1;
    const y3 = y + h * 0.16;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(x3, y3);
    ctx.lineTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.closePath();
    ctx.stroke();
    // Right-angle square marker
    const sq = Math.min(w, h) * 0.12;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x1 + sq, y1);
    ctx.lineTo(x1 + sq, y1 - sq);
    ctx.lineTo(x1, y1 - sq);
    ctx.stroke();
  } else if (kind === 'diagram-numberline') {
    const cy = y + h * 0.5;
    const x1 = x + 12;
    const x2 = x + w - 12;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x1, cy);
    ctx.lineTo(x2, cy);
    ctx.moveTo(x1 + 6, cy - 4);
    ctx.lineTo(x1, cy);
    ctx.lineTo(x1 + 6, cy + 4);
    ctx.moveTo(x2 - 6, cy - 4);
    ctx.lineTo(x2, cy);
    ctx.lineTo(x2 - 6, cy + 4);
    ctx.stroke();
    const steps = 6;
    ctx.font = '500 10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    for (let i = 0; i <= steps; i++) {
      const tx = x1 + 14 + ((x2 - x1 - 28) * i) / steps;
      ctx.beginPath();
      ctx.moveTo(tx, cy - 5);
      ctx.lineTo(tx, cy + 5);
      ctx.stroke();
      ctx.fillText(String(i - 3), tx, cy + 16);
    }
  }

  ctx.restore();
}

/**
 * Renders a disappearing Timer Pen stroke onto the overlay canvas with smooth fade-out opacity.
 * - `'pen'` style: crisp colored ink with a soft tinted halo
 * - `'laser'` style: luminous neon beam with outer bloom, vivid mid-glow, white-hot core, and live tip dot
 */
export function drawEphemeralTimerStroke(
  ctx: CanvasRenderingContext2D,
  stroke: {
    coords: Float32Array;
    pointCount: number;
    color: string;
    lineWidth: number;
    style?: 'pen' | 'laser';
  },
  opacity: number,
  dotThresholdPx = DEFAULT_PEN_CONFIG.dotThresholdPx,
  isActive = false
): void {
  const count = stroke.pointCount;
  if (count === 0 || opacity <= 0.01) return;

  const isLaser = stroke.style === 'laser';
  const coords = stroke.coords;

  if (isDotCoords(coords, count, dotThresholdPx)) {
    if (isLaser) {
      drawDotXY(ctx, coords[0], coords[1], stroke.lineWidth * 2.8 + 6, stroke.color, opacity * 0.24);
      drawDotXY(ctx, coords[0], coords[1], stroke.lineWidth * 1.45 + 2, stroke.color, opacity * 0.72);
      drawDotXY(ctx, coords[0], coords[1], Math.max(1.8, stroke.lineWidth * 0.72), '#FFFFFF', opacity * 0.96);
    } else {
      drawDotXY(ctx, coords[0], coords[1], stroke.lineWidth + 3.5, stroke.color, opacity * 0.18);
      drawDotXY(ctx, coords[0], coords[1], stroke.lineWidth, stroke.color, opacity);
    }
    return;
  }

  // Build the smooth quadratic path ONCE and stroke layers with zero object allocations
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);
  ctx.beginPath();

  if (count === 2) {
    ctx.moveTo(coords[0], coords[1]);
    ctx.lineTo(coords[2], coords[3]);
  } else {
    const x0 = coords[0];
    const y0 = coords[1];
    const x1 = coords[2];
    const y1 = coords[3];
    ctx.moveTo(x0, y0);
    ctx.lineTo((x0 + x1) * 0.5, (y0 + y1) * 0.5);
    for (let i = 1; i < count - 1; i++) {
      const ctrlOffset = i * 2;
      const ctrlX = coords[ctrlOffset];
      const ctrlY = coords[ctrlOffset + 1];
      const nextX = coords[ctrlOffset + 2];
      const nextY = coords[ctrlOffset + 3];
      ctx.quadraticCurveTo(ctrlX, ctrlY, (ctrlX + nextX) * 0.5, (ctrlY + nextY) * 0.5);
    }
    const lastOffset = (count - 1) * 2;
    ctx.lineTo(coords[lastOffset], coords[lastOffset + 1]);
  }

  if (isLaser) {
    ctx.strokeStyle = stroke.color;
    ctx.globalAlpha = opacity * 0.22;
    ctx.lineWidth = stroke.lineWidth * 2.8 + 5;
    ctx.stroke();

    ctx.globalAlpha = opacity * 0.68;
    ctx.lineWidth = stroke.lineWidth * 1.45 + 1.8;
    ctx.stroke();

    ctx.strokeStyle = '#FFFFFF';
    ctx.globalAlpha = opacity * 0.95;
    ctx.lineWidth = Math.max(1.4, stroke.lineWidth * 0.65);
    ctx.stroke();

    if (isActive) {
      const tipX = coords[(count - 1) * 2];
      const tipY = coords[(count - 1) * 2 + 1];
      ctx.fillStyle = stroke.color;
      ctx.globalAlpha = opacity * 0.35;
      ctx.beginPath();
      ctx.arc(tipX, tipY, stroke.lineWidth * 1.9 + 3, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#FFFFFF';
      ctx.globalAlpha = opacity;
      ctx.beginPath();
      ctx.arc(tipX, tipY, Math.max(2, stroke.lineWidth * 0.7), 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    ctx.strokeStyle = stroke.color;
    ctx.globalAlpha = opacity * 0.18;
    ctx.lineWidth = stroke.lineWidth + 3.5;
    ctx.stroke();

    ctx.globalAlpha = opacity;
    ctx.lineWidth = stroke.lineWidth;
    ctx.stroke();
  }

  ctx.restore();
}

