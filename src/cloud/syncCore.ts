import {
  COVER_PALETTE,
  type ItemSyncStatus,
  type LibraryItem,
  type LibraryState,
} from '../pad/library';
import type {
  PersistedNotebookPayload,
  SerializedPageAnnotations,
} from '../pad/persistence';
import type { DocumentPage, PaperTemplate } from '../pad/types';

export interface StructuredCloudAnnotationDoc {
  schemaVersion: 2;
  docKey: string;
  name: string;
  kind: 'pdf' | 'notebook';
  template: PaperTemplate;
  coverColor: string;
  savedAt: number;
  syncVersion: number;
  contentHash: string;
  pdfDriveFileId?: string;
  bookmarks: string[];
  pages: DocumentPage[];
  annotationsByPage: Record<string, SerializedPageAnnotations>;
}

export interface LocalSyncComparable {
  dirty: boolean;
  contentHash: string;
  syncedVersion: number;
  syncedHash?: string;
  syncedModifiedTime?: string;
  updatedAt: number;
}

export interface RemoteSyncComparable {
  driveFileId: string;
  modifiedTime: string;
  syncVersion: number;
  contentHash?: string;
}

export type SyncConflictDecision = 'in-sync' | 'push-local' | 'pull-remote' | 'conflict';

export interface RemoteCatalogDoc {
  docKey: string;
  name: string;
  kind: 'pdf' | 'notebook';
  template?: PaperTemplate;
  coverColor?: string;
  pageCount?: number;
  updatedAt: number;
  drivePdfFileId?: string;
  driveMetaFileId?: string;
  byteLength?: number;
}

export interface ExtractedAttachment {
  id: string;
  mimeType: string;
  bytes: Uint8Array;
  contentHash: string;
}

/**
 * Deterministic, synchronous 64-bit FNV-1a dual-lane hex digest.
 * Safe in all browsers (including non-HTTPS local preview & iPad Safari) and Node tests.
 */
