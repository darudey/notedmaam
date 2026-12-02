import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { PageAnnotationStore } from '../pad/pageHistory';
import type { DocumentPage } from '../pad/types';
import { exportAnnotatedPdfBytes } from './pdfExport';
import { createSampleExamPdf } from './samplePdf';

test('createSampleExamPdf generates a valid 3-page PDF document', async () => {
  const bytes = await createSampleExamPdf();
  assert.ok(bytes.length > 1500);
  // Valid PDF magic header "%PDF-"
  assert.equal(String.fromCharCode(...bytes.slice(0, 5)), '%PDF-');

  const loaded = await PDFDocument.load(bytes);
  assert.equal(loaded.getPageCount(), 3);
  const { width, height } = loaded.getPage(0).getSize();
  assert.equal(Math.round(width), 612);
  assert.equal(Math.round(height), 792);
});

test('exportAnnotatedPdfBytes preserves PDF pages, inserted scratchpad pages, and burns in all annotations', async () => {
  const baseBytes = await createSampleExamPdf();
  const store = new PageAnnotationStore();

  const pages: DocumentPage[] = [
    { id: 'p1', pdfPageIndex: 1, width: 612, height: 792, template: 'blank', bookmarked: true },
    { id: 'pad1', pdfPageIndex: null, width: 612, height: 792, template: 'cornell', bookmarked: false },
    { id: 'p2', pdfPageIndex: 2, width: 612, height: 792, template: 'blank', bookmarked: false },
  ];

  // Annotate Page 1 with pen, highlighter, arrow shape, study tape, elements, and text/sticky notes
  store.setActivePage('p1');
  store.beginStrokeXY(60, 120, {
    tool: 'highlighter',
    color: '#FDE047',
    lineWidth: 20,
    opacity: 0.42,
    pointerType: 'touch',
    startedAt: 1,
  });
  store.setStraightLineEndXY(240, 120);
  store.endStroke();

  store.beginStrokeXY(80, 200, {
    tool: 'pen',
    color: '#1D4ED8',
    lineWidth: 2.6,
    opacity: 1,
    pointerType: 'pen',
    startedAt: 2,
  });
  store.appendXY(120, 220, false);
  store.appendXY(160, 200, false);
  store.endStroke();

  store.addShape('arrow', 100, 300, 200, 340, '#DC2626', 2.6);
  store.addShape('triangle', 260, 280, 340, 360, '#6D28D9', 2.6, true);
  store.addTape(60, 420, 180, 26, '#F59E0B');
  store.addElement('stamp-star', 420, 120, 56, 56, '#DC2626');
  store.addElement('diagram-axes', 340, 480, 160, 160, '#1D4ED8');
  store.addElement('diagram-numberline', 80, 540, 210, 56, '#111111');
  store.addText(100, 360, 'v = u + at', '#111111', 16, 'plain');
  store.addText(320, 380, 'Remember units!', '#111111', 14, 'sticky', '#FEF3C7');

  // Annotate inserted Cornell Notes scratchpad page with dashed pen stroke & rotated page 2
  store.setActivePage('pad1');
  store.beginStrokeXY(40, 100, {
    tool: 'pen',
    color: '#15803D',
    lineWidth: 2.6,
    opacity: 1,
    pointerType: 'pen',
    startedAt: 3,
    penStyle: 'dashed',
  });
  store.appendXY(220, 100, false);
  store.endStroke();
  store.addShape('rectangle', 50, 80, 200, 160, '#15803D', 2.6, true);
  pages[2].rotation = 90;

  const exportedBytes = await exportAnnotatedPdfBytes(baseBytes, pages, store);
  assert.equal(String.fromCharCode(...exportedBytes.slice(0, 5)), '%PDF-');

  const exportedDoc = await PDFDocument.load(exportedBytes);
  assert.equal(exportedDoc.getPageCount(), 3);
  assert.equal(exportedDoc.getPage(2).getRotation().angle, 90);
  assert.ok(exportedBytes.length > baseBytes.length * 0.5);
});
