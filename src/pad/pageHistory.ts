import {
  hitTestShape,
  hitTestStroke,
  hitTestTape,
  scaleStroke,
  shouldAcceptXY,
  smoothTouchCoordinate,
  splitStrokeByEraser,
  strokeIntersectsLasso,
  translateStroke,
} from './geometry';
import {
  deserializeStroke,
  serializeStroke,
  type SerializedPageAnnotations,
} from './persistence';
import {
  DEFAULT_PEN_CONFIG,
  type ElementAnnotation,
  type ElementKind,
  type PenStyle,
  type PointerInputType,
  type ShapeAnnotation,
  type ShapeKind,
  type Stroke,
  type StudyTapeAnnotation,
  type TextAnnotation,
  type TextVariant,
} from './types';

const INITIAL_STROKE_CAPACITY_POINTS = 32;
const MAX_UNDO_STEPS_PER_PAGE = 80;

export interface PageState {
  strokes: Stroke[];
  shapes: ShapeAnnotation[];
  texts: TextAnnotation[];
  tapes: StudyTapeAnnotation[];
  elements: ElementAnnotation[];
  undoStack: PageCommand[];
  redoStack: PageCommand[];
}

export type PageCommand =
  | { type: 'add-stroke'; stroke: Stroke }
  | { type: 'add-shape'; shape: ShapeAnnotation }
  | { type: 'add-tape'; tape: StudyTapeAnnotation }
  | { type: 'toggle-tape'; id: number; prevRevealed: boolean; nextRevealed: boolean }
  | { type: 'set-all-tapes-revealed'; changes: Array<{ id: number; prevRevealed: boolean; nextRevealed: boolean }> }
  | { type: 'erase-batch'; strokes: Stroke[]; shapes: ShapeAnnotation[]; tapes: StudyTapeAnnotation[] }
  | {
      type: 'precision-erase-batch';
      removedStrokes: Stroke[];
      addedStrokes: Stroke[];
      removedShapes: ShapeAnnotation[];
      removedTapes: StudyTapeAnnotation[];
    }
  | { type: 'move-strokes'; strokeIds: number[]; dx: number; dy: number }
  | { type: 'scale-strokes'; strokeIds: number[]; factor: number; cx: number; cy: number }
  | { type: 'recolor-strokes'; changes: Array<{ id: number; prevColor: string; nextColor: string }> }
  | { type: 'duplicate-strokes'; strokes: Stroke[] }
  | { type: 'delete-strokes'; strokes: Stroke[] }
  | {
      type: 'clear-page';
      strokes: Stroke[];
      shapes: ShapeAnnotation[];
      texts: TextAnnotation[];
      tapes: StudyTapeAnnotation[];
      elements: ElementAnnotation[];
    }
  | { type: 'add-text'; text: TextAnnotation }
  | { type: 'update-text'; id: number; prev: TextAnnotation; next: TextAnnotation }
  | { type: 'delete-text'; text: TextAnnotation }
  | { type: 'add-element'; element: ElementAnnotation }
  | { type: 'update-element'; id: number; prev: ElementAnnotation; next: ElementAnnotation }
  | { type: 'delete-element'; element: ElementAnnotation };

/**
 * Multi-page GoodNotes annotation store with packed Float32Array strokes,
 * full multi-step per-page Undo/Redo, Study Tape, Pen Styles, Shapes (with Fill & Triangle),
 * Lasso move/scale/recolor/duplicate/delete, Text & Sticky Notes, and serialization for auto-save.
 */
export class PageAnnotationStore {
  private readonly pages = new Map<string, PageState>();
  private activePageId = '';
  private activeStroke: Stroke | null = null;
  private nextId = 1;
  private readonly minPointDistance: number;

  constructor(minPointDistance = DEFAULT_PEN_CONFIG.minPointDistance) {
    this.minPointDistance = minPointDistance;
  }

  public ensurePage(pageId: string): PageState {
    let state = this.pages.get(pageId);
    if (!state) {
      state = {
        strokes: [],
        shapes: [],
        texts: [],
        tapes: [],
        elements: [],
        undoStack: [],
        redoStack: [],
      };
      this.pages.set(pageId, state);
    }
    return state;
  }

  public setActivePage(pageId: string): void {
    if (this.activeStroke) {
      this.endStroke();
    }
    this.activePageId = pageId;
    this.ensurePage(pageId);
  }

  public getActivePageId(): string {
    return this.activePageId;
  }

  public getPageState(pageId = this.activePageId): PageState {
    return this.ensurePage(pageId);
  }

  public getActiveStroke(): Stroke | null {
    return this.activeStroke;
  }

  public isWriting(): boolean {
    return this.activeStroke !== null;
  }

