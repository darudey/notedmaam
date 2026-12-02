import {
  parseStructuredAnnotationDoc,
  sanitizeDriveFileName,
  type RemoteCatalogDoc,
  type StructuredCloudAnnotationDoc,
} from './syncCore';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const APP_TAG_KEY = 'gnApp';
const APP_TAG_VALUE = 'studynotes_v1';

/** 2 MB chunk size — safe for iPad Safari memory and Google Drive resumable upload multiple of 256 KB */
const RESUMABLE_CHUNK_BYTES = 2 * 1024 * 1024;
const MULTIPART_THRESHOLD_BYTES = 2 * 1024 * 1024;

export interface DriveFolderStructure {
  rootFolderId: string;
  pdfsFolderId: string;
  notebooksFolderId: string;
  attachmentsFolderId: string;
  backupsFolderId: string;
}

export interface DriveFileMeta {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string;
  size?: string;
  appProperties?: Record<string, string>;
}

export class DriveApiError extends Error {
  readonly status: number;
  readonly isAuthError: boolean;
  readonly isRetryable: boolean;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'DriveApiError';
    this.status = status;
    this.isAuthError = status === 401;
    this.isRetryable = status === 0 || status === 408 || status === 429 || status >= 500;
  }
}

function escapeDriveQueryValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function driveFetch(
  url: string,
  accessToken: string,
  init: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${accessToken}`);
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers });
  } catch (err) {
    throw new DriveApiError(
      err instanceof Error ? `Network error: ${err.message}` : 'Network request failed',
      0
    );
  }
  if (!res.ok) {
    let detail = `Google Drive request failed (${res.status})`;
    try {
      const text = await res.text();
      if (text) {
        const parsed = JSON.parse(text) as { error?: { message?: string } };
        if (parsed.error?.message) {
          detail = parsed.error.message;
        }
      }
    } catch {
      // keep default status message
    }
    throw new DriveApiError(detail, res.status);
  }
  return res;
}

async function listFilesQuery(
  accessToken: string,
  q: string,
  fields = 'files(id,name,mimeType,modifiedTime,size,appProperties)',
  pageSize = 100,
  maxPages = 1
): Promise<DriveFileMeta[]> {
  const collected: DriveFileMeta[] = [];
  let pageToken: string | undefined;
  let pagesFetched = 0;

  do {
    const params = new URLSearchParams({
      q,
      fields: maxPages > 1 ? `nextPageToken,${fields}` : fields,
      pageSize: String(pageSize),
      spaces: 'drive',
      orderBy: 'modifiedTime desc',
    });
    if (pageToken) {
      params.set('pageToken', pageToken);
    }
    const res = await driveFetch(`${DRIVE_API_BASE}/files?${params.toString()}`, accessToken);
    const data = (await res.json()) as { files?: DriveFileMeta[]; nextPageToken?: string };
    if (data.files && data.files.length > 0) {
      collected.push(...data.files);
    }
    pageToken = data.nextPageToken;
    pagesFetched += 1;
  } while (pageToken && pagesFetched < maxPages);

  return collected;
}

async function findOrCreateFolder(
  accessToken: string,
  name: string,
  role: string,
  parentId?: string
): Promise<string> {
  const parentClause = parentId
    ? ` and '${escapeDriveQueryValue(parentId)}' in parents`
    : ` and 'root' in parents`;

  // 1. Prefer exact appProperties match so renamed folders are never duplicated
  const tagged = await listFilesQuery(
    accessToken,
    `mimeType = '${FOLDER_MIME}' and trashed = false and appProperties has { key='${APP_TAG_KEY}' and value='${APP_TAG_VALUE}' } and appProperties has { key='gnRole' and value='${escapeDriveQueryValue(role)}' }${parentClause}`,
    'files(id,name,modifiedTime)',
    5
  );
  if (tagged.length > 0) {
    return tagged[0].id;
  }

  // 2. Fallback check by exact folder name inside parent to avoid creating duplicates
  const named = await listFilesQuery(
    accessToken,
    `mimeType = '${FOLDER_MIME}' and trashed = false and name = '${escapeDriveQueryValue(name)}'${parentClause}`,
    'files(id,name,modifiedTime)',
    5
  );
  if (named.length > 0) {
    return named[0].id;
  }

  // 3. Create dedicated folder with stable appProperties
  const metadata: Record<string, unknown> = {
    name,
    mimeType: FOLDER_MIME,
    appProperties: {
      [APP_TAG_KEY]: APP_TAG_VALUE,
      gnRole: role,
    },
  };
  if (parentId) {
    metadata.parents = [parentId];
  }

  const res = await driveFetch(`${DRIVE_API_BASE}/files?fields=id`, accessToken, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(metadata),
  });
  const created = (await res.json()) as { id: string };
  return created.id;
}

let inFlightFolderBootstrap: Promise<DriveFolderStructure> | null = null;

/**
 * Guarantees a single dedicated application folder hierarchy in the user's Google Drive:
 *   GoodNotes Cloud/
 *     ├── pdfs/
 *     ├── notebooks/
 *     ├── attachments/
 *     └── backups/
 * Uses an in-flight lock so concurrent sync calls never create duplicate folders.
 */
export async function ensureAppFolderStructure(
  accessToken: string,
  cached?: DriveFolderStructure | null
): Promise<DriveFolderStructure> {
  if (cached) {
    // Quick verify that root folder still exists & is not trashed
    try {
      const res = await driveFetch(
        `${DRIVE_API_BASE}/files/${encodeURIComponent(cached.rootFolderId)}?fields=id,trashed`,
        accessToken
      );
      const meta = (await res.json()) as { id?: string; trashed?: boolean };
      if (meta.id && !meta.trashed) {
        return cached;
      }
    } catch (err) {
      if (err instanceof DriveApiError && err.isAuthError) {
        throw err;
      }
      // Folder deleted or missing — recreate cleanly below
    }
  }

  if (inFlightFolderBootstrap) {
    return inFlightFolderBootstrap;
  }

  inFlightFolderBootstrap = (async () => {
    const rootFolderId = await findOrCreateFolder(accessToken, 'GoodNotes Cloud', 'root');
    const [pdfsFolderId, notebooksFolderId, attachmentsFolderId, backupsFolderId] =
      await Promise.all([
        findOrCreateFolder(accessToken, 'pdfs', 'pdfs', rootFolderId),
        findOrCreateFolder(accessToken, 'notebooks', 'notebooks', rootFolderId),
        findOrCreateFolder(accessToken, 'attachments', 'attachments', rootFolderId),
        findOrCreateFolder(accessToken, 'backups', 'backups', rootFolderId),
      ]);
    return {
      rootFolderId,
      pdfsFolderId,
      notebooksFolderId,
      attachmentsFolderId,
      backupsFolderId,
    };
  })();

  try {
    return await inFlightFolderBootstrap;
  } finally {
    inFlightFolderBootstrap = null;
  }
}

export async function findDriveFileByDocKey(
  accessToken: string,
  folderId: string,
  role: 'pdf' | 'annotation' | 'attachment',
  docKeyOrAttId: string
): Promise<DriveFileMeta | null> {
  const keyProp = role === 'attachment' ? 'gnAttachmentId' : 'gnDocKey';
  const files = await listFilesQuery(
    accessToken,
    `'${escapeDriveQueryValue(folderId)}' in parents and trashed = false and appProperties has { key='${APP_TAG_KEY}' and value='${APP_TAG_VALUE}' } and appProperties has { key='gnRole' and value='${role}' } and appProperties has { key='${keyProp}' and value='${escapeDriveQueryValue(docKeyOrAttId)}' }`,
    'files(id,name,mimeType,modifiedTime,size,appProperties)',
    5
  );
  return files[0] ?? null;
}

export async function getDriveFileMetadata(
  accessToken: string,
  fileId: string
): Promise<DriveFileMeta | null> {
  try {
    const res = await driveFetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,modifiedTime,size,trashed,appProperties`,
      accessToken
    );
    const data = (await res.json()) as DriveFileMeta & { trashed?: boolean };
    if (data.trashed) return null;
    return data;
  } catch (err) {
    if (err instanceof DriveApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
}

/**
 * Multipart upload for small files (<= 2 MB) using Blob composition (zero base64 memory bloat!).
 */
async function uploadMultipartFile(opts: {
  accessToken: string;
  fileId?: string;
  metadata: Record<string, unknown>;
  body: Blob;
  mimeType: string;
}): Promise<DriveFileMeta> {
  const boundary = `gn_boundary_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const metaPart =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(opts.metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${opts.mimeType}\r\n\r\n`;
  const closing = `\r\n--${boundary}--`;
  const payload = new Blob([metaPart, opts.body, closing]);

  const method = opts.fileId ? 'PATCH' : 'POST';
  const endpoint = opts.fileId
    ? `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(opts.fileId)}?uploadType=multipart&fields=id,name,mimeType,modifiedTime,size,appProperties`
    : `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,mimeType,modifiedTime,size,appProperties`;

  const res = await driveFetch(endpoint, opts.accessToken, {
    method,
    headers: {
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body: payload,
  });
  return (await res.json()) as DriveFileMeta;
}

/**
 * Chunked Resumable Upload for large PDFs (> 2 MB).
 * Slices directly from ArrayBuffer/Uint8Array without duplicating the entire file in memory — iPad Safari safe!
 */
async function uploadResumableBinary(opts: {
  accessToken: string;
  fileId?: string;
  metadata: Record<string, unknown>;
  bytes: Uint8Array;
  mimeType: string;
  onProgress?: (pct: number) => void;
}): Promise<DriveFileMeta> {
  const method = opts.fileId ? 'PATCH' : 'POST';
  const initUrl = opts.fileId
    ? `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(opts.fileId)}?uploadType=resumable&fields=id,name,mimeType,modifiedTime,size,appProperties`
    : `${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=id,name,mimeType,modifiedTime,size,appProperties`;

  const initRes = await driveFetch(initUrl, opts.accessToken, {
    method,
    headers: {
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': opts.mimeType,
      'X-Upload-Content-Length': String(opts.bytes.byteLength),
    },
    body: JSON.stringify(opts.metadata),
  });

  const sessionUri = initRes.headers.get('Location');
  if (!sessionUri) {
    throw new DriveApiError('Google Drive did not return a resumable upload session URL.', 500);
  }

  const total = opts.bytes.byteLength;
  let offset = 0;

  while (offset < total) {
    const end = Math.min(total, offset + RESUMABLE_CHUNK_BYTES);
    const slice = opts.bytes.subarray(offset, end);
    const chunkBlob = new Blob([toArrayBuffer(slice)], {
      type: opts.mimeType,
    });

    let res: Response;
    try {
      res = await fetch(sessionUri, {
        method: 'PUT',
        headers: {
          'Content-Type': opts.mimeType,
          'Content-Range': `bytes ${offset}-${end - 1}/${total}`,
        },
        body: chunkBlob,
      });
    } catch (err) {
      throw new DriveApiError(
        err instanceof Error ? `Upload interrupted: ${err.message}` : 'Upload interrupted',
        0
      );
    }

    if (res.status === 308) {
      const rangeHeader = res.headers.get('Range');
      if (rangeHeader) {
        const match = /bytes=0-(\d+)/.exec(rangeHeader);
        offset = match ? Number(match[1]) + 1 : end;
      } else {
        offset = end;
      }
      opts.onProgress?.(Math.min(99, Math.round((offset / total) * 100)));
      continue;
    }

    if (res.ok) {
      opts.onProgress?.(100);
      return (await res.json()) as DriveFileMeta;
    }

    throw new DriveApiError(`Resumable upload failed (${res.status})`, res.status);
  }

  throw new DriveApiError('Resumable upload ended unexpectedly without server response.', 500);
}

/**
 * Upload or update an original, unmodified PDF binary in GoodNotes Cloud/pdfs/.
 * Deduplicates by existing driveFileId or appProperties.gnDocKey and skips if identical hash already uploaded.
 */
export async function uploadPdfToDrive(opts: {
  accessToken: string;
  folders: DriveFolderStructure;
  docKey: string;
  name: string;
  bytes: Uint8Array;
  contentHash: string;
  existingFileId?: string;
  onProgress?: (pct: number) => void;
}): Promise<DriveFileMeta> {
  let targetId = opts.existingFileId;
  let existingMeta: DriveFileMeta | null = null;

  if (targetId) {
    existingMeta = await getDriveFileMetadata(opts.accessToken, targetId);
    if (!existingMeta) targetId = undefined;
  }
  if (!targetId) {
    existingMeta = await findDriveFileByDocKey(
      opts.accessToken,
      opts.folders.pdfsFolderId,
      'pdf',
      opts.docKey
    );
    targetId = existingMeta?.id;
  }

  // Deduplication: if identical binary hash is already in Drive, skip redundant upload!
  if (existingMeta && existingMeta.appProperties?.gnHash === opts.contentHash) {
    opts.onProgress?.(100);
    return existingMeta;
  }

  const safeName = sanitizeDriveFileName(opts.name, '.pdf');
  const metadata: Record<string, unknown> = {
    name: safeName,
    mimeType: 'application/pdf',
    appProperties: {
      [APP_TAG_KEY]: APP_TAG_VALUE,
      gnRole: 'pdf',
      gnDocKey: opts.docKey,
      gnHash: opts.contentHash,
    },
  };
  if (!targetId) {
    metadata.parents = [opts.folders.pdfsFolderId];
  }

  if (opts.bytes.byteLength > MULTIPART_THRESHOLD_BYTES) {
    return uploadResumableBinary({
      accessToken: opts.accessToken,
      fileId: targetId,
      metadata,
      bytes: opts.bytes,
      mimeType: 'application/pdf',
      onProgress: opts.onProgress,
    });
  }

  const pdfBlob = new Blob([toArrayBuffer(opts.bytes)], { type: 'application/pdf' });
  const uploaded = await uploadMultipartFile({
    accessToken: opts.accessToken,
    fileId: targetId,
    metadata,
    body: pdfBlob,
    mimeType: 'application/pdf',
  });
  opts.onProgress?.(100);
  return uploaded;
}

/**
 * Upload or update structured notebook/PDF annotation JSON in GoodNotes Cloud/notebooks/.
 */
export async function uploadAnnotationJsonToDrive(opts: {
  accessToken: string;
  folders: DriveFolderStructure;
  doc: StructuredCloudAnnotationDoc;
  existingFileId?: string;
}): Promise<DriveFileMeta> {
  let targetId = opts.existingFileId;
  if (targetId) {
    const existing = await getDriveFileMetadata(opts.accessToken, targetId);
    if (!existing) targetId = undefined;
  }
  if (!targetId) {
    const found = await findDriveFileByDocKey(
      opts.accessToken,
      opts.folders.notebooksFolderId,
      'annotation',
      opts.doc.docKey
    );
    targetId = found?.id;
  }

  const fileName = sanitizeDriveFileName(opts.doc.name.replace(/\.pdf$/i, ''), '.gn.json');
  const metadata: Record<string, unknown> = {
    name: fileName,
    mimeType: 'application/json',
    appProperties: {
      [APP_TAG_KEY]: APP_TAG_VALUE,
      gnRole: 'annotation',
      gnDocKey: opts.doc.docKey,
      gnDocKind: opts.doc.kind,
      gnDocName: opts.doc.name.slice(0, 90),
      gnPageCount: String(opts.doc.pages.length),
      gnTemplate: opts.doc.template,
      gnCoverColor: opts.doc.coverColor,
      gnSyncVersion: String(opts.doc.syncVersion),
      gnHash: opts.doc.contentHash,
    },
  };
  if (!targetId) {
    metadata.parents = [opts.folders.notebooksFolderId];
  }

  const jsonBlob = new Blob([JSON.stringify(opts.doc)], { type: 'application/json' });
  return uploadMultipartFile({
    accessToken: opts.accessToken,
    fileId: targetId,
    metadata,
    body: jsonBlob,
    mimeType: 'application/json',
  });
}

/**
 * Upload deduplicated image attachment into GoodNotes Cloud/attachments/.
 */
export async function uploadAttachmentToDrive(opts: {
  accessToken: string;
  folders: DriveFolderStructure;
  attachmentId: string;
  docKey: string;
  mimeType: string;
  bytes: Uint8Array;
  contentHash: string;
}): Promise<DriveFileMeta> {
  const existing = await findDriveFileByDocKey(
    opts.accessToken,
    opts.folders.attachmentsFolderId,
    'attachment',
    opts.attachmentId
  );
  if (existing && existing.appProperties?.gnHash === opts.contentHash) {
    return existing;
  }

  const ext = opts.mimeType.includes('jpeg')
    ? '.jpg'
    : opts.mimeType.includes('webp')
      ? '.webp'
      : '.png';
  const metadata: Record<string, unknown> = {
    name: `${opts.attachmentId}${ext}`,
    mimeType: opts.mimeType,
    appProperties: {
      [APP_TAG_KEY]: APP_TAG_VALUE,
      gnRole: 'attachment',
      gnAttachmentId: opts.attachmentId,
      gnDocKey: opts.docKey,
      gnHash: opts.contentHash,
    },
  };
  if (!existing) {
    metadata.parents = [opts.folders.attachmentsFolderId];
  }

  const blob = new Blob([toArrayBuffer(opts.bytes)], { type: opts.mimeType });
  return uploadMultipartFile({
    accessToken: opts.accessToken,
    fileId: existing?.id,
    metadata,
    body: blob,
    mimeType: opts.mimeType,
  });
}

/**
 * Create a timestamped safety backup JSON inside GoodNotes Cloud/backups/.
 */
export async function createDriveBackupSnapshot(opts: {
  accessToken: string;
  folders: DriveFolderStructure;
  doc: StructuredCloudAnnotationDoc;
  reason: 'conflict' | 'manual';
}): Promise<DriveFileMeta> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const baseName = opts.doc.name.replace(/\.pdf$/i, '');
  const fileName = sanitizeDriveFileName(`${baseName}__${opts.reason}_${stamp}`, '.backup.json');
  const metadata: Record<string, unknown> = {
    name: fileName,
    mimeType: 'application/json',
    parents: [opts.folders.backupsFolderId],
    appProperties: {
      [APP_TAG_KEY]: APP_TAG_VALUE,
      gnRole: 'backup',
      gnDocKey: opts.doc.docKey,
      gnBackupReason: opts.reason,
    },
  };
  const blob = new Blob([JSON.stringify(opts.doc)], { type: 'application/json' });
  return uploadMultipartFile({
    accessToken: opts.accessToken,
    metadata,
    body: blob,
    mimeType: 'application/json',
  });
}

export async function downloadDriveFileBytes(
  accessToken: string,
  fileId: string
): Promise<Uint8Array> {
  const res = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`,
    accessToken
  );
  const buf = await res.arrayBuffer();
  return new Uint8Array(buf);
}

export async function downloadAnnotationJsonFromDrive(
  accessToken: string,
  fileId: string
): Promise<StructuredCloudAnnotationDoc | null> {
  const res = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`,
    accessToken
  );
  const json = (await res.json()) as unknown;
  return parseStructuredAnnotationDoc(json);
}

