import test from 'node:test';
import assert from 'node:assert/strict';
import { PageAnnotationStore } from './pageHistory';

test('PageAnnotationStore supports multi-page strokes, straight-line highlighter, and highlighter-only eraser', () => {
  const store = new PageAnnotationStore();
  store.setActivePage('page-1');

  // Add a pen stroke
  store.beginStrokeXY(20, 40, {
    tool: 'pen',
    color: '#111111',
    lineWidth: 2.6,
    opacity: 1,
    pointerType: 'touch',
    startedAt: 1,
  });
  store.appendXY(80, 40, false);
  const penStroke = store.endStroke();
  assert.ok(penStroke);
  assert.equal(penStroke.coords.length, 4); // compacted Float32Array

  // Add a straight-line highlighter right over the same area (with slight tilt that snaps horizontal)
  store.beginStrokeXY(20, 40, {
    tool: 'highlighter',
    color: '#FDE047',
    lineWidth: 22,
    opacity: 0.42,
    pointerType: 'touch',
    startedAt: 2,
  });
  store.setStraightLineEndXY(120, 43); // ~1.7 deg -> snaps horizontally to y=40
  const hlStroke = store.endStroke();
  assert.ok(hlStroke);
  assert.equal(hlStroke.coords[3], 40);
  assert.equal(store.getPageStrokeCount(), 2);

  // Erase with highlighterOnly = true -> MUST erase highlighter and KEEP pen stroke!
  const erased = store.eraseAt(60, 40, 12, true);
  assert.equal(erased.strokes.length, 1);
  assert.equal(erased.strokes[0].tool, 'highlighter');
  store.commitEraseBatch(erased.strokes, erased.shapes);
  assert.equal(store.getPageStrokeCount(), 1);
  assert.equal(store.getPageState().strokes[0].tool, 'pen');

  // Undo restores highlighter, Redo erases it again
  assert.equal(store.undo(), true);
  assert.equal(store.getPageStrokeCount(), 2);
  assert.equal(store.redo(), true);
  assert.equal(store.getPageStrokeCount(), 1);
});

test('PageAnnotationStore supports Lasso select, move, recolor, duplicate, delete with full Undo/Redo', () => {
  const store = new PageAnnotationStore();
  store.setActivePage('page-1');

  store.beginStrokeXY(30, 30, {
    tool: 'pen',
    color: '#111111',
    lineWidth: 2.6,
    opacity: 1,
    pointerType: 'pen',
    startedAt: 1,
  });
  store.appendXY(60, 60, false);
  store.endStroke();

  const lasso = new Float32Array([10, 10, 90, 10, 90, 90, 10, 90]);
  const selected = store.selectStrokesByLasso(lasso, 4);
  assert.equal(selected.length, 1);

  // Move + commit
  store.translateStrokesLive(selected, 40, 20);
  store.commitMoveStrokes(selected, 40, 20);
  assert.equal(store.getPageState().strokes[0].coords[0], 70);

  // Recolor
  assert.equal(store.recolorStrokes(selected, '#DC2626'), true);
  assert.equal(store.getPageState().strokes[0].color, '#DC2626');

  // Duplicate
  const dupIds = store.duplicateStrokes(selected, 15, 15);
  assert.equal(dupIds.length, 1);
  assert.equal(store.getPageStrokeCount(), 2);

  // Undo duplicate -> Undo recolor -> Undo move
  assert.equal(store.undo(), true);
  assert.equal(store.getPageStrokeCount(), 1);
  assert.equal(store.undo(), true);
  assert.equal(store.getPageState().strokes[0].color, '#111111');
  assert.equal(store.undo(), true);
  assert.equal(store.getPageState().strokes[0].coords[0], 30);
});

test('PageAnnotationStore manages shapes, text annotations, page duplication, clear, and dispose', () => {
  const store = new PageAnnotationStore();
  store.setActivePage('p1');

  store.addShape('arrow', 10, 10, 100, 50, '#1D4ED8', 3);
  const txt = store.addText(40, 80, 'F = ma', '#111111', 16);
  store.updateText(txt.id, { text: 'F_net = ma' });
  assert.equal(store.getPageState('p1').texts[0].text, 'F_net = ma');

  store.duplicatePageAnnotations('p1', 'p2');
  assert.equal(store.getPageState('p2').shapes.length, 1);
  assert.equal(store.getPageState('p2').texts[0].text, 'F_net = ma');

  // Clear active page p1 & undo clear
  assert.equal(store.clearActivePage(), true);
  assert.equal(store.hasAnnotations('p1'), false);
  assert.equal(store.undo(), true);
  assert.equal(store.getPageState('p1').shapes.length, 1);
  assert.equal(store.getPageState('p1').texts.length, 1);

  // Dispose releases all memory cleanly
  store.dispose();
  assert.equal(store.hasAnnotations('p1'), false);
  assert.equal(store.hasAnnotations('p2'), false);
});

