export type PadStatus = 'ready' | 'writing';

export type PointerInputType = 'touch' | 'pen' | 'mouse' | string;

export type ToolType =
  | 'pen'
  | 'highlighter'
  | 'timer-pen'
  | 'eraser'
  | 'shape'
  | 'tape'
  | 'element'
  | 'lasso'
  | 'text'
  | 'pan';

export type TimerPenMode = 'per-stroke' | 'group';
export type TimerPenStyle = 'pen' | 'laser';

export type PenStyle = 'ballpen' | 'fountain' | 'dashed';

export type EraserMode = 'stroke' | 'precision';

export type ShapeKind = 'line' | 'arrow' | 'rectangle' | 'ellipse' | 'triangle';

export type PaperTemplate = 'blank' | 'ruled' | 'grid' | 'dotted' | 'cornell';

export type PageTheme = 'light' | 'sepia' | 'dark';

export type TextVariant = 'plain' | 'sticky';

export type ElementKind =
  | 'stamp-check'
  | 'stamp-star'
  | 'stamp-alert'
  | 'stamp-question'
  | 'diagram-axes'
  | 'diagram-triangle'
  | 'diagram-numberline'
  | 'image';

export interface Point {
  /** Logical page X coordinate */
  x: number;
  /** Logical page Y coordinate */
  y: number;
  /** Event timestamp in milliseconds */
  t: number;
}

export interface BoundingBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface PageRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RulerState {
  visible: boolean;
  /** Center X in logical page coordinates */
  x: number;
  /** Center Y in logical page coordinates */
  y: number;
  /** Angle in degrees (-180..180) */
  angleDeg: number;
  /** Ruler length in page units */
  length: number;
  /** Ruler visual thickness in page units */
  thickness: number;
}

/**
 * Memory-compact stroke representation storing page-local logical coordinates
 * in a flat Float32Array ([x0, y0, x1, y1, ...]) to eliminate per-point JS object GC churn.
 */
export interface Stroke {
  readonly id: number;
  readonly tool: 'pen' | 'highlighter';
  readonly pointerType: PointerInputType;
  lineWidth: number;
  color: string;
  readonly opacity: number;
  readonly startedAt: number;
  readonly penStyle?: PenStyle;
  /** Interleaved [x0, y0, x1, y1, ...] page-local coordinates */
  coords: Float32Array;
  /** Number of valid (x, y) points currently stored in `coords` */
  pointCount: number;
}

export interface ShapeAnnotation {
  readonly id: number;
  readonly kind: ShapeKind;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  lineWidth: number;
  filled?: boolean;
}

export interface StudyTapeAnnotation {
  readonly id: number;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  revealed: boolean;
}

export interface ElementAnnotation {
  readonly id: number;
  readonly kind: ElementKind;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  /** Data URL for user-inserted images (kind === 'image') */
  imageDataUrl?: string;
}

export interface TextAnnotation {
  readonly id: number;
  x: number;
  y: number;
  text: string;
  color: string;
  fontSize: number;
  variant?: TextVariant;
  bgColor?: string;
  collapsed?: boolean;
}

export interface DocumentPage {
  readonly id: string;
  /** 1-based page number inside the loaded PDF, or null for inserted notebook scratchpad pages */
  readonly pdfPageIndex: number | null;
  readonly width: number;
  readonly height: number;
  template: PaperTemplate;
  bookmarked: boolean;
  rotation?: 0 | 90 | 180 | 270;
}

export interface DocumentTabSummary {
  id: string;
  name: string;
  kind: 'pdf' | 'notebook';
  pageCount: number;
}

export interface ToolSettings {
  tool: ToolType;
  penColor: string;
  penWidth: number;
  penStyle: PenStyle;
  penHoldToSnap: boolean;
  timerPenColor: string;
  timerPenWidth: number;
  timerPenDurationSec: number;
  timerPenMode: TimerPenMode;
  timerPenStyle: TimerPenStyle;
  highlighterColor: string;
  highlighterWidth: number;
  highlighterStraightLine: boolean;
  eraserRadius: number;
  eraserMode: EraserMode;
  eraserHighlighterOnly: boolean;
  eraserAutoDeselect: boolean;
  shapeKind: ShapeKind;
  shapeFill: boolean;
  tapeColor: string;
  tapeThickness: number;
  elementKind: Exclude<ElementKind, 'image'>;
  textColor: string;
  textSize: number;
  textVariant: TextVariant;
  stickyBgColor: string;
  pageTheme: PageTheme;
}