  public getPageStrokeCount(pageId = this.activePageId): number {
    const page = this.ensurePage(pageId);
    const activeCount = pageId === this.activePageId && this.activeStroke ? 1 : 0;
    return page.strokes.length + activeCount;
  }

  public getPagePointCount(pageId = this.activePageId): number {
    const page = this.ensurePage(pageId);
    let total = 0;
    for (let i = 0; i < page.strokes.length; i++) {
      total += page.strokes[i].pointCount;
    }
    if (pageId === this.activePageId && this.activeStroke) {
      total += this.activeStroke.pointCount;
    }
    return total;
  }

  public hasAnnotations(pageId = this.activePageId): boolean {
    const page = this.ensurePage(pageId);
    return (
      page.strokes.length > 0 ||
      page.shapes.length > 0 ||
      page.texts.length > 0 ||
      page.tapes.length > 0 ||
      page.elements.length > 0 ||
      (pageId === this.activePageId && this.activeStroke !== null)
    );
  }

  public canUndo(pageId = this.activePageId): boolean {
    return this.ensurePage(pageId).undoStack.length > 0;
  }

  public canRedo(pageId = this.activePageId): boolean {
    return this.ensurePage(pageId).redoStack.length > 0;
  }

  public duplicatePageAnnotations(sourcePageId: string, targetPageId: string): void {
    const src = this.ensurePage(sourcePageId);
    const dst = this.ensurePage(targetPageId);
    dst.strokes = src.strokes.map((s) => ({
      ...s,
      id: this.nextId++,
      coords: s.coords.slice(),
    }));
    dst.shapes = src.shapes.map((sh) => ({
      ...sh,
      id: this.nextId++,
    }));
    dst.texts = src.texts.map((t) => ({
      ...t,
      id: this.nextId++,
    }));
    dst.tapes = src.tapes.map((tp) => ({
      ...tp,
      id: this.nextId++,
    }));
    dst.elements = src.elements.map((el) => ({
      ...el,
      id: this.nextId++,
    }));
    dst.undoStack = [];
    dst.redoStack = [];
  }

  public deletePage(pageId: string): void {
    if (pageId === this.activePageId && this.activeStroke) {
      this.activeStroke = null;
    }
    this.pages.delete(pageId);
  }

  public beginStrokeXY(
    x: number,
    y: number,
    options: {
      tool: 'pen' | 'highlighter';
      color: string;
      lineWidth: number;
      opacity: number;
      pointerType: PointerInputType;
      startedAt: number;
      penStyle?: PenStyle;
    }
  ): Stroke {
    if (this.activeStroke) {
      this.endStroke();
    }

    const coords = new Float32Array(INITIAL_STROKE_CAPACITY_POINTS * 2);
    coords[0] = x;
    coords[1] = y;

    const stroke: Stroke = {
      id: this.nextId++,
      tool: options.tool,
      pointerType: options.pointerType,
      lineWidth: options.lineWidth,
      color: options.color,
      opacity: options.opacity,
      startedAt: options.startedAt,
      penStyle: options.penStyle,
      coords,
      pointCount: 1,
    };

    this.activeStroke = stroke;
    return stroke;
  }

  public appendXY(rawX: number, rawY: number, applySmoothing = true): boolean {
    const active = this.activeStroke;
    if (!active) {
      return false;
    }

    const count = active.pointCount;
    const lastOffset = (count - 1) * 2;
    const lastX = active.coords[lastOffset];
    const lastY = active.coords[lastOffset + 1];

    if (!shouldAcceptXY(lastX, lastY, rawX, rawY, this.minPointDistance)) {
      return false;
    }

    let nextX = rawX;
    let nextY = rawY;
    if (applySmoothing && active.pointerType === 'touch') {
      const smoothed = smoothTouchCoordinate(lastX, lastY, rawX, rawY, active.pointerType);
      nextX = smoothed.x;
      nextY = smoothed.y;
    }

    const neededFloats = (count + 1) * 2;
    if (neededFloats > active.coords.length) {
      const grown = new Float32Array(active.coords.length * 2);
      grown.set(active.coords);
      active.coords = grown;
    }

    const writeOffset = count * 2;
    active.coords[writeOffset] = nextX;
    active.coords[writeOffset + 1] = nextY;
    active.pointCount = count + 1;
    return true;
  }

