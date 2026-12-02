import {
  loadNotebookFromStorage,
  type PersistedNotebookPayload,
} from '../pad/persistence';

const DB_NAME = 'gn_cloud_storage_v1';
const DB_VERSION = 1;

export interface LocalPdfRecord {
  docKey: string;
  name: string;
  /** Original unmodified PDF binary stored directly as ArrayBuffer (iPad Safari safe) */
  bytes: ArrayBuffer;
  byteLength: number;
  contentHash: string;
  updatedAt: number;
  driveFileId?: string;
  driveModifiedTime?: string;
  syncedHash?: string;
}

export interface LocalAnnotationRecord {
  docKey: string;
  name: string;
  kind: 'pdf' | 'notebook';
  payload: PersistedNotebookPayload;
  contentHash: string;
  localVersion: number;
  syncedVersion: number;
  syncedHash?: string;
  syncedModifiedTime?: string;
  driveFileId?: string;
  dirty: boolean;
  updatedAt: number;
  lastSyncedAt?: number;
}

export interface LocalAttachmentRecord {
  id: string;
  docKey: string;
  mimeType: string;
  bytes: ArrayBuffer;
  byteLength: number;
  contentHash: string;
  driveFileId?: string;
  updatedAt: number;
}

export type SyncQueueOp =
  | 'upload-pdf'
  | 'upload-annotations'
  | 'upload-attachment'
  | 'upload-library';

export interface SyncQueueJob {
  id: string;
  docKey: string;
  op: SyncQueueOp;
  attachmentId?: string;
  attempts: number;
  nextRetryAt: number;
  lastError?: string;
  createdAt: number;
  updatedAt: number;
}

interface MetaEntry {
  key: string;
  value: unknown;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function isIndexedDbSupported(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

export function openLocalDb(): Promise<IDBDatabase | null> {
  if (!isIndexedDbSupported()) {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('pdfs')) {
          db.createObjectStore('pdfs', { keyPath: 'docKey' });
        }
        if (!db.objectStoreNames.contains('annotations')) {
          db.createObjectStore('annotations', { keyPath: 'docKey' });
        }
        if (!db.objectStoreNames.contains('attachments')) {
          const store = db.createObjectStore('attachments', { keyPath: 'id' });
          store.createIndex('byDocKey', 'docKey', { unique: false });
        }
        if (!db.objectStoreNames.contains('syncQueue')) {
          const store = db.createObjectStore('syncQueue', { keyPath: 'id' });
          store.createIndex('byDocKey', 'docKey', { unique: false });
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

function runTx<T>(
  db: IDBDatabase,
  storeName: string,
  mode: IDBTransactionMode,
  executor: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const req = executor(store);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

function toCleanArrayBuffer(bytes: Uint8Array | ArrayBuffer): ArrayBuffer {
  if (bytes instanceof ArrayBuffer) {
    return bytes.slice(0);
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

// ---------- PDF Binary Store ----------

export async function putLocalPdf(
  record: Omit<LocalPdfRecord, 'bytes' | 'byteLength'> & { bytes: Uint8Array | ArrayBuffer }
): Promise<boolean> {
  const db = await openLocalDb();
  if (!db) return false;
  const buf = toCleanArrayBuffer(record.bytes);
  const full: LocalPdfRecord = {
    ...record,
    bytes: buf,
    byteLength: buf.byteLength,
  };
  try {
    await runTx(db, 'pdfs', 'readwrite', (s) => s.put(full));
    return true;
  } catch {
    return false;
  }
}

export async function getLocalPdf(docKey: string): Promise<LocalPdfRecord | null> {
  const db = await openLocalDb();
  if (!db) return null;
  try {
    const res = await runTx<LocalPdfRecord | undefined>(db, 'pdfs', 'readonly', (s) =>
      s.get(docKey)
    );
    return res ?? null;
  } catch {
    return null;
  }
}

export async function listLocalPdfs(): Promise<Array<Omit<LocalPdfRecord, 'bytes'>>> {
  const db = await openLocalDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('pdfs', 'readonly');
      const store = tx.objectStore('pdfs');
      const req = store.openCursor();
      const out: Array<Omit<LocalPdfRecord, 'bytes'>> = [];
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve(out);
          return;
        }
        const val = cursor.value as LocalPdfRecord;
        // Never keep giant ArrayBuffers pinned in memory when merely listing metadata!
        out.push({
          docKey: val.docKey,
          name: val.name,
          byteLength: val.byteLength,
          contentHash: val.contentHash,
          updatedAt: val.updatedAt,
          driveFileId: val.driveFileId,
          driveModifiedTime: val.driveModifiedTime,
          syncedHash: val.syncedHash,
        });
        cursor.continue();
      };
      req.onerror = () => resolve(out);
    } catch {
      resolve([]);
    }
  });
}

export async function deleteLocalPdf(docKey: string): Promise<void> {
  const db = await openLocalDb();
  if (!db) return;
  try {
    await runTx(db, 'pdfs', 'readwrite', (s) => s.delete(docKey));
  } catch {
    // ignore
  }
}

// ---------- Annotations Store ----------

export async function putLocalAnnotation(record: LocalAnnotationRecord): Promise<boolean> {
  const db = await openLocalDb();
  if (!db) return false;
  try {
    await runTx(db, 'annotations', 'readwrite', (s) => s.put(record));
    return true;
  } catch {
    return false;
  }
}

export async function getLocalAnnotation(docKey: string): Promise<LocalAnnotationRecord | null> {
  const db = await openLocalDb();
  if (db) {
    try {
      const res = await runTx<LocalAnnotationRecord | undefined>(
        db,
        'annotations',
        'readonly',
        (s) => s.get(docKey)
      );
      if (res) return res;
    } catch {
      // fall through to legacy localStorage check
    }
  }

  // Seamless one-time migration from legacy localStorage so zero prior annotations are lost
  const legacy = loadNotebookFromStorage(docKey);
  if (legacy) {
    const migrated: LocalAnnotationRecord = {
      docKey,
      name: docKey,
      kind: legacy.pages.some((p) => p.pdfPageIndex !== null) ? 'pdf' : 'notebook',
      payload: legacy,
      contentHash: `legacy-${legacy.savedAt}`,
      localVersion: 1,
      syncedVersion: 0,
      dirty: true,
      updatedAt: legacy.savedAt || Date.now(),
    };
    if (db) {
      await putLocalAnnotation(migrated);
    }
    return migrated;
  }
  return null;
}

export interface LocalAnnotationSummary {
  docKey: string;
  name: string;
  kind: 'pdf' | 'notebook';
  pageCount: number;
  contentHash: string;
  driveFileId?: string;
  dirty: boolean;
  updatedAt: number;
  lastSyncedAt?: number;
}

/**
 * Cursor-based lightweight summary scan — avoids retaining full stroke payloads in memory during summary refreshes.
 */
export async function listLocalAnnotationSummaries(): Promise<LocalAnnotationSummary[]> {
  const db = await openLocalDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('annotations', 'readonly');
      const req = tx.objectStore('annotations').openCursor();
      const out: LocalAnnotationSummary[] = [];
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve(out);
          return;
        }
        const val = cursor.value as LocalAnnotationRecord;
        out.push({
          docKey: val.docKey,
          name: val.name,
          kind: val.kind,
          pageCount: val.payload?.pages?.length ?? 1,
          contentHash: val.contentHash,
          driveFileId: val.driveFileId,
          dirty: val.dirty,
          updatedAt: val.updatedAt,
          lastSyncedAt: val.lastSyncedAt,
        });
        cursor.continue();
      };
      req.onerror = () => resolve(out);
    } catch {
      resolve([]);
    }
  });
}

