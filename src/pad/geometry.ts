import type {
  BoundingBox,
  CanvasDimensions,
  PageRect,
  Point,
  PointerInputType,
  RectLike,
  RulerState,
  ShapeAnnotation,
  ShapeKind,
  Stroke,
  StudyTapeAnnotation,
} from './types';

export interface QuadraticSegment {
  type: 'line' | 'quad';
  startX: number;
  startY: number;
  cpX?: number;
  cpY?: number;
  endX: number;
  endY: number;
}

export interface RecognizedShape {
  kind: ShapeKind;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/**
 * Computes the midpoint between two points.
 */
export function computeMidpoint(a: Point, b: Point): { x: number; y: number } {
  return {
    x: (a.x + b.x) * 0.5,
    y: (a.y + b.y) * 0.5,
  };
}

/**
 * Squared Euclidean distance between two coordinate pairs (zero allocations, no Math.sqrt).
 */
export function squaredDistanceXY(ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  return dx * dx + dy * dy;
}

/**
 * Squared Euclidean distance between two Point objects.
 */
export function squaredDistance(a: Point, b: Point): number {
  return squaredDistanceXY(a.x, a.y, b.x, b.y);
}

/**
 * Zero-allocation distance filter for hot-path pointermove capture.
 */
export function shouldAcceptXY(
  lastX: number,
  lastY: number,
  nextX: number,
  nextY: number,
  minDistancePx: number
): boolean {
  const minDistSq = minDistancePx * minDistancePx;
  return squaredDistanceXY(lastX, lastY, nextX, nextY) >= minDistSq;
}

/**
 * Decides whether a newly captured pointer coordinate should be added to the stroke.
 */
export function shouldAcceptPoint(
  lastPoint: Point | undefined,
  nextPoint: Point,
  minDistancePx: number
): boolean {
  if (!lastPoint) {
    return true;
  }
  return shouldAcceptXY(lastPoint.x, lastPoint.y, nextPoint.x, nextPoint.y, minDistancePx);
}

/**
 * Applies light, speed-adaptive micro-jitter damping ONLY for slow finger touch moves (< 8px).
 * Fast strokes, stylus/Apple Pencil ('pen'), and mouse stay 100% raw.
 */
export function smoothTouchCoordinate(
  lastX: number,
  lastY: number,
  rawX: number,
  rawY: number,
  pointerType: PointerInputType
): { x: number; y: number } {
  if (pointerType !== 'touch') {
    return { x: rawX, y: rawY };
  }

  const distSq = squaredDistanceXY(lastX, lastY, rawX, rawY);
  if (distSq >= 64) {
    return { x: rawX, y: rawY };
  }

  const dist = Math.sqrt(distSq);
  const alpha = 0.72 + (dist / 8) * 0.28;
  return {
    x: lastX + (rawX - lastX) * alpha,
    y: lastY + (rawY - lastY) * alpha,
  };
}

/**
 * Heuristic check for broad accidental palm resting contacts when a stylus is in use.
 */
export function isLikelyPalmTouch(contactWidth: number, contactHeight: number): boolean {
  return contactWidth > 28 || contactHeight > 28;
}

/**
 * Maps viewport client coordinates to logical CSS pixels relative to the canvas.
 */
export function clientToCanvasPoint(
  clientX: number,
  clientY: number,
  rect: RectLike,
  timestamp: number
): Point {
  return {
    x: clientX - rect.left,
    y: clientY - rect.top,
    t: timestamp,
  };
}

/**
 * Zoom-invariant mapping from viewport client coordinates to page-local logical PDF/notebook space.
 */
export function clientToPageXY(
  clientX: number,
  clientY: number,
  rect: RectLike,
  pageWidth: number,
  pageHeight: number
): { x: number; y: number } {
  const safeW = rect.width > 0 ? rect.width : 1;
  const safeH = rect.height > 0 ? rect.height : 1;
  return {
    x: ((clientX - rect.left) * pageWidth) / safeW,
    y: ((clientY - rect.top) * pageHeight) / safeH,
  };
}

/**
 * Computes crisp high-DPI canvas backing dimensions while capping extreme DPR
 * and total pixel area to stay well within iOS Safari's WebKit canvas memory limits.
 */
export function computeCanvasBackingSize(
  cssWidth: number,
  cssHeight: number,
  rawDpr: number,
  maxDpr = 3,
  maxPixels = 16_000_000
): CanvasDimensions {
  const safeCssWidth = Math.max(1, Math.floor(cssWidth));
  const safeCssHeight = Math.max(1, Math.floor(cssHeight));
  let safeDpr = Math.min(maxDpr, Math.max(1, Number.isFinite(rawDpr) ? rawDpr : 1));

  const areaAtDpr = safeCssWidth * safeCssHeight * safeDpr * safeDpr;
  if (areaAtDpr > maxPixels) {
    const scaleDown = Math.sqrt(maxPixels / (safeCssWidth * safeCssHeight));
    safeDpr = Math.max(1, Math.floor(scaleDown * 100) / 100);
  }

  return {
    cssWidth: safeCssWidth,
    cssHeight: safeCssHeight,
    pixelWidth: Math.max(1, Math.round(safeCssWidth * safeDpr)),
    pixelHeight: Math.max(1, Math.round(safeCssHeight * safeDpr)),
    dpr: safeDpr,
  };
}

/**
 * Enables low-latency desynchronized 2D canvas on Chromium (e.g. Android Chrome)
 * while disabling it on Apple WebKit (iOS/iPadOS Safari).
 */
export function shouldUseDesynchronizedContext(userAgent: string): boolean {
  const isIOSDevice = /iPhone|iPad|iPod/i.test(userAgent);
  const isSafariEngine =
    /Safari/i.test(userAgent) && !/Chrome|CriOS|Chromium|Edg|OPR|Android/i.test(userAgent);
  return !isIOSDevice && !isSafariEngine;
}

/**
 * Zero-allocation dot check over packed Float32Array coordinates.
 */
export function isDotCoords(
  coords: Float32Array,
  pointCount: number,
  dotThresholdPx: number
): boolean {
  if (pointCount <= 0) {
    return false;
  }
  if (pointCount === 1) {
    return true;
  }

  const x0 = coords[0];
  const y0 = coords[1];
  const thresholdSq = dotThresholdPx * dotThresholdPx;
  for (let i = 1; i < pointCount; i++) {
    const offset = i * 2;
    if (squaredDistanceXY(x0, y0, coords[offset], coords[offset + 1]) > thresholdSq) {
      return false;
    }
  }
  return true;
}

/**
 * Returns true if the stroke is a tap/dot (single point or negligible travel distance).
 */
export function isDotStroke(points: readonly Point[], dotThresholdPx: number): boolean {
  if (points.length === 0) {
    return false;
  }
  if (points.length === 1) {
    return true;
  }

  const first = points[0];
  const thresholdSq = dotThresholdPx * dotThresholdPx;
  for (let i = 1; i < points.length; i++) {
    if (squaredDistance(first, points[i]) > thresholdSq) {
      return false;
    }
  }
  return true;
}

/**
 * Squared distance from point (px, py) to line segment (ax, ay) -> (bx, by).
 */
export function distanceToSegmentSquared(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= 1e-6) {
    return squaredDistanceXY(px, py, ax, ay);
  }
  let t = ((px - ax) * abx + (py - ay) * aby) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const projX = ax + t * abx;
  const projY = ay + t * aby;
  return squaredDistanceXY(px, py, projX, projY);
}

