import type {
  DocumentPage,
  ElementAnnotation,
  PenStyle,
  ShapeAnnotation,
  Stroke,
  StudyTapeAnnotation,
  TextAnnotation,
} from './types';

export interface SerializedStroke {
  id: number;
  tool: 'pen' | 'highlighter';
  pointerType: string;
  lineWidth: number;
  color: string;
  opacity: number;
  startedAt: number;
  penStyle?: PenStyle;
  /** Compact rounded interleaved coordinate array */
  coords: number[];
}

export interface SerializedPageAnnotations {
  strokes: SerializedStroke[];
  shapes: ShapeAnnotation[];
  texts: TextAnnotation[];
  tapes: StudyTapeAnnotation[];
  elements?: ElementAnnotation[];
}

export interface PersistedNotebookPayload {
  version: 1;
  savedAt: number;
  documentKey: string;
  pages: DocumentPage[];
  annotationsByPage: Record<string, SerializedPageAnnotations>;
}

const STORAGE_PREFIX = 'gn_web_notebook_v1:';

export function buildDocumentStorageKey(documentName: string, pdfPageCount: number): string {
  return `${STORAGE_PREFIX}${documentName.toLowerCase().trim()}::${pdfPageCount}`;
}

export function serializeStroke(stroke: Stroke): SerializedStroke {
  const len = stroke.pointCount * 2;
  const coords = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    coords[i] = Math.round(stroke.coords[i] * 10) / 10;
  }
  return {
    id: stroke.id,
    tool: stroke.tool,
    pointerType: stroke.pointerType,
    lineWidth: stroke.lineWidth,
    color: stroke.color,
    opacity: stroke.opacity,
    startedAt: stroke.startedAt,
    penStyle: stroke.penStyle,
    coords,
  };
}

export function deserializeStroke(raw: SerializedStroke): Stroke {
  const coords = new Float32Array(raw.coords);
  return {
    id: raw.id,
    tool: raw.tool,
    pointerType: raw.pointerType,
    lineWidth: raw.lineWidth,
    color: raw.color,
    opacity: raw.opacity,
    startedAt: raw.startedAt,
    penStyle: raw.penStyle,
    coords,
    pointCount: Math.floor(coords.length / 2),
  };
}

export function saveNotebookToStorage(payload: PersistedNotebookPayload): boolean {
  if (typeof window === 'undefined' || !window.localStorage) {
    return false;
  }
  try {
    window.localStorage.setItem(payload.documentKey, JSON.stringify(payload));
    return true;
  } catch {
    // Gracefully ignore private-mode or quota exceeded errors on iOS Safari.
    return false;
  }
}

export function loadNotebookFromStorage(documentKey: string): PersistedNotebookPayload | null {
  if (typeof window === 'undefined' || !window.localStorage) {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(documentKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedNotebookPayload;
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.pages)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearNotebookFromStorage(documentKey: string): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.removeItem(documentKey);
  } catch {
    // Ignore storage access errors.
  }
}