  /**
   * Straight-line highlighter mode: snaps the active stroke to a clean 2-point
   * horizontal or free-angle straight segment (GoodNotes PDF highlight feel).
   */
  public setStraightLineEndXY(endX: number, endY: number, snapHorizontalThresholdDeg = 8): void {
    const active = this.activeStroke;
    if (!active) {
      return;
    }
    const startX = active.coords[0];
    const startY = active.coords[1];
    let targetY = endY;

    const dx = Math.abs(endX - startX);
    const dy = Math.abs(endY - startY);
    if (dx > 12 && (Math.atan2(dy, dx) * 180) / Math.PI <= snapHorizontalThresholdDeg) {
      targetY = startY;
    }

    active.coords[2] = endX;
    active.coords[3] = targetY;
    active.pointCount = 2;
  }

  public discardActiveStroke(): boolean {
    if (!this.activeStroke) {
      return false;
    }
    this.activeStroke = null;
    return true;
  }

  public endStroke(): Stroke | null {
    const active = this.activeStroke;
    if (!active) {
      return null;
    }
    this.activeStroke = null;
    if (active.pointCount <= 0) {
      return null;
    }

    const exactLength = active.pointCount * 2;
    if (active.coords.length > exactLength) {
      active.coords = active.coords.slice(0, exactLength);
    }

    const page = this.ensurePage(this.activePageId);
    page.strokes.push(active);
    this.pushUndo(page, { type: 'add-stroke', stroke: active });
    return active;
  }

  public addShape(
    kind: ShapeKind,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    color: string,
    lineWidth: number,
    filled = false
  ): ShapeAnnotation {
    const page = this.ensurePage(this.activePageId);
    const shape: ShapeAnnotation = {
      id: this.nextId++,
      kind,
      x1,
      y1,
      x2,
      y2,
      color,
      lineWidth,
      filled,
    };
    page.shapes.push(shape);
    this.pushUndo(page, { type: 'add-shape', shape });
    return shape;
  }

  public addTape(
    x: number,
    y: number,
    width: number,
    height: number,
    color: string
  ): StudyTapeAnnotation {
    const page = this.ensurePage(this.activePageId);
    const tape: StudyTapeAnnotation = {
      id: this.nextId++,
      x,
      y,
      width: Math.max(16, width),
      height: Math.max(12, height),
      color,
      revealed: false,
    };
    page.tapes.push(tape);
    this.pushUndo(page, { type: 'add-tape', tape });
    return tape;
  }

  public findTapeAt(x: number, y: number): StudyTapeAnnotation | null {
    const page = this.ensurePage(this.activePageId);
    for (let i = page.tapes.length - 1; i >= 0; i--) {
      if (hitTestTape(page.tapes[i], x, y, 4)) {
        return page.tapes[i];
      }
    }
    return null;
  }

  public toggleTapeRevealed(id: number): boolean {
    const page = this.ensurePage(this.activePageId);
    const tape = page.tapes.find((t) => t.id === id);
    if (!tape) return false;
    const prevRevealed = tape.revealed;
    tape.revealed = !prevRevealed;
    this.pushUndo(page, {
      type: 'toggle-tape',
      id,
      prevRevealed,
      nextRevealed: tape.revealed,
    });
    return true;
  }

  public setAllTapesRevealed(revealed: boolean): boolean {
    const page = this.ensurePage(this.activePageId);
    const changes: Array<{ id: number; prevRevealed: boolean; nextRevealed: boolean }> = [];
    for (const tape of page.tapes) {
      if (tape.revealed !== revealed) {
        changes.push({ id: tape.id, prevRevealed: tape.revealed, nextRevealed: revealed });
        tape.revealed = revealed;
      }
    }
    if (changes.length === 0) return false;
    this.pushUndo(page, { type: 'set-all-tapes-revealed', changes });
    return true;
  }

  public getTapeStats(pageId = this.activePageId): { total: number; revealed: number } {
    const page = this.ensurePage(pageId);
    let revealed = 0;
    for (let i = 0; i < page.tapes.length; i++) {
      if (page.tapes[i].revealed) revealed++;
    }
    return { total: page.tapes.length, revealed };
  }

  /**
   * Erases strokes (and shapes + study tapes unless highlighterOnly is enabled) at (x, y).
   */
  public eraseAt(
    x: number,
    y: number,
    radius: number,
    highlighterOnly: boolean
  ): { strokes: Stroke[]; shapes: ShapeAnnotation[]; tapes: StudyTapeAnnotation[] } {
    const page = this.ensurePage(this.activePageId);
    const removedStrokes: Stroke[] = [];
    const removedShapes: ShapeAnnotation[] = [];
    const removedTapes: StudyTapeAnnotation[] = [];

    for (let i = page.strokes.length - 1; i >= 0; i--) {
      const s = page.strokes[i];
      if (highlighterOnly && s.tool !== 'highlighter') {
        continue;
      }
      if (hitTestStroke(s, x, y, radius)) {
        removedStrokes.push(s);
        page.strokes.splice(i, 1);
      }
    }

    if (!highlighterOnly) {
      for (let i = page.shapes.length - 1; i >= 0; i--) {
        const sh = page.shapes[i];
        if (hitTestShape(sh, x, y, radius)) {
          removedShapes.push(sh);
          page.shapes.splice(i, 1);
        }
      }
      for (let i = page.tapes.length - 1; i >= 0; i--) {
        const tp = page.tapes[i];
        if (hitTestTape(tp, x, y, radius * 0.5)) {
          removedTapes.push(tp);
          page.tapes.splice(i, 1);
        }
      }
    }

    return { strokes: removedStrokes, shapes: removedShapes, tapes: removedTapes };
  }