export async function listDriveCatalog(
  accessToken: string,
  folders: DriveFolderStructure
): Promise<{
  catalog: RemoteCatalogDoc[];
  annotationMetaByDocKey: Map<string, DriveFileMeta>;
  pdfMetaByDocKey: Map<string, DriveFileMeta>;
}> {
  const [pdfFiles, annotationFiles] = await Promise.all([
    listFilesQuery(
      accessToken,
      `'${escapeDriveQueryValue(folders.pdfsFolderId)}' in parents and trashed = false`,
      'files(id,name,mimeType,modifiedTime,size,appProperties)',
      100,
      10
    ),
    listFilesQuery(
      accessToken,
      `'${escapeDriveQueryValue(folders.notebooksFolderId)}' in parents and trashed = false`,
      'files(id,name,mimeType,modifiedTime,size,appProperties)',
      100,
      10
    ),
  ]);

  const byDocKey = new Map<string, RemoteCatalogDoc>();
  const annotationMetaByDocKey = new Map<string, DriveFileMeta>();
  const pdfMetaByDocKey = new Map<string, DriveFileMeta>();

  for (const file of pdfFiles) {
    const docKey = file.appProperties?.gnDocKey;
    if (!docKey) continue;
    pdfMetaByDocKey.set(docKey, file);
    const updatedAt = Date.parse(file.modifiedTime) || Date.now();
    byDocKey.set(docKey, {
      docKey,
      name: file.name,
      kind: 'pdf',
      updatedAt,
      drivePdfFileId: file.id,
      byteLength: file.size ? Number(file.size) : undefined,
    });
  }

  for (const file of annotationFiles) {
    const docKey = file.appProperties?.gnDocKey;
    if (!docKey) continue;
    annotationMetaByDocKey.set(docKey, file);
    const updatedAt = Date.parse(file.modifiedTime) || Date.now();
    const existing = byDocKey.get(docKey);
    const pageCount = file.appProperties?.gnPageCount
      ? Number(file.appProperties.gnPageCount)
      : undefined;
    const kind =
      existing?.kind ??
      (file.appProperties?.gnDocKind === 'notebook' ? 'notebook' : 'pdf');
    byDocKey.set(docKey, {
      docKey,
      name: existing?.name || file.appProperties?.gnDocName || file.name.replace(/\.gn\.json$/i, ''),
      kind,
      template: (file.appProperties?.gnTemplate as RemoteCatalogDoc['template']) ?? 'blank',
      coverColor: file.appProperties?.gnCoverColor,
      pageCount: pageCount && Number.isFinite(pageCount) ? pageCount : existing?.pageCount,
      updatedAt: Math.max(existing?.updatedAt ?? 0, updatedAt),
      drivePdfFileId: existing?.drivePdfFileId,
      driveMetaFileId: file.id,
      byteLength: existing?.byteLength,
    });
  }

  return {
    catalog: [...byDocKey.values()],
    annotationMetaByDocKey,
    pdfMetaByDocKey,
  };
}

/**
 * Permanently deletes a Drive file by ID.
 * Caller MUST obtain explicit user confirmation in UI before invoking this function.
 */
export async function deleteDriveFile(accessToken: string, fileId: string): Promise<void> {
  await driveFetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`, accessToken, {
    method: 'DELETE',
  });
}