test('PageAnnotationStore supports Study Tape cover/peek, Lasso scale, and Auto-Save serialization round-trip', () => {
  const store = new PageAnnotationStore();
  store.setActivePage('p1');

  // Study Tape add, hit-find, tap-toggle, reveal all, undo
  const tape = store.addTape(40, 100, 160, 26, '#F59E0B');
  assert.equal(store.getTapeStats('p1').total, 1);
  assert.equal(store.getTapeStats('p1').revealed, 0);
  assert.equal(store.findTapeAt(100, 110)?.id, tape.id);

  assert.equal(store.toggleTapeRevealed(tape.id), true);
  assert.equal(store.getTapeStats('p1').revealed, 1);
  assert.equal(store.setAllTapesRevealed(false), true);
  assert.equal(store.getTapeStats('p1').revealed, 0);
  assert.equal(store.undo(), true);
  assert.equal(store.getTapeStats('p1').revealed, 1);

  // Dashed pen stroke + Lasso scale + Undo
  store.beginStrokeXY(100, 100, {
    tool: 'pen',
    color: '#1D4ED8',
    lineWidth: 2.6,
    opacity: 1,
    pointerType: 'pen',
    startedAt: 10,
    penStyle: 'dashed',
  });
  store.appendXY(140, 100, false);
  const dashed = store.endStroke();
  assert.ok(dashed);
  assert.equal(store.scaleStrokes([dashed.id], 1.5, 120, 100), true);
  assert.equal(Math.round(store.getPageState('p1').strokes[0].coords[0]), 90);
  assert.equal(store.undo(), true);
  assert.equal(Math.round(store.getPageState('p1').strokes[0].coords[0]), 100);

  // Sticky note + filled triangle + Auto-Save serialization round-trip
  store.addShape('triangle', 50, 200, 150, 280, '#15803D', 2.6, true);
  store.addText(220, 200, 'Key formula!', '#111111', 15, 'sticky', '#FEF3C7');

  const snapshot = store.exportSerialized();
  const restored = new PageAnnotationStore();
  restored.importSerialized(snapshot);
  restored.setActivePage('p1');

  assert.equal(restored.getPageState('p1').strokes[0].penStyle, 'dashed');
  assert.equal(restored.getPageState('p1').shapes[0].kind, 'triangle');
  assert.equal(restored.getPageState('p1').shapes[0].filled, true);
  assert.equal(restored.getPageState('p1').tapes.length, 1);
  assert.equal(restored.getPageState('p1').texts[0].variant, 'sticky');
  assert.equal(restored.getPageState('p1').texts[0].bgColor, '#FEF3C7');
});

test('PageAnnotationStore supports Precision Eraser splitting and GoodNotes Elements CRUD with Undo/Redo & persistence', () => {
  const store = new PageAnnotationStore();
  store.setActivePage('p1');

  // Draw a 200px horizontal pen stroke
  store.beginStrokeXY(40, 120, {
    tool: 'pen',
    color: '#111111',
    lineWidth: 2.6,
    opacity: 1,
    pointerType: 'pen',
    startedAt: 1,
  });
  store.appendXY(240, 120, false);
  store.endStroke();
  assert.equal(store.getPageStrokeCount('p1'), 1);

  // Precision erase through the middle -> splits into 2 strokes!
  const split = store.erasePrecisionAt(140, 120, 14, false);
  assert.equal(split.removedStrokes.length, 1);
  assert.equal(split.addedStrokes.length, 2);
  store.commitPrecisionEraseBatch(split.removedStrokes, split.addedStrokes, split.removedShapes, split.removedTapes);
  assert.equal(store.getPageStrokeCount('p1'), 2);

  // Undo merges back to the original 1 stroke; Redo splits into 2 again!
  assert.equal(store.undo(), true);
  assert.equal(store.getPageStrokeCount('p1'), 1);
  assert.equal(store.redo(), true);
  assert.equal(store.getPageStrokeCount('p1'), 2);

  // GoodNotes Elements CRUD + Undo/Redo + Serialization round-trip
  const star = store.addElement('stamp-star', 80, 180, 56, 56, '#DC2626');
  const axes = store.addElement('diagram-axes', 200, 200, 170, 170, '#1D4ED8');
  assert.equal(store.getPageState('p1').elements.length, 2);

  store.updateElement(star.id, { x: 110, width: 72 });
  assert.equal(store.getPageState('p1').elements[0].x, 110);
  assert.equal(store.undo(), true);
  assert.equal(store.getPageState('p1').elements[0].x, 80);

  assert.equal(store.deleteElement(axes.id), true);
  assert.equal(store.getPageState('p1').elements.length, 1);
  assert.equal(store.undo(), true);
  assert.equal(store.getPageState('p1').elements.length, 2);

  const saved = store.exportSerialized();
  const restored = new PageAnnotationStore();
  restored.importSerialized(saved);
  assert.equal(restored.getPageState('p1').elements.length, 2);
  assert.equal(restored.getPageState('p1').elements[1].kind, 'diagram-axes');
});