  public commitEraseBatch(
    strokes: Stroke[],
    shapes: ShapeAnnotation[],
    tapes: StudyTapeAnnotation[] = []
  ): void {
    if (strokes.length === 0 && shapes.length === 0 && tapes.length === 0) {
      return;
    }
    const page = this.ensurePage(this.activePageId);
    this.pushUndo(page, { type: 'erase-batch', strokes, shapes, tapes });
  }

  /**
   * GoodNotes Precision Eraser: slices touched strokes around (x, y) into sub-strokes
   * instead of deleting the entire stroke.
   */
  public erasePrecisionAt(
    x: number,
    y: number,
    radius: number,
    highlighterOnly: boolean
  ): {
    removedStrokes: Stroke[];
    addedStrokes: Stroke[];
    removedShapes: ShapeAnnotation[];
    removedTapes: StudyTapeAnnotation[];
  } {
    const page = this.ensurePage(this.activePageId);
    const removedStrokes: Stroke[] = [];
    const addedStrokes: Stroke[] = [];
    const removedShapes: ShapeAnnotation[] = [];
    const removedTapes: StudyTapeAnnotation[] = [];

    const nextStrokes: Stroke[] = [];
    for (let i = 0; i < page.strokes.length; i++) {
      const s = page.strokes[i];
      if (highlighterOnly && s.tool !== 'highlighter') {
        nextStrokes.push(s);
        continue;
      }
      const res = splitStrokeByEraser(s, x, y, radius, () => this.nextId++);
      if (res.hit) {
        removedStrokes.push(s);
        for (const sub of res.replacementStrokes) {
          addedStrokes.push(sub);
          nextStrokes.push(sub);
        }
      } else {
        nextStrokes.push(s);
      }
    }

    if (removedStrokes.length > 0) {
      page.strokes = nextStrokes;
    }

    if (!highlighterOnly) {
      for (let i = page.shapes.length - 1; i >= 0; i--) {
        const sh = page.shapes[i];
        if (hitTestShape(sh, x, y, radius)) {
          removedShapes.push(sh);
          page.shapes.splice(i, 1);
        }
      }
      for (let i = page.tapes.length - 1; i >= 0; i--) {
        const tp = page.tapes[i];
        if (hitTestTape(tp, x, y, radius * 0.5)) {
          removedTapes.push(tp);
          page.tapes.splice(i, 1);
        }
      }
    }

    return { removedStrokes, addedStrokes, removedShapes, removedTapes };
  }

  public commitPrecisionEraseBatch(
    removedStrokes: Stroke[],
    addedStrokes: Stroke[],
    removedShapes: ShapeAnnotation[],
    removedTapes: StudyTapeAnnotation[] = []
  ): void {
    if (
      removedStrokes.length === 0 &&
      addedStrokes.length === 0 &&
      removedShapes.length === 0 &&
      removedTapes.length === 0
    ) {
      return;
    }
    const page = this.ensurePage(this.activePageId);
    this.pushUndo(page, {
      type: 'precision-erase-batch',
      removedStrokes,
      addedStrokes,
      removedShapes,
      removedTapes,
    });
  }

  public selectStrokesByLasso(lassoCoords: Float32Array, lassoCount: number): number[] {
    const page = this.ensurePage(this.activePageId);
    const ids: number[] = [];
    for (let i = 0; i < page.strokes.length; i++) {
      if (strokeIntersectsLasso(page.strokes[i], lassoCoords, lassoCount)) {
        ids.push(page.strokes[i].id);
      }
    }
    return ids;
  }

  public getStrokesByIds(ids: readonly number[], pageId = this.activePageId): Stroke[] {
    if (ids.length === 0) return [];
    const idSet = new Set(ids);
    return this.ensurePage(pageId).strokes.filter((s) => idSet.has(s.id));
  }

  public translateStrokesLive(strokeIds: readonly number[], dx: number, dy: number): void {
    if (strokeIds.length === 0 || (dx === 0 && dy === 0)) return;
    const idSet = new Set(strokeIds);
    const page = this.ensurePage(this.activePageId);
    for (let i = 0; i < page.strokes.length; i++) {
      if (idSet.has(page.strokes[i].id)) {
        translateStroke(page.strokes[i], dx, dy);
      }
    }
  }