/**
 * GoodNotes "Hold to Snap" geometric auto-shape classifier.
 * Recognizes straight lines (with gentle horizontal/vertical snap), ellipses/circles,
 * and rectangles from a freehand stroke when the user pauses still at the end of a stroke.
 */
export function classifyFreehandShape(
  coords: Float32Array,
  pointCount: number
): RecognizedShape | null {
  if (pointCount < 5) {
    return null;
  }

  const startX = coords[0];
  const startY = coords[1];
  const endX = coords[(pointCount - 1) * 2];
  const endY = coords[(pointCount - 1) * 2 + 1];

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let pathLength = 0;

  for (let i = 0; i < pointCount; i++) {
    const x = coords[i * 2];
    const y = coords[i * 2 + 1];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (i > 0) {
      pathLength += Math.hypot(x - coords[(i - 1) * 2], y - coords[(i - 1) * 2 + 1]);
    }
  }

  const bboxW = maxX - minX;
  const bboxH = maxY - minY;
  const diag = Math.hypot(bboxW, bboxH);
  if (diag < 22 || pathLength < 24) {
    return null;
  }

  // 1. Check straight line: endpoints separated and max perpendicular deviation is small
  const chordLen = Math.hypot(endX - startX, endY - startY);
  if (chordLen > 24 && chordLen / pathLength > 0.86) {
    let maxDevSq = 0;
    for (let i = 1; i < pointCount - 1; i++) {
      const dSq = distanceToSegmentSquared(
        coords[i * 2],
        coords[i * 2 + 1],
        startX,
        startY,
        endX,
        endY
      );
      if (dSq > maxDevSq) maxDevSq = dSq;
    }
    const maxDev = Math.sqrt(maxDevSq);
    if (maxDev <= Math.max(9, chordLen * 0.085)) {
      let sx2 = endX;
      let sy2 = endY;
      const angleDeg = (Math.atan2(Math.abs(endY - startY), Math.abs(endX - startX)) * 180) / Math.PI;
      if (angleDeg <= 7) {
        sy2 = startY;
      } else if (angleDeg >= 83) {
        sx2 = startX;
      }
      return { kind: 'line', x1: startX, y1: startY, x2: sx2, y2: sy2 };
    }
  }

  // 2. Check closed shapes (Ellipse/Circle vs Rectangle)
  const closeDist = Math.hypot(endX - startX, endY - startY);
  if (closeDist <= Math.max(36, diag * 0.36) && bboxW >= 18 && bboxH >= 18) {
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const rx = bboxW * 0.5;
    const ry = bboxH * 0.5;

    let ellipseErrorSum = 0;
    let rectErrorSum = 0;

    for (let i = 0; i < pointCount; i++) {
      const x = coords[i * 2];
      const y = coords[i * 2 + 1];

      // Normalized radial error to inscribed ellipse
      const nx = (x - cx) / rx;
      const ny = (y - cy) / ry;
      const radial = Math.sqrt(nx * nx + ny * ny);
      ellipseErrorSum += Math.abs(radial - 1);

      // Normalized edge distance to bounding rectangle
      const dxEdge = Math.min(Math.abs(x - minX), Math.abs(maxX - x)) / rx;
      const dyEdge = Math.min(Math.abs(y - minY), Math.abs(maxY - y)) / ry;
      rectErrorSum += Math.min(dxEdge, dyEdge);
    }

    const avgEllipseErr = ellipseErrorSum / pointCount;
    const avgRectErr = rectErrorSum / pointCount;

    if (avgEllipseErr < 0.2 && avgEllipseErr <= avgRectErr) {
      // Snap nearly-circular shapes to a clean circle
      const aspect = bboxW / bboxH;
      if (aspect >= 0.85 && aspect <= 1.18) {
        const r = (rx + ry) * 0.5;
        return { kind: 'ellipse', x1: cx - r, y1: cy - r, x2: cx + r, y2: cy + r };
      }
      return { kind: 'ellipse', x1: minX, y1: minY, x2: maxX, y2: maxY };
    }

    if (avgRectErr < 0.22) {
      return { kind: 'rectangle', x1: minX, y1: minY, x2: maxX, y2: maxY };
    }
  }

  return null;
}