export function computeFastDigest(input: Uint8Array | string): string {
  let h1 = 0x811c9dc5 >>> 0;
  let h2 = 0x9e3779b9 >>> 0;
  if (typeof input === 'string') {
    for (let i = 0; i < input.length; i++) {
      const c = input.charCodeAt(i);
      h1 ^= c & 0xff;
      h1 = Math.imul(h1, 0x01000193) >>> 0;
      h2 ^= (c >>> 8) ^ (c & 0xff);
      h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    }
  } else {
    // Sample stride for very large PDFs (> 4 MB) plus exact head/tail + length so hashing never stalls iPad Safari
    const len = input.byteLength;
    const step = len > 4 * 1024 * 1024 ? Math.floor(len / (512 * 1024)) : 1;
    for (let i = 0; i < len; i += step) {
      const b = input[i];
      h1 ^= b;
      h1 = Math.imul(h1, 0x01000193) >>> 0;
      h2 ^= b ^ (i & 0xff);
      h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    }
    // Always mix exact tail 4 KB and byteLength
    const tailStart = Math.max(0, len - 4096);
    for (let i = tailStart; i < len; i++) {
      const b = input[i];
      h1 ^= b;
      h1 = Math.imul(h1, 0x01000193) >>> 0;
    }
    h2 ^= len >>> 0;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export function sanitizeDriveFileName(rawName: string, expectedExt: string): string {
  const cleaned = rawName
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  const base = cleaned || 'Untitled';
  const lower = base.toLowerCase();
  const ext = expectedExt.startsWith('.') ? expectedExt : `.${expectedExt}`;
  return lower.endsWith(ext.toLowerCase()) ? base : `${base}${ext}`;
}

/**
 * Capped exponential backoff with deterministic floor for retryable sync errors.
 */
export function computeBackoffMs(attempts: number, baseMs = 2500, maxMs = 60000): number {
  const safeAttempts = Math.max(0, Math.min(10, Math.floor(attempts)));
  return Math.min(maxMs, baseMs * Math.pow(2, safeAttempts));
}

/**
 * Pure conflict-detection state machine.
 * Guarantees we NEVER silently overwrite newer cloud data when local also has unsynchronized edits.
 */
export function detectSyncConflict(
  local: LocalSyncComparable | null,
  remote: RemoteSyncComparable | null
): SyncConflictDecision {
  if (!local && !remote) return 'in-sync';
  if (!local && remote) return 'pull-remote';
  if (local && !remote) return 'push-local';

  // Both local and remote exist
  const l = local!;
  const r = remote!;

  // If content hashes match identically, we are already converged
  if (r.contentHash && l.contentHash === r.contentHash) {
    return 'in-sync';
  }

  const remoteChangedSinceLastSync =
    (r.syncVersion > 0 && r.syncVersion > l.syncedVersion) ||
    (Boolean(l.syncedModifiedTime) &&
      Boolean(r.modifiedTime) &&
      r.modifiedTime !== l.syncedModifiedTime) ||
    (Boolean(r.contentHash) && Boolean(l.syncedHash) && r.contentHash !== l.syncedHash) ||
    // Never synced locally before, yet a different remote version already exists on Drive
    (l.syncedVersion === 0 && !l.syncedModifiedTime);

  if (!l.dirty) {
    return remoteChangedSinceLastSync ? 'pull-remote' : 'in-sync';
  }

  // Local has unsynchronized changes
  if (remoteChangedSinceLastSync) {
    return 'conflict';
  }

  return 'push-local';
}

export function extractBookmarkedPageIds(pages: readonly DocumentPage[]): string[] {
  return pages.filter((p) => p.bookmarked).map((p) => p.id);
}

export function countAnnotationsInPayload(payload: PersistedNotebookPayload): {
  strokes: number;
  shapes: number;
  texts: number;
  tapes: number;
  elements: number;
  bookmarks: number;
} {
  let strokes = 0;
  let shapes = 0;
  let texts = 0;
  let tapes = 0;
  let elements = 0;
  for (const pageData of Object.values(payload.annotationsByPage)) {
    strokes += pageData.strokes?.length ?? 0;
    shapes += pageData.shapes?.length ?? 0;
    texts += pageData.texts?.length ?? 0;
    tapes += pageData.tapes?.length ?? 0;
    elements += pageData.elements?.length ?? 0;
  }
  return {
    strokes,
    shapes,
    texts,
    tapes,
    elements,
    bookmarks: extractBookmarkedPageIds(payload.pages).length,
  };
}

export function buildStructuredAnnotationDoc(opts: {
  docKey: string;
  name: string;
  kind: 'pdf' | 'notebook';
  template?: PaperTemplate;
  coverColor?: string;
  syncVersion: number;
  contentHash: string;
  pdfDriveFileId?: string;
  payload: PersistedNotebookPayload;
}): StructuredCloudAnnotationDoc {
  return {
    schemaVersion: 2,
    docKey: opts.docKey,
    name: opts.name,
    kind: opts.kind,
    template: opts.template ?? opts.payload.pages[0]?.template ?? 'blank',
    coverColor: opts.coverColor ?? '#2563EB',
    savedAt: opts.payload.savedAt || Date.now(),
    syncVersion: opts.syncVersion,
    contentHash: opts.contentHash,
    pdfDriveFileId: opts.pdfDriveFileId,
    bookmarks: extractBookmarkedPageIds(opts.payload.pages),
    pages: opts.payload.pages,
    annotationsByPage: opts.payload.annotationsByPage,
  };
}

export function parseStructuredAnnotationDoc(
  raw: unknown
): StructuredCloudAnnotationDoc | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<StructuredCloudAnnotationDoc> & { version?: number; documentKey?: string };
  if (!Array.isArray(obj.pages) || !obj.annotationsByPage || typeof obj.annotationsByPage !== 'object') {
    return null;
  }
  const docKey = obj.docKey || obj.documentKey;
  if (!docKey) return null;
  return {
    schemaVersion: 2,
    docKey,
    name: obj.name || docKey,
    kind: obj.kind === 'notebook' ? 'notebook' : 'pdf',
    template: obj.template ?? obj.pages[0]?.template ?? 'blank',
    coverColor: obj.coverColor ?? '#2563EB',
    savedAt: typeof obj.savedAt === 'number' ? obj.savedAt : Date.now(),
    syncVersion: typeof obj.syncVersion === 'number' ? obj.syncVersion : 1,
    contentHash:
      typeof obj.contentHash === 'string' && obj.contentHash.length > 0
        ? obj.contentHash
        : computeFastDigest(JSON.stringify({ pages: obj.pages, annotationsByPage: obj.annotationsByPage })),
    pdfDriveFileId: obj.pdfDriveFileId,
    bookmarks: Array.isArray(obj.bookmarks) ? obj.bookmarks : extractBookmarkedPageIds(obj.pages),
    pages: obj.pages,
    annotationsByPage: obj.annotationsByPage,
  };
}

const ATTACHMENT_REF_PREFIX = 'gn-attachment://';

function decodeBase64ToBytes(b64: string): Uint8Array {
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }
  return Uint8Array.from(Buffer.from(b64, 'base64'));
}