  public commitMoveStrokes(strokeIds: readonly number[], totalDx: number, totalDy: number): void {
    if (strokeIds.length === 0 || (Math.abs(totalDx) < 0.1 && Math.abs(totalDy) < 0.1)) {
      return;
    }
    const page = this.ensurePage(this.activePageId);
    this.pushUndo(page, {
      type: 'move-strokes',
      strokeIds: [...strokeIds],
      dx: totalDx,
      dy: totalDy,
    });
  }

  public scaleStrokes(
    strokeIds: readonly number[],
    factor: number,
    cx: number,
    cy: number
  ): boolean {
    if (strokeIds.length === 0 || !Number.isFinite(factor) || factor <= 0.1 || factor === 1) {
      return false;
    }
    const idSet = new Set(strokeIds);
    const page = this.ensurePage(this.activePageId);
    let touched = false;
    for (let i = 0; i < page.strokes.length; i++) {
      if (idSet.has(page.strokes[i].id)) {
        scaleStroke(page.strokes[i], factor, cx, cy);
        touched = true;
      }
    }
    if (!touched) return false;
    this.pushUndo(page, {
      type: 'scale-strokes',
      strokeIds: [...strokeIds],
      factor,
      cx,
      cy,
    });
    return true;
  }

  public recolorStrokes(strokeIds: readonly number[], nextColor: string): boolean {
    if (strokeIds.length === 0) return false;
    const idSet = new Set(strokeIds);
    const page = this.ensurePage(this.activePageId);
    const changes: Array<{ id: number; prevColor: string; nextColor: string }> = [];

    for (let i = 0; i < page.strokes.length; i++) {
      const s = page.strokes[i];
      if (idSet.has(s.id) && s.color !== nextColor) {
        changes.push({ id: s.id, prevColor: s.color, nextColor });
        s.color = nextColor;
      }
    }

    if (changes.length === 0) return false;
    this.pushUndo(page, { type: 'recolor-strokes', changes });
    return true;
  }

  public duplicateStrokes(strokeIds: readonly number[], offsetX = 18, offsetY = 18): number[] {
    if (strokeIds.length === 0) return [];
    const idSet = new Set(strokeIds);
    const page = this.ensurePage(this.activePageId);
    const clones: Stroke[] = [];

    for (let i = 0; i < page.strokes.length; i++) {
      const s = page.strokes[i];
      if (idSet.has(s.id)) {
        const clone: Stroke = {
          ...s,
          id: this.nextId++,
          coords: s.coords.slice(),
        };
        translateStroke(clone, offsetX, offsetY);
        clones.push(clone);
      }
    }

    if (clones.length === 0) return [];
    page.strokes.push(...clones);
    this.pushUndo(page, { type: 'duplicate-strokes', strokes: clones });
    return clones.map((c) => c.id);
  }

  public deleteStrokes(strokeIds: readonly number[]): boolean {
    if (strokeIds.length === 0) return false;
    const idSet = new Set(strokeIds);
    const page = this.ensurePage(this.activePageId);
    const removed: Stroke[] = [];

    for (let i = page.strokes.length - 1; i >= 0; i--) {
      if (idSet.has(page.strokes[i].id)) {
        removed.push(page.strokes[i]);
        page.strokes.splice(i, 1);
      }
    }

    if (removed.length === 0) return false;
    this.pushUndo(page, { type: 'delete-strokes', strokes: removed });
    return true;
  }

  public addText(
    x: number,
    y: number,
    text: string,
    color: string,
    fontSize: number,
    variant: TextVariant = 'plain',
    bgColor?: string
  ): TextAnnotation {
    const page = this.ensurePage(this.activePageId);
    const item: TextAnnotation = {
      id: this.nextId++,
      x,
      y,
      text,
      color,
      fontSize,
      variant,
      bgColor: variant === 'sticky' ? bgColor ?? '#FEF3C7' : undefined,
      collapsed: false,
    };
    page.texts.push(item);
    this.pushUndo(page, { type: 'add-text', text: { ...item } });
    return item;
  }

  public updateText(id: number, patch: Partial<Omit<TextAnnotation, 'id'>>): TextAnnotation | null {
    const page = this.ensurePage(this.activePageId);
    const existing = page.texts.find((t) => t.id === id);
    if (!existing) return null;

    const prev = { ...existing };
    Object.assign(existing, patch);
    const next = { ...existing };

    if (
      prev.text !== next.text ||
      prev.x !== next.x ||
      prev.y !== next.y ||
      prev.color !== next.color ||
      prev.fontSize !== next.fontSize ||
      prev.bgColor !== next.bgColor ||
      prev.collapsed !== next.collapsed
    ) {
      this.pushUndo(page, { type: 'update-text', id, prev, next });
    }
    return existing;
  }