export interface PenConfig {
  color: string;
  lineWidth: number;
  minPointDistance: number;
  dotThresholdPx: number;
}

export interface CanvasDimensions {
  cssWidth: number;
  cssHeight: number;
  pixelWidth: number;
  pixelHeight: number;
  dpr: number;
}

export interface PadMetrics {
  strokeCount: number;
  pointCount: number;
  status: PadStatus;
  hasAnnotations: boolean;
  canUndo: boolean;
  canRedo: boolean;
  lastPointerType: PointerInputType | null;
  dimensions: CanvasDimensions;
}

export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export const PEN_COLORS = [
  { name: 'Ink Black', hex: '#111111' },
  { name: 'Cobalt Blue', hex: '#1D4ED8' },
  { name: 'Crimson Red', hex: '#DC2626' },
  { name: 'Forest Green', hex: '#15803D' },
  { name: 'Deep Violet', hex: '#6D28D9' },
  { name: 'Burnt Orange', hex: '#C2410C' },
] as const;

export const TIMER_PEN_COLORS = [
  { name: 'Laser Red', hex: '#EF4444' },
  { name: 'Deep Violet', hex: '#7C3AED' },
  { name: 'Electric Blue', hex: '#2563EB' },
  { name: 'Emerald Green', hex: '#10B981' },
  { name: 'Hot Magenta', hex: '#EC4899' },
  { name: 'Cyber Cyan', hex: '#06B6D4' },
  { name: 'Solar Amber', hex: '#F59E0B' },
  { name: 'Ink Black', hex: '#111111' },
] as const;

export const HIGHLIGHTER_COLORS = [
  { name: 'Sun Yellow', hex: '#FDE047' },
  { name: 'Mint Green', hex: '#86EFAC' },
  { name: 'Sky Blue', hex: '#7DD3FC' },
  { name: 'Rose Pink', hex: '#F9A8D4' },
  { name: 'Soft Amber', hex: '#FDBA74' },
] as const;

export const TAPE_COLORS = [
  { name: 'Amber Tape', hex: '#F59E0B' },
  { name: 'Indigo Tape', hex: '#4F46E5' },
  { name: 'Emerald Tape', hex: '#059669' },
  { name: 'Slate Tape', hex: '#475569' },
] as const;

export const STICKY_COLORS = [
  { name: 'Butter Yellow', hex: '#FEF3C7' },
  { name: 'Mint Card', hex: '#DCFCE7' },
  { name: 'Sky Card', hex: '#E0F2FE' },
  { name: 'Blush Card', hex: '#FCE7F3' },
] as const;

export const PEN_WIDTH_PRESETS = [1.6, 2.6, 4.4] as const;
export const HIGHLIGHTER_WIDTH_PRESETS = [14, 22, 32] as const;
export const TIMER_PEN_DURATION_PRESETS = [2, 3, 5, 10, 15, 30] as const;
export const ERASER_SIZE_PRESETS = [
  { label: 'S', radius: 9 },
  { label: 'M', radius: 15 },
  { label: 'L', radius: 24 },
] as const;
export const TAPE_HEIGHT_PRESETS = [18, 26, 36] as const;

export const DEFAULT_PEN_CONFIG: PenConfig = {
  color: '#111111',
  lineWidth: 2.6,
  minPointDistance: 0.75,
  dotThresholdPx: 1.5,
};

export const DEFAULT_RULER_STATE: RulerState = {
  visible: false,
  x: 306,
  y: 340,
  angleDeg: 0,
  length: 360,
  thickness: 44,
};

export const DEFAULT_TOOL_SETTINGS: ToolSettings = {
  tool: 'pen',
  penColor: '#111111',
  penWidth: 2.6,
  penStyle: 'ballpen',
  penHoldToSnap: true,
  timerPenColor: '#7C3AED',
  timerPenWidth: 2.8,
  timerPenDurationSec: 5,
  timerPenMode: 'group',
  timerPenStyle: 'pen',
  highlighterColor: '#FDE047',
  highlighterWidth: 22,
  highlighterStraightLine: true,
  eraserRadius: 15,
  eraserMode: 'stroke',
  eraserHighlighterOnly: false,
  eraserAutoDeselect: false,
  shapeKind: 'arrow',
  shapeFill: false,
  tapeColor: '#F59E0B',
  tapeThickness: 26,
  elementKind: 'stamp-star',
  textColor: '#111111',
  textSize: 15,
  textVariant: 'plain',
  stickyBgColor: '#FEF3C7',
  pageTheme: 'light',
};