/**
 * Fast hit-test for GoodNotes Stroke Eraser over packed Float32Array strokes.
 */
export function hitTestStroke(
  stroke: Stroke,
  x: number,
  y: number,
  eraserRadius: number
): boolean {
  const count = stroke.pointCount;
  if (count <= 0) {
    return false;
  }
  const threshold = eraserRadius + stroke.lineWidth * 0.5;
  const thresholdSq = threshold * threshold;
  const coords = stroke.coords;

  if (count === 1) {
    return squaredDistanceXY(x, y, coords[0], coords[1]) <= thresholdSq;
  }

  for (let i = 0; i < count - 1; i++) {
    const o = i * 2;
    if (
      distanceToSegmentSquared(
        x,
        y,
        coords[o],
        coords[o + 1],
        coords[o + 2],
        coords[o + 3]
      ) <= thresholdSq
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Hit-test for erasing geometric shapes (line, arrow, rectangle, ellipse, triangle).
 */
export function hitTestShape(
  shape: ShapeAnnotation,
  x: number,
  y: number,
  eraserRadius: number
): boolean {
  const tol = eraserRadius + shape.lineWidth * 0.5;
  const tolSq = tol * tol;

  if (shape.kind === 'line' || shape.kind === 'arrow') {
    return distanceToSegmentSquared(x, y, shape.x1, shape.y1, shape.x2, shape.y2) <= tolSq;
  }

  const minX = Math.min(shape.x1, shape.x2);
  const maxX = Math.max(shape.x1, shape.x2);
  const minY = Math.min(shape.y1, shape.y2);
  const maxY = Math.max(shape.y1, shape.y2);

  if (shape.kind === 'rectangle') {
    return (
      distanceToSegmentSquared(x, y, minX, minY, maxX, minY) <= tolSq ||
      distanceToSegmentSquared(x, y, maxX, minY, maxX, maxY) <= tolSq ||
      distanceToSegmentSquared(x, y, maxX, maxY, minX, maxY) <= tolSq ||
      distanceToSegmentSquared(x, y, minX, maxY, minX, minY) <= tolSq
    );
  }

  if (shape.kind === 'triangle') {
    const topX = (minX + maxX) * 0.5;
    const topY = minY;
    return (
      distanceToSegmentSquared(x, y, topX, topY, maxX, maxY) <= tolSq ||
      distanceToSegmentSquared(x, y, maxX, maxY, minX, maxY) <= tolSq ||
      distanceToSegmentSquared(x, y, minX, maxY, topX, topY) <= tolSq
    );
  }

  // Ellipse perimeter proximity check
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const rx = Math.max(1, (maxX - minX) * 0.5);
  const ry = Math.max(1, (maxY - minY) * 0.5);
  const nx = (x - cx) / rx;
  const ny = (y - cy) / ry;
  const normDist = Math.sqrt(nx * nx + ny * ny);
  const avgRadius = (rx + ry) * 0.5;
  return Math.abs(normDist - 1) * avgRadius <= tol;
}

/**
 * Hit-test for tapping or erasing a GoodNotes Study Tape strip.
 */
export function hitTestTape(
  tape: StudyTapeAnnotation,
  x: number,
  y: number,
  padding = 4
): boolean {
  return (
    x >= tape.x - padding &&
    x <= tape.x + tape.width + padding &&
    y >= tape.y - padding &&
    y <= tape.y + tape.height + padding
  );
}

/**
 * Ray-casting point-in-polygon check for GoodNotes Lasso Selection.
 */
export function pointInPolygon(
  px: number,
  py: number,
  polyCoords: Float32Array,
  polyPointCount: number
): boolean {
  if (polyPointCount < 3) {
    return false;
  }

  let inside = false;
  for (let i = 0, j = polyPointCount - 1; i < polyPointCount; j = i++) {
    const xi = polyCoords[i * 2];
    const yi = polyCoords[i * 2 + 1];
    const xj = polyCoords[j * 2];
    const yj = polyCoords[j * 2 + 1];

    const intersects =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi || 1e-9) + xi;
    if (intersects) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Returns true if any point of a stroke lies inside the drawn Lasso polygon.
 */
export function strokeIntersectsLasso(
  stroke: Stroke,
  lassoCoords: Float32Array,
  lassoCount: number
): boolean {
  if (lassoCount < 3 || stroke.pointCount <= 0) {
    return false;
  }
  const coords = stroke.coords;
  const stride = stroke.pointCount > 60 ? 2 : 1;
  for (let i = 0; i < stroke.pointCount; i += stride) {
    if (pointInPolygon(coords[i * 2], coords[i * 2 + 1], lassoCoords, lassoCount)) {
      return true;
    }
  }
  const lastO = (stroke.pointCount - 1) * 2;
  return pointInPolygon(coords[lastO], coords[lastO + 1], lassoCoords, lassoCount);
}

/**
 * Computes tight bounding box enclosing a set of strokes (for Lasso selection handles).
 */
export function computeStrokesBounds(strokes: readonly Stroke[]): BoundingBox | null {
  if (strokes.length === 0) {
    return null;
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (let s = 0; s < strokes.length; s++) {
    const stroke = strokes[s];
    const pad = stroke.lineWidth * 0.5;
    const coords = stroke.coords;
    for (let i = 0; i < stroke.pointCount; i++) {
      const x = coords[i * 2];
      const y = coords[i * 2 + 1];
      if (x - pad < minX) minX = x - pad;
      if (y - pad < minY) minY = y - pad;
      if (x + pad > maxX) maxX = x + pad;
      if (y + pad > maxY) maxY = y + pad;
    }
  }

  if (!Number.isFinite(minX)) {
    return null;
  }
  return { minX, minY, maxX, maxY };
}

/**
 * Translates a stroke's packed Float32Array coordinates in-place by (dx, dy).
 */
export function translateStroke(stroke: Stroke, dx: number, dy: number): void {
  const coords = stroke.coords;
  for (let i = 0; i < stroke.pointCount; i++) {
    coords[i * 2] += dx;
    coords[i * 2 + 1] += dy;
  }
}

/**
 * Uniformly scales a stroke's coordinates around center (cx, cy) — used by Lasso Scale ±.
 */
export function scaleStroke(stroke: Stroke, factor: number, cx: number, cy: number): void {
  const coords = stroke.coords;
  for (let i = 0; i < stroke.pointCount; i++) {
    coords[i * 2] = cx + (coords[i * 2] - cx) * factor;
    coords[i * 2 + 1] = cy + (coords[i * 2 + 1] - cy) * factor;
  }
}

/**
 * Clamps a GoodNotes Zoom Window target rectangle inside the active page bounds.
 */
export function clampPageRect(rect: PageRect, pageWidth: number, pageHeight: number): PageRect {
  const w = Math.min(pageWidth, Math.max(80, rect.width));
  const h = Math.min(pageHeight, Math.max(48, rect.height));
  return {
    x: Math.max(0, Math.min(pageWidth - w, rect.x)),
    y: Math.max(0, Math.min(pageHeight - h, rect.y)),
    width: w,
    height: h,
  };
}

/**
 * Advances the Zoom Window target box right (or wraps to next line like GoodNotes).
 */
export function advanceZoomWindowRect(
  rect: PageRect,
  pageWidth: number,
  pageHeight: number,
  direction: 'next' | 'prev' | 'newline'
): PageRect {
  const marginX = Math.min(44, pageWidth * 0.08);
  const stepX = rect.width * 0.65;
  const stepY = rect.height * 0.8;

  if (direction === 'newline') {
    return clampPageRect(
      { ...rect, x: marginX, y: rect.y + stepY },
      pageWidth,
      pageHeight
    );
  }
  if (direction === 'prev') {
    return clampPageRect(
      { ...rect, x: rect.x - stepX },
      pageWidth,
      pageHeight
    );
  }
  const nextX = rect.x + stepX;
  if (nextX + rect.width > pageWidth - 6) {
    return clampPageRect(
      { ...rect, x: marginX, y: rect.y + stepY },
      pageWidth,
      pageHeight
    );
  }
  return clampPageRect({ ...rect, x: nextX }, pageWidth, pageHeight);
}

/**
 * Builds the exact list of line + quadratic midpoint Bezier segments for a finalized stroke.
 */
export function buildQuadraticSegments(points: readonly Point[]): QuadraticSegment[] {
  const count = points.length;
  if (count < 2) {
    return [];
  }

  if (count === 2) {
    return [
      {
        type: 'line',
        startX: points[0].x,
        startY: points[0].y,
        endX: points[1].x,
        endY: points[1].y,
      },
    ];
  }

  const segments: QuadraticSegment[] = [];
  const firstMid = computeMidpoint(points[0], points[1]);
  segments.push({
    type: 'line',
    startX: points[0].x,
    startY: points[0].y,
    endX: firstMid.x,
    endY: firstMid.y,
  });

  let prevMidX = firstMid.x;
  let prevMidY = firstMid.y;

  for (let i = 1; i < count - 1; i++) {
    const curr = points[i];
    const next = points[i + 1];
    const midX = (curr.x + next.x) * 0.5;
    const midY = (curr.y + next.y) * 0.5;
    segments.push({
      type: 'quad',
      startX: prevMidX,
      startY: prevMidY,
      cpX: curr.x,
      cpY: curr.y,
      endX: midX,
      endY: midY,
    });
    prevMidX = midX;
    prevMidY = midY;
  }

  const last = points[count - 1];
  segments.push({
    type: 'line',
    startX: prevMidX,
    startY: prevMidY,
    endX: last.x,
    endY: last.y,
  });

  return segments;
}

/**
 * Computes the two endpoints of the top straightedge of the interactive Ruler
 * in page-local coordinates.
 */
export function getRulerTopEdgeEndpoints(ruler: RulerState): {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  ux: number;
  uy: number;
  nx: number;
  ny: number;
} {
  const rad = (ruler.angleDeg * Math.PI) / 180;
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);
  // Outward normal pointing toward the top edge of the ruler (-sin, cos is down, so (sin, -cos) is top)
  const nx = Math.sin(rad);
  const ny = -Math.cos(rad);
  const halfL = ruler.length * 0.5;
  const halfT = ruler.thickness * 0.5;
  const topCx = ruler.x + nx * halfT;
  const topCy = ruler.y + ny * halfT;
  return {
    x1: topCx - ux * halfL,
    y1: topCy - uy * halfL,
    x2: topCx + ux * halfL,
    y2: topCy + uy * halfL,
    ux,
    uy,
    nx,
    ny,
  };
}

/**
 * Magnetically snaps a pointer coordinate (x, y) onto the Ruler's top straightedge
 * if the pointer is within `snapDistance` page units of the edge.
 * When `forceLock` is true (already engaged on this stroke), projects along the ruler line
 * clamped to slightly past the ruler endpoints so continuous ruler strokes feel rock-solid.
 */
export function snapPointToRulerEdge(
  x: number,
  y: number,
  ruler: RulerState,
  snapDistance = 24,
  forceLock = false
): { x: number; y: number; snapped: boolean } {
  if (!ruler.visible) {
    return { x, y, snapped: false };
  }
  const edge = getRulerTopEdgeEndpoints(ruler);
  const halfL = ruler.length * 0.5;
  const edgeCx = (edge.x1 + edge.x2) * 0.5;
  const edgeCy = (edge.y1 + edge.y2) * 0.5;
  const relX = x - edgeCx;
  const relY = y - edgeCy;

  // Signed projection along ruler length & signed perpendicular distance from top edge
  const along = relX * edge.ux + relY * edge.uy;
  const perp = relX * edge.nx + relY * edge.ny;

  if (!forceLock) {
    if (Math.abs(along) > halfL + 16 || Math.abs(perp) > snapDistance) {
      return { x, y, snapped: false };
    }
  }

  const clampedAlong = Math.max(-halfL - 24, Math.min(halfL + 24, along));
  return {
    x: edgeCx + edge.ux * clampedAlong,
    y: edgeCy + edge.uy * clampedAlong,
    snapped: true,
  };
}

/**
 * GoodNotes Precision Eraser: slices a Float32Array stroke cleanly around the eraser circle
 * at (x, y) into 0, 1, or 2+ surviving sub-strokes.
 * Densifies long sparse segments (e.g. ruler or fast straight strokes) before slicing so
 * even a 2-point straight stroke splits cleanly right where the eraser passes through it!
 */
export function splitStrokeByEraser(
  stroke: Stroke,
  x: number,
  y: number,
  eraserRadius: number,
  allocateId: () => number
): { hit: boolean; replacementStrokes: Stroke[] } {
  if (!hitTestStroke(stroke, x, y, eraserRadius)) {
    return { hit: false, replacementStrokes: [] };
  }

  const count = stroke.pointCount;
  if (count <= 1) {
    return { hit: true, replacementStrokes: [] };
  }

  const threshold = eraserRadius + stroke.lineWidth * 0.5;
  const thresholdSq = threshold * threshold;
  const coords = stroke.coords;

  // Build finely sampled polyline only for the hit stroke (rare, only on active erase hits)
  const sampled: number[] = [];
  const maxStep = Math.max(2.5, Math.min(5, eraserRadius * 0.35));
  sampled.push(coords[0], coords[1]);

  for (let i = 0; i < count - 1; i++) {
    const o = i * 2;
    const ax = coords[o];
    const ay = coords[o + 1];
    const bx = coords[o + 2];
    const by = coords[o + 3];
    const dist = Math.hypot(bx - ax, by - ay);
    if (dist > maxStep) {
      const steps = Math.min(64, Math.ceil(dist / maxStep));
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        sampled.push(ax + (bx - ax) * t, ay + (by - ay) * t);
      }
    } else {
      sampled.push(bx, by);
    }
  }

  const totalPts = sampled.length / 2;
  const runs: number[][] = [];
  let currentRun: number[] = [];

  for (let i = 0; i < totalPts; i++) {
    const px = sampled[i * 2];
    const py = sampled[i * 2 + 1];
    const inside = squaredDistanceXY(px, py, x, y) <= thresholdSq;
    if (inside) {
      if (currentRun.length >= 4) {
        runs.push(currentRun);
      }
      currentRun = [];
    } else {
      currentRun.push(px, py);
    }
  }
  if (currentRun.length >= 4) {
    runs.push(currentRun);
  }

  const replacementStrokes: Stroke[] = runs.map((run) => ({
    id: allocateId(),
    tool: stroke.tool,
    pointerType: stroke.pointerType,
    lineWidth: stroke.lineWidth,
    color: stroke.color,
    opacity: stroke.opacity,
    startedAt: stroke.startedAt,
    penStyle: stroke.penStyle,
    coords: Float32Array.from(run),
    pointCount: run.length / 2,
  }));

  return { hit: true, replacementStrokes };
}