  public deleteText(id: number): boolean {
    const page = this.ensurePage(this.activePageId);
    const idx = page.texts.findIndex((t) => t.id === id);
    if (idx < 0) return false;
    const [removed] = page.texts.splice(idx, 1);
    this.pushUndo(page, { type: 'delete-text', text: { ...removed } });
    return true;
  }

  public addElement(
    kind: ElementKind,
    x: number,
    y: number,
    width: number,
    height: number,
    color: string,
    imageDataUrl?: string
  ): ElementAnnotation {
    const page = this.ensurePage(this.activePageId);
    const element: ElementAnnotation = {
      id: this.nextId++,
      kind,
      x,
      y,
      width: Math.max(24, width),
      height: Math.max(24, height),
      color,
      imageDataUrl,
    };
    page.elements.push(element);
    this.pushUndo(page, { type: 'add-element', element: { ...element } });
    return element;
  }

  public updateElement(
    id: number,
    patch: Partial<Omit<ElementAnnotation, 'id' | 'kind'>>
  ): ElementAnnotation | null {
    const page = this.ensurePage(this.activePageId);
    const existing = page.elements.find((el) => el.id === id);
    if (!existing) return null;

    const prev = { ...existing };
    Object.assign(existing, patch);
    const next = { ...existing };

    if (
      prev.x !== next.x ||
      prev.y !== next.y ||
      prev.width !== next.width ||
      prev.height !== next.height ||
      prev.color !== next.color
    ) {
      this.pushUndo(page, { type: 'update-element', id, prev, next });
    }
    return existing;
  }

  public deleteElement(id: number): boolean {
    const page = this.ensurePage(this.activePageId);
    const idx = page.elements.findIndex((el) => el.id === id);
    if (idx < 0) return false;
    const [removed] = page.elements.splice(idx, 1);
    this.pushUndo(page, { type: 'delete-element', element: { ...removed } });
    return true;
  }

  public clearActivePage(): boolean {
    if (this.activeStroke) {
      this.endStroke();
    }
    const page = this.ensurePage(this.activePageId);
    if (
      page.strokes.length === 0 &&
      page.shapes.length === 0 &&
      page.texts.length === 0 &&
      page.tapes.length === 0 &&
      page.elements.length === 0
    ) {
      return false;
    }

    const prevStrokes = page.strokes;
    const prevShapes = page.shapes;
    const prevTexts = page.texts;
    const prevTapes = page.tapes;
    const prevElements = page.elements;
    page.strokes = [];
    page.shapes = [];
    page.texts = [];
    page.tapes = [];
    page.elements = [];

    this.pushUndo(page, {
      type: 'clear-page',
      strokes: prevStrokes,
      shapes: prevShapes,
      texts: prevTexts,
      tapes: prevTapes,
      elements: prevElements,
    });
    return true;
  }

  public undo(): boolean {
    if (this.activeStroke) {
      this.endStroke();
    }
    const page = this.ensurePage(this.activePageId);
    const cmd = page.undoStack.pop();
    if (!cmd) return false;

    this.applyCommandInverse(page, cmd);
    page.redoStack.push(cmd);
    return true;
  }

  public redo(): boolean {
    if (this.activeStroke) {
      this.endStroke();
    }
    const page = this.ensurePage(this.activePageId);
    const cmd = page.redoStack.pop();
    if (!cmd) return false;

    this.applyCommandForward(page, cmd);
    page.undoStack.push(cmd);
    return true;
  }

  /**
   * Exports all page annotations to compact JSON-friendly structures for debounced auto-save.
   */
  public exportSerialized(): Record<string, SerializedPageAnnotations> {
    const result: Record<string, SerializedPageAnnotations> = {};
    for (const [pageId, state] of this.pages.entries()) {
      if (
        state.strokes.length === 0 &&
        state.shapes.length === 0 &&
        state.texts.length === 0 &&
        state.tapes.length === 0 &&
        state.elements.length === 0
      ) {
        continue;
      }
      result[pageId] = {
        strokes: state.strokes.map(serializeStroke),
        shapes: state.shapes.map((sh) => ({ ...sh })),
        texts: state.texts.map((t) => ({ ...t })),
        tapes: state.tapes.map((tp) => ({ ...tp })),
        elements: state.elements.map((el) => ({ ...el })),
      };
    }
    return result;
  }

