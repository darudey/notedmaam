import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceZoomWindowRect,
  buildQuadraticSegments,
  clampPageRect,
  classifyFreehandShape,
  clientToCanvasPoint,
  clientToPageXY,
  computeCanvasBackingSize,
  computeMidpoint,
  computeStrokesBounds,
  hitTestShape,
  hitTestStroke,
  hitTestTape,
  isDotCoords,
  isDotStroke,
  isLikelyPalmTouch,
  pointInPolygon,
  scaleStroke,
  shouldAcceptPoint,
  shouldAcceptXY,
  shouldUseDesynchronizedContext,
  smoothTouchCoordinate,
  snapPointToRulerEdge,
  splitStrokeByEraser,
  squaredDistance,
  strokeIntersectsLasso,
  translateStroke,
} from './geometry';
import { DEFAULT_RULER_STATE, type ShapeAnnotation, type Stroke, type StudyTapeAnnotation } from './types';

function makeStroke(coords: number[], tool: 'pen' | 'highlighter' = 'pen'): Stroke {
  return {
    id: 1,
    tool,
    pointerType: 'touch',
    lineWidth: 3,
    color: '#111111',
    opacity: tool === 'highlighter' ? 0.42 : 1,
    startedAt: 0,
    coords: new Float32Array(coords),
    pointCount: coords.length / 2,
  };
}

test('clientToCanvasPoint and zoom-invariant clientToPageXY map coordinates accurately', () => {
  const rect = { left: 20, top: 100, width: 306, height: 396 }; // 50% zoom of 612x792 PDF
  assert.deepEqual(clientToCanvasPoint(20, 100, rect, 10), { x: 0, y: 0, t: 10 });

  const pageCenter = clientToPageXY(20 + 153, 100 + 198, rect, 612, 792);
  assert.deepEqual(pageCenter, { x: 306, y: 396 });

  const pageBottomRight = clientToPageXY(20 + 306, 100 + 396, rect, 612, 792);
  assert.deepEqual(pageBottomRight, { x: 612, y: 792 });
});

test('computeCanvasBackingSize scales high-DPI and stays within iOS Safari 16MP limit', () => {
  const retina = computeCanvasBackingSize(390.6, 720.4, 2);
  assert.deepEqual(retina, {
    cssWidth: 390,
    cssHeight: 720,
    pixelWidth: 780,
    pixelHeight: 1440,
    dpr: 2,
  });

  const hugeSurface = computeCanvasBackingSize(3000, 2000, 3, 3, 16_000_000);
  assert.ok(hugeSurface.pixelWidth * hugeSurface.pixelHeight <= 16_000_000);
});

test('shouldUseDesynchronizedContext disables on iOS Safari and enables on Android Chrome', () => {
  const iosUA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
  const androidUA =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
  assert.equal(shouldUseDesynchronizedContext(iosUA), false);
  assert.equal(shouldUseDesynchronizedContext(androidUA), true);
});

test('hitTestStroke, hitTestShape (including triangle), and hitTestTape accurately detect collisions', () => {
  const stroke = makeStroke([10, 50, 110, 50]);
  assert.equal(hitTestStroke(stroke, 60, 54, 10), true);
  assert.equal(hitTestStroke(stroke, 60, 80, 10), false);

  const arrow: ShapeAnnotation = {
    id: 2,
    kind: 'arrow',
    x1: 20,
    y1: 20,
    x2: 120,
    y2: 20,
    color: '#111111',
    lineWidth: 3,
  };
  assert.equal(hitTestShape(arrow, 70, 25, 10), true);
  assert.equal(hitTestShape(arrow, 70, 55, 10), false);

  const rectShape: ShapeAnnotation = {
    id: 3,
    kind: 'rectangle',
    x1: 100,
    y1: 100,
    x2: 200,
    y2: 180,
    color: '#111111',
    lineWidth: 3,
  };
  assert.equal(hitTestShape(rectShape, 150, 102, 8), true);
  assert.equal(hitTestShape(rectShape, 150, 140, 8), false);

  const triShape: ShapeAnnotation = {
    id: 4,
    kind: 'triangle',
    x1: 100,
    y1: 100,
    x2: 200,
    y2: 200,
    color: '#111111',
    lineWidth: 3,
  };
  assert.equal(hitTestShape(triShape, 150, 200, 8), true); // base edge
  assert.equal(hitTestShape(triShape, 150, 165, 6), false); // interior

  const tape: StudyTapeAnnotation = {
    id: 5,
    x: 50,
    y: 120,
    width: 140,
    height: 24,
    color: '#F59E0B',
    revealed: false,
  };
  assert.equal(hitTestTape(tape, 100, 130), true);
  assert.equal(hitTestTape(tape, 100, 175), false);
});