export async function deleteLocalAnnotation(docKey: string): Promise<void> {
  const db = await openLocalDb();
  if (!db) return;
  try {
    await runTx(db, 'annotations', 'readwrite', (s) => s.delete(docKey));
  } catch {
    // ignore
  }
}

// ---------- Attachments Store ----------

export async function putLocalAttachment(
  record: Omit<LocalAttachmentRecord, 'bytes' | 'byteLength'> & {
    bytes: Uint8Array | ArrayBuffer;
  }
): Promise<boolean> {
  const db = await openLocalDb();
  if (!db) return false;
  const buf = toCleanArrayBuffer(record.bytes);
  const full: LocalAttachmentRecord = {
    ...record,
    bytes: buf,
    byteLength: buf.byteLength,
  };
  try {
    await runTx(db, 'attachments', 'readwrite', (s) => s.put(full));
    return true;
  } catch {
    return false;
  }
}

export async function getLocalAttachment(id: string): Promise<LocalAttachmentRecord | null> {
  const db = await openLocalDb();
  if (!db) return null;
  try {
    const res = await runTx<LocalAttachmentRecord | undefined>(
      db,
      'attachments',
      'readonly',
      (s) => s.get(id)
    );
    return res ?? null;
  } catch {
    return null;
  }
}

export async function listLocalAttachmentsForDoc(
  docKey: string
): Promise<LocalAttachmentRecord[]> {
  const db = await openLocalDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('attachments', 'readonly');
      const idx = tx.objectStore('attachments').index('byDocKey');
      const req = idx.getAll(docKey);
      req.onsuccess = () => resolve((req.result as LocalAttachmentRecord[]) ?? []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

// ---------- Sync Queue Store ----------

export async function putSyncJob(job: SyncQueueJob): Promise<boolean> {
  const db = await openLocalDb();
  if (!db) return false;
  try {
    await runTx(db, 'syncQueue', 'readwrite', (s) => s.put(job));
    return true;
  } catch {
    return false;
  }
}

export async function removeSyncJob(id: string): Promise<void> {
  const db = await openLocalDb();
  if (!db) return;
  try {
    await runTx(db, 'syncQueue', 'readwrite', (s) => s.delete(id));
  } catch {
    // ignore
  }
}

export async function listSyncJobs(): Promise<SyncQueueJob[]> {
  const db = await openLocalDb();
  if (!db) return [];
  try {
    const res = await runTx<SyncQueueJob[]>(db, 'syncQueue', 'readonly', (s) => s.getAll());
    return (res ?? []).sort((a, b) => a.createdAt - b.createdAt);
  } catch {
    return [];
  }
}

export async function clearSyncJobsForDoc(docKey: string): Promise<void> {
  const jobs = await listSyncJobs();
  for (const job of jobs) {
    if (job.docKey === docKey) {
      await removeSyncJob(job.id);
    }
  }
}

// ---------- Meta Store ----------

export async function putLocalMeta<T>(key: string, value: T): Promise<boolean> {
  const db = await openLocalDb();
  if (!db) return false;
  try {
    await runTx(db, 'meta', 'readwrite', (s) => s.put({ key, value } satisfies MetaEntry));
    return true;
  } catch {
    return false;
  }
}

export async function getLocalMeta<T>(key: string): Promise<T | null> {
  const db = await openLocalDb();
  if (!db) return null;
  try {
    const res = await runTx<MetaEntry | undefined>(db, 'meta', 'readonly', (s) => s.get(key));
    return res ? (res.value as T) : null;
  } catch {
    return null;
  }
}

export async function deleteLocalMeta(key: string): Promise<void> {
  const db = await openLocalDb();
  if (!db) return;
  try {
    await runTx(db, 'meta', 'readwrite', (s) => s.delete(key));
  } catch {
    // ignore
  }
}