function encodeBytesToBase64(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    let bin = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      bin += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(bin);
  }
  return Buffer.from(bytes).toString('base64');
}

/**
 * Extracts inline base64 data-URL image elements into separate binary attachments
 * so annotation JSON stays compact & iPad Safari never blows memory or JSON limits.
 */
export function extractAttachmentsFromPayload(payload: PersistedNotebookPayload): {
  strippedPayload: PersistedNotebookPayload;
  attachments: ExtractedAttachment[];
} {
  const attachments: ExtractedAttachment[] = [];
  const seenIds = new Set<string>();
  const nextByPage: Record<string, SerializedPageAnnotations> = {};

  for (const [pageId, pageData] of Object.entries(payload.annotationsByPage)) {
    if (!pageData.elements || pageData.elements.length === 0) {
      nextByPage[pageId] = pageData;
      continue;
    }
    const nextElements = pageData.elements.map((el) => {
      if (el.kind !== 'image' || !el.imageDataUrl || !el.imageDataUrl.startsWith('data:')) {
        return el;
      }
      const commaIdx = el.imageDataUrl.indexOf(',');
      if (commaIdx < 0) return el;
      const header = el.imageDataUrl.slice(5, commaIdx);
      const mimeType = header.split(';')[0] || 'image/png';
      const b64 = el.imageDataUrl.slice(commaIdx + 1);
      try {
        const bytes = decodeBase64ToBytes(b64);
        const hash = computeFastDigest(bytes);
        const id = `att_${hash}`;
        if (!seenIds.has(id)) {
          seenIds.add(id);
          attachments.push({ id, mimeType, bytes, contentHash: hash });
        }
        return { ...el, imageDataUrl: `${ATTACHMENT_REF_PREFIX}${id}` };
      } catch {
        return el;
      }
    });
    nextByPage[pageId] = { ...pageData, elements: nextElements };
  }

  return {
    strippedPayload: {
      ...payload,
      annotationsByPage: nextByPage,
    },
    attachments,
  };
}

/**
 * Rehydrates `gn-attachment://<id>` references back into data URLs for seamless rendering & PDF export.
 */
export function rehydrateAttachmentsInPayload(
  payload: PersistedNotebookPayload,
  lookup: ReadonlyMap<string, { mimeType: string; bytes: Uint8Array }>
): PersistedNotebookPayload {
  const nextByPage: Record<string, SerializedPageAnnotations> = {};
  for (const [pageId, pageData] of Object.entries(payload.annotationsByPage)) {
    if (!pageData.elements || pageData.elements.length === 0) {
      nextByPage[pageId] = pageData;
      continue;
    }
    const nextElements = pageData.elements.map((el) => {
      if (
        el.kind !== 'image' ||
        !el.imageDataUrl ||
        !el.imageDataUrl.startsWith(ATTACHMENT_REF_PREFIX)
      ) {
        return el;
      }
      const id = el.imageDataUrl.slice(ATTACHMENT_REF_PREFIX.length);
      const att = lookup.get(id);
      if (!att) return el;
      const b64 = encodeBytesToBase64(att.bytes);
      return {
        ...el,
        imageDataUrl: `data:${att.mimeType};base64,${b64}`,
      };
    });
    nextByPage[pageId] = { ...pageData, elements: nextElements };
  }

  return {
    ...payload,
    annotationsByPage: nextByPage,
  };
}