test('Lasso polygon inclusion, bounding box calculation, translation, and scaling work cleanly', () => {
  const poly = new Float32Array([0, 0, 100, 0, 100, 100, 0, 100]);
  assert.equal(pointInPolygon(50, 50, poly, 4), true);
  assert.equal(pointInPolygon(150, 50, poly, 4), false);

  const insideStroke = makeStroke([20, 20, 60, 60]);
  const outsideStroke = makeStroke([150, 150, 180, 190]);
  assert.equal(strokeIntersectsLasso(insideStroke, poly, 4), true);
  assert.equal(strokeIntersectsLasso(outsideStroke, poly, 4), false);

  translateStroke(insideStroke, 25, -10);
  assert.equal(insideStroke.coords[0], 45);
  assert.equal(insideStroke.coords[1], 10);
  assert.equal(insideStroke.coords[2], 85);
  assert.equal(insideStroke.coords[3], 50);

  const bounds = computeStrokesBounds([insideStroke]);
  assert.ok(bounds);
  assert.equal(bounds.minX, 43.5);
  assert.equal(bounds.maxX, 86.5);

  scaleStroke(insideStroke, 2, 65, 30);
  assert.equal(insideStroke.coords[0], 25);
  assert.equal(insideStroke.coords[2], 105);
});

test('classifyFreehandShape recognizes straight lines, circles, and rectangles for Hold-to-Snap', () => {
  // Nearly horizontal straight line
  const linePts: number[] = [];
  for (let i = 0; i <= 10; i++) {
    linePts.push(50 + i * 16, 120 + (i % 2 === 0 ? 1 : -1));
  }
  const lineShape = classifyFreehandShape(new Float32Array(linePts), 11);
  assert.ok(lineShape);
  assert.equal(lineShape.kind, 'line');
  assert.equal(lineShape.y2, lineShape.y1); // snapped cleanly horizontal

  // Hand-drawn circle
  const circlePts: number[] = [];
  const steps = 28;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    circlePts.push(200 + Math.cos(a) * 50, 200 + Math.sin(a) * 50);
  }
  const circleShape = classifyFreehandShape(new Float32Array(circlePts), steps + 1);
  assert.ok(circleShape);
  assert.equal(circleShape.kind, 'ellipse');

  // Hand-drawn rectangle
  const rectPts: number[] = [];
  for (let i = 0; i <= 6; i++) rectPts.push(100 + i * 20, 100);
  for (let i = 1; i <= 4; i++) rectPts.push(220, 100 + i * 20);
  for (let i = 1; i <= 6; i++) rectPts.push(220 - i * 20, 180);
  for (let i = 1; i <= 4; i++) rectPts.push(100, 180 - i * 20);
  const rectShape = classifyFreehandShape(new Float32Array(rectPts), rectPts.length / 2);
  assert.ok(rectShape);
  assert.equal(rectShape.kind, 'rectangle');
});