  /**
   * Restores serialized annotations (from auto-save) and advances nextId safely past restored IDs.
   */
  public importSerialized(serialized: Record<string, SerializedPageAnnotations>): void {
    this.activeStroke = null;
    this.pages.clear();
    let maxId = this.nextId;

    for (const [pageId, raw] of Object.entries(serialized)) {
      const strokes = Array.isArray(raw.strokes) ? raw.strokes.map(deserializeStroke) : [];
      const shapes = Array.isArray(raw.shapes) ? raw.shapes.map((sh) => ({ ...sh })) : [];
      const texts = Array.isArray(raw.texts) ? raw.texts.map((t) => ({ ...t })) : [];
      const tapes = Array.isArray(raw.tapes) ? raw.tapes.map((tp) => ({ ...tp })) : [];
      const elements = Array.isArray(raw.elements) ? raw.elements.map((el) => ({ ...el })) : [];

      for (const s of strokes) if (s.id >= maxId) maxId = s.id + 1;
      for (const sh of shapes) if (sh.id >= maxId) maxId = sh.id + 1;
      for (const t of texts) if (t.id >= maxId) maxId = t.id + 1;
      for (const tp of tapes) if (tp.id >= maxId) maxId = tp.id + 1;
      for (const el of elements) if (el.id >= maxId) maxId = el.id + 1;

      this.pages.set(pageId, {
        strokes,
        shapes,
        texts,
        tapes,
        elements,
        undoStack: [],
        redoStack: [],
      });
    }
    this.nextId = maxId;
  }

  public dispose(): void {
    this.activeStroke = null;
    this.pages.clear();
  }

  private pushUndo(page: PageState, cmd: PageCommand): void {
    page.undoStack.push(cmd);
    if (page.undoStack.length > MAX_UNDO_STEPS_PER_PAGE) {
      page.undoStack.shift();
    }
    page.redoStack.length = 0;
  }

  private applyCommandInverse(page: PageState, cmd: PageCommand): void {
    switch (cmd.type) {
      case 'add-stroke':
        page.strokes = page.strokes.filter((s) => s.id !== cmd.stroke.id);
        break;
      case 'add-shape':
        page.shapes = page.shapes.filter((sh) => sh.id !== cmd.shape.id);
        break;
      case 'add-tape':
        page.tapes = page.tapes.filter((tp) => tp.id !== cmd.tape.id);
        break;
      case 'toggle-tape': {
        const tp = page.tapes.find((item) => item.id === cmd.id);
        if (tp) tp.revealed = cmd.prevRevealed;
        break;
      }
      case 'set-all-tapes-revealed': {
        const map = new Map(cmd.changes.map((c) => [c.id, c.prevRevealed]));
        for (const tp of page.tapes) {
          const val = map.get(tp.id);
          if (val !== undefined) tp.revealed = val;
        }
        break;
      }
      case 'erase-batch':
        page.strokes.push(...cmd.strokes);
        page.shapes.push(...cmd.shapes);
        page.tapes.push(...cmd.tapes);
        break;
      case 'precision-erase-batch': {
        const addedIds = new Set(cmd.addedStrokes.map((s) => s.id));
        page.strokes = page.strokes.filter((s) => !addedIds.has(s.id));
        page.strokes.push(...cmd.removedStrokes);
        page.shapes.push(...cmd.removedShapes);
        page.tapes.push(...cmd.removedTapes);
        break;
      }
      case 'move-strokes': {
        const idSet = new Set(cmd.strokeIds);
        for (const s of page.strokes) {
          if (idSet.has(s.id)) translateStroke(s, -cmd.dx, -cmd.dy);
        }
        break;
      }
      case 'scale-strokes': {
        const idSet = new Set(cmd.strokeIds);
        const inv = 1 / cmd.factor;
        for (const s of page.strokes) {
          if (idSet.has(s.id)) scaleStroke(s, inv, cmd.cx, cmd.cy);
        }
        break;
      }
      case 'recolor-strokes': {
        const map = new Map(cmd.changes.map((c) => [c.id, c.prevColor]));
        for (const s of page.strokes) {
          const c = map.get(s.id);
          if (c !== undefined) s.color = c;
        }
        break;
      }
      case 'duplicate-strokes': {
        const idSet = new Set(cmd.strokes.map((s) => s.id));
        page.strokes = page.strokes.filter((s) => !idSet.has(s.id));
        break;
      }
      case 'delete-strokes':
        page.strokes.push(...cmd.strokes);
        break;
      case 'clear-page':
        page.strokes = [...cmd.strokes];
        page.shapes = [...cmd.shapes];
        page.texts = cmd.texts.map((t) => ({ ...t }));
        page.tapes = cmd.tapes.map((tp) => ({ ...tp }));
        page.elements = cmd.elements.map((el) => ({ ...el }));
        break;
      case 'add-text':
        page.texts = page.texts.filter((t) => t.id !== cmd.text.id);
        break;
      case 'update-text': {
        const t = page.texts.find((item) => item.id === cmd.id);
        if (t) Object.assign(t, cmd.prev);
        break;
      }
      case 'delete-text':
        page.texts.push({ ...cmd.text });
        break;
      case 'add-element':
        page.elements = page.elements.filter((el) => el.id !== cmd.element.id);
        break;
      case 'update-element': {
        const el = page.elements.find((item) => item.id === cmd.id);
        if (el) Object.assign(el, cmd.prev);
        break;
      }
      case 'delete-element':
        page.elements.push({ ...cmd.element });
        break;
    }
  }