export function listReferencedAttachmentIds(payload: PersistedNotebookPayload): string[] {
  const ids = new Set<string>();
  for (const pageData of Object.values(payload.annotationsByPage)) {
    if (!pageData.elements) continue;
    for (const el of pageData.elements) {
      if (el.kind === 'image' && el.imageDataUrl?.startsWith(ATTACHMENT_REF_PREFIX)) {
        ids.add(el.imageDataUrl.slice(ATTACHMENT_REF_PREFIX.length));
      }
    }
  }
  return [...ids];
}

/**
 * Merges remote Google Drive catalog items into local LibraryState without duplicates.
 */
export function mergeRemoteCatalogIntoLibrary(
  local: LibraryState,
  remoteDocs: readonly RemoteCatalogDoc[],
  localPdfKeys: ReadonlySet<string>,
  pendingDocKeys: ReadonlySet<string>,
  conflictDocKeys: ReadonlySet<string>
): LibraryState {
  const byKey = new Map<string, LibraryItem>();
  for (const item of local.items) {
    byKey.set(item.storageKey, { ...item });
  }

  for (const doc of remoteDocs) {
    const existing = byKey.get(doc.docKey);
    const hasLocalPdf = localPdfKeys.has(doc.docKey) || Boolean(existing?.hasLocalPdf);
    const isConflict = conflictDocKeys.has(doc.docKey);
    const isPending = pendingDocKeys.has(doc.docKey);
    const nextStatus: ItemSyncStatus = isConflict
      ? 'conflict'
      : isPending
        ? 'pending'
        : doc.kind === 'pdf' && !hasLocalPdf && !existing?.isSamplePdf
          ? 'cloud-only'
          : 'synced';

    if (existing) {
      byKey.set(doc.docKey, {
        ...existing,
        drivePdfFileId: doc.drivePdfFileId ?? existing.drivePdfFileId,
        driveMetaFileId: doc.driveMetaFileId ?? existing.driveMetaFileId,
        byteLength: doc.byteLength ?? existing.byteLength,
        hasLocalPdf,
        syncStatus: nextStatus,
        lastSyncedAt: Math.max(existing.lastSyncedAt ?? 0, doc.updatedAt),
        updatedAt: Math.max(existing.updatedAt, doc.updatedAt),
        pageCount: doc.pageCount ?? existing.pageCount,
      });
    } else {
      const colorIdx = byKey.size % COVER_PALETTE.length;
      byKey.set(doc.docKey, {
        id: `cloud-${computeFastDigest(doc.docKey).slice(0, 10)}`,
        name: doc.name,
        kind: doc.kind,
        template: doc.template ?? 'blank',
        coverColor: doc.coverColor ?? COVER_PALETTE[colorIdx].hex,
        pageCount: doc.pageCount ?? 1,
        folderId: null,
        favorite: false,
        trashed: false,
        updatedAt: doc.updatedAt,
        storageKey: doc.docKey,
        drivePdfFileId: doc.drivePdfFileId,
        driveMetaFileId: doc.driveMetaFileId,
        byteLength: doc.byteLength,
        hasLocalPdf,
        syncStatus: nextStatus,
        lastSyncedAt: doc.updatedAt,
      });
    }
  }

  // Update local-only items' status flags
  for (const [key, item] of byKey.entries()) {
    const hasLocalPdf = localPdfKeys.has(key) || Boolean(item.hasLocalPdf);
    if (conflictDocKeys.has(key)) {
      byKey.set(key, { ...item, hasLocalPdf, syncStatus: 'conflict' });
    } else if (pendingDocKeys.has(key)) {
      byKey.set(key, { ...item, hasLocalPdf, syncStatus: 'pending' });
    } else if (!item.drivePdfFileId && !item.driveMetaFileId) {
      byKey.set(key, { ...item, hasLocalPdf, syncStatus: 'local' });
    } else {
      byKey.set(key, { ...item, hasLocalPdf });
    }
  }

  return {
    ...local,
    items: [...byKey.values()],
  };
}