test('Zoom Window rect clamping and auto-advance work cleanly', () => {
  const clamped = clampPageRect({ x: -20, y: 760, width: 250, height: 90 }, 612, 792);
  assert.equal(clamped.x, 0);
  assert.equal(clamped.y, 702);

  const next = advanceZoomWindowRect({ x: 40, y: 120, width: 250, height: 90 }, 612, 792, 'next');
  assert.ok(next.x > 40);
  assert.equal(next.y, 120);

  // Near right edge wraps cleanly to next line
  const wrapped = advanceZoomWindowRect({ x: 340, y: 120, width: 250, height: 90 }, 612, 792, 'next');
  assert.ok(wrapped.x < 60);
  assert.ok(wrapped.y > 120);
});

test('touch jitter damping, palm check, dot checks, and quadratic segments stay accurate', () => {
  assert.deepEqual(smoothTouchCoordinate(10, 10, 25, 10, 'touch'), { x: 25, y: 10 });
  assert.deepEqual(smoothTouchCoordinate(10, 10, 12, 12, 'pen'), { x: 12, y: 12 });
  assert.equal(isLikelyPalmTouch(36, 32), true);
  assert.equal(isLikelyPalmTouch(12, 14), false);
  assert.equal(shouldAcceptPoint(undefined, { x: 1, y: 1, t: 0 }, 0.75), true);
  assert.equal(shouldAcceptXY(10, 10, 10.2, 10.2, 0.75), false);
  assert.equal(isDotStroke([{ x: 10, y: 10, t: 1 }], 1.5), true);
  assert.equal(isDotCoords(new Float32Array([10, 10, 16, 10]), 2, 1.5), false);

  const segs = buildQuadraticSegments([
    { x: 0, y: 0, t: 0 },
    { x: 10, y: 0, t: 1 },
    { x: 20, y: 10, t: 2 },
  ]);
  assert.equal(segs.length, 3);
  assert.deepEqual(computeMidpoint({ x: 0, y: 0, t: 0 }, { x: 10, y: 4, t: 1 }), { x: 5, y: 2 });
  assert.equal(squaredDistance({ x: 0, y: 0, t: 0 }, { x: 3, y: 4, t: 1 }), 25);
});

test('splitStrokeByEraser cleanly slices a stroke into two sub-strokes around the eraser circle', () => {
  let nextId = 100;
  const line = makeStroke([20, 100, 220, 100]); // 2-point 200px stroke
  const res = splitStrokeByEraser(line, 120, 100, 15, () => nextId++);
  assert.equal(res.hit, true);
  assert.equal(res.replacementStrokes.length, 2);

  const [left, right] = res.replacementStrokes;
  assert.ok(left.coords[(left.pointCount - 1) * 2] < 105);
  assert.ok(right.coords[0] > 135);
  assert.equal(left.color, '#111111');
  assert.equal(right.color, '#111111');

  // Erasing away from stroke reports hit=false
  const miss = splitStrokeByEraser(line, 120, 200, 15, () => nextId++);
  assert.equal(miss.hit, false);
  assert.equal(miss.replacementStrokes.length, 0);
});

test('snapPointToRulerEdge magnetically snaps near top straightedge at 0° and 45°', () => {
  const ruler = { ...DEFAULT_RULER_STATE, visible: true, x: 300, y: 300, angleDeg: 0, length: 300, thickness: 40 };
  // Top edge is at y = 280 (300 - 40/2)
  const near = snapPointToRulerEdge(320, 272, ruler, 24, false);
  assert.equal(near.snapped, true);
  assert.equal(Math.round(near.x), 320);
  assert.equal(Math.round(near.y), 280);

  // Far away does NOT snap
  const far = snapPointToRulerEdge(320, 150, ruler, 24, false);
  assert.equal(far.snapped, false);
  assert.equal(far.y, 150);

  // Rotated 45° projects cleanly onto the 45° top straightedge
  const ruler45 = { ...ruler, angleDeg: 45 };
  const locked = snapPointToRulerEdge(340, 300, ruler45, 24, true);
  assert.equal(locked.snapped, true);
  const locked2 = snapPointToRulerEdge(390, 350, ruler45, 24, true);
  const slope = (locked2.y - locked.y) / (locked2.x - locked.x);
  assert.ok(Math.abs(slope - 1) < 0.01);
});