  private applyCommandForward(page: PageState, cmd: PageCommand): void {
    switch (cmd.type) {
      case 'add-stroke':
        page.strokes.push(cmd.stroke);
        break;
      case 'add-shape':
        page.shapes.push(cmd.shape);
        break;
      case 'add-tape':
        page.tapes.push(cmd.tape);
        break;
      case 'toggle-tape': {
        const tp = page.tapes.find((item) => item.id === cmd.id);
        if (tp) tp.revealed = cmd.nextRevealed;
        break;
      }
      case 'set-all-tapes-revealed': {
        const map = new Map(cmd.changes.map((c) => [c.id, c.nextRevealed]));
        for (const tp of page.tapes) {
          const val = map.get(tp.id);
          if (val !== undefined) tp.revealed = val;
        }
        break;
      }
      case 'erase-batch': {
        const strokeIds = new Set(cmd.strokes.map((s) => s.id));
        const shapeIds = new Set(cmd.shapes.map((sh) => sh.id));
        const tapeIds = new Set(cmd.tapes.map((tp) => tp.id));
        page.strokes = page.strokes.filter((s) => !strokeIds.has(s.id));
        page.shapes = page.shapes.filter((sh) => !shapeIds.has(sh.id));
        page.tapes = page.tapes.filter((tp) => !tapeIds.has(tp.id));
        break;
      }
      case 'precision-erase-batch': {
        const removedStrokeIds = new Set(cmd.removedStrokes.map((s) => s.id));
        const removedShapeIds = new Set(cmd.removedShapes.map((sh) => sh.id));
        const removedTapeIds = new Set(cmd.removedTapes.map((tp) => tp.id));
        page.strokes = page.strokes.filter((s) => !removedStrokeIds.has(s.id));
        page.strokes.push(...cmd.addedStrokes);
        page.shapes = page.shapes.filter((sh) => !removedShapeIds.has(sh.id));
        page.tapes = page.tapes.filter((tp) => !removedTapeIds.has(tp.id));
        break;
      }
      case 'move-strokes': {
        const idSet = new Set(cmd.strokeIds);
        for (const s of page.strokes) {
          if (idSet.has(s.id)) translateStroke(s, cmd.dx, cmd.dy);
        }
        break;
      }
      case 'scale-strokes': {
        const idSet = new Set(cmd.strokeIds);
        for (const s of page.strokes) {
          if (idSet.has(s.id)) scaleStroke(s, cmd.factor, cmd.cx, cmd.cy);
        }
        break;
      }
      case 'recolor-strokes': {
        const map = new Map(cmd.changes.map((c) => [c.id, c.nextColor]));
        for (const s of page.strokes) {
          const c = map.get(s.id);
          if (c !== undefined) s.color = c;
        }
        break;
      }
      case 'duplicate-strokes':
        page.strokes.push(...cmd.strokes);
        break;
      case 'delete-strokes': {
        const idSet = new Set(cmd.strokes.map((s) => s.id));
        page.strokes = page.strokes.filter((s) => !idSet.has(s.id));
        break;
      }
      case 'clear-page':
        page.strokes = [];
        page.shapes = [];
        page.texts = [];
        page.tapes = [];
        page.elements = [];
        break;
      case 'add-text':
        page.texts.push({ ...cmd.text });
        break;
      case 'update-text': {
        const t = page.texts.find((item) => item.id === cmd.id);
        if (t) Object.assign(t, cmd.next);
        break;
      }
      case 'delete-text':
        page.texts = page.texts.filter((t) => t.id !== cmd.text.id);
        break;
      case 'add-element':
        page.elements.push({ ...cmd.element });
        break;
      case 'update-element': {
        const el = page.elements.find((item) => item.id === cmd.id);
        if (el) Object.assign(el, cmd.next);
        break;
      }
      case 'delete-element':
        page.elements = page.elements.filter((el) => el.id !== cmd.element.id);
        break;
    }
  }
}
