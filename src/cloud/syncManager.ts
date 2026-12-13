import type { GoogleAccountProfile } from './googleAuth';
import {
  createDriveBackupSnapshot,
  deleteDriveFile,
  downloadAnnotationJsonFromDrive,
  downloadDriveFileBytes,
  DriveApiError,
  ensureAppFolderStructure,
  findDriveFileByDocKey,
  getDriveFileMetadata,
  listDriveCatalog,
  uploadAnnotationJsonToDrive,
  uploadAttachmentToDrive,
  uploadPdfToDrive,
  type DriveFolderStructure,
} from './googleDriveApi';
import {
  buildStructuredAnnotationDoc,
  computeBackoffMs,
  computeFastDigest,
  countAnnotationsInPayload,
  detectSyncConflict,
  extractAttachmentsFromPayload,
  listReferencedAttachmentIds,
  rehydrateAttachmentsInPayload,
  type RemoteCatalogDoc,
  type StructuredCloudAnnotationDoc,
} from './syncCore';
import {
  saveNotebookToStorage,
  type PersistedNotebookPayload,
} from '../pad/persistence';
import type { PaperTemplate } from '../pad/types';
import {
  clearSyncJobsForDoc,
  deleteLocalAnnotation,
  deleteLocalMeta,
  deleteLocalPdf,
  getLocalAnnotation,
  getLocalAttachment,
  getLocalMeta,
  getLocalPdf,
  listLocalAnnotationSummaries,
  listLocalPdfs,
  listSyncJobs,
  putLocalAnnotation,
  putLocalAttachment,
  putLocalMeta,
  putLocalPdf,
  putSyncJob,
  removeSyncJob,
  type LocalAnnotationRecord,
  type SyncQueueJob,
} from '../storage/localDb';

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'token-expired';
export type CloudSyncStatus = 'idle' | 'saving-local' | 'syncing' | 'offline' | 'error' | 'conflict';

export interface SyncConflictItem {
  id: string;
  docKey: string;
  name: string;
  kind: 'pdf' | 'notebook';
  localUpdatedAt: number;
  remoteModifiedTime: string;
  remoteDriveFileId: string;
  localSummary: ReturnType<typeof countAnnotationsInPayload>;
  remoteSummary: ReturnType<typeof countAnnotationsInPayload>;
  remoteDoc: StructuredCloudAnnotationDoc;
}

export interface CloudFileSummary {
  docKey: string;
  name: string;
  kind: 'pdf' | 'notebook';
  hasLocalPdf: boolean;
  hasLocalAnnotations: boolean;
  drivePdfFileId?: string;
  driveMetaFileId?: string;
  byteLength?: number;
  updatedAt: number;
  lastSyncedAt?: number;
  dirty: boolean;
  hasConflict: boolean;
}

export interface CloudSyncSnapshot {
  connectionStatus: ConnectionStatus;
  user: GoogleAccountProfile | null;
  isOnline: boolean;
  syncStatus: CloudSyncStatus;
  lastSyncedAt: number | null;
  pendingCount: number;
  activeOperation: string | null;
  error: string | null;
  errorAction: { label: string; url: string } | null;
  conflicts: SyncConflictItem[];
  foldersReady: boolean;
  localCacheStats: {
    pdfCount: number;
    annotationCount: number;
    totalBytes: number;
  };
  files: CloudFileSummary[];
}

export interface RemoteCatalogUpdatePayload {
  catalog: RemoteCatalogDoc[];
  localPdfKeys: Set<string>;
  pendingDocKeys: Set<string>;
  conflictDocKeys: Set<string>;
}

const META_FOLDERS_KEY = 'drive_folders_v1';
const META_LAST_SYNC_KEY = 'drive_last_synced_at_v1';

class CloudSyncManager {
  private listeners = new Set<() => void>();
  private catalogListeners = new Set<(payload: RemoteCatalogUpdatePayload) => void>();
  private remoteReloadListeners = new Set<
    (docKey: string, payload: PersistedNotebookPayload) => void
  >();
  private copyCreatedListeners = new Set<
    (opts: {
      docKey: string;
      name: string;
      kind: 'pdf' | 'notebook';
      template: PaperTemplate;
      coverColor: string;
      pageCount: number;
    }) => void
  >();

  private authUnsub: (() => void) | null = null;
  private authMod: typeof import('./googleAuth') | null = null;
  private authModulePromise: Promise<typeof import('./googleAuth')> | null = null;
  private folders: DriveFolderStructure | null = null;
  private syncInFlight: Promise<void> | null = null;
  private resyncRequested = false;
  private retryTimer: number | null = null;
  private initialized = false;
  private latestCatalog: RemoteCatalogDoc[] = [];

  private snapshot: CloudSyncSnapshot = {
    connectionStatus: 'disconnected',
    user: null,
    isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
    syncStatus: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'idle',
    lastSyncedAt: null,
    pendingCount: 0,
    activeOperation: null,
    error: null,
    errorAction: null,
    conflicts: [],
    foldersReady: false,
    localCacheStats: { pdfCount: 0, annotationCount: 0, totalBytes: 0 },
    files: [],
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  onCatalogUpdate = (
    listener: (payload: RemoteCatalogUpdatePayload) => void
  ): (() => void) => {
    this.catalogListeners.add(listener);
    return () => {
      this.catalogListeners.delete(listener);
    };
  };

  onRemoteReload = (
    listener: (docKey: string, payload: PersistedNotebookPayload) => void
  ): (() => void) => {
    this.remoteReloadListeners.add(listener);
    return () => {
      this.remoteReloadListeners.delete(listener);
    };
  };

  onCopyCreated = (
    listener: (opts: {
      docKey: string;
      name: string;
      kind: 'pdf' | 'notebook';
      template: PaperTemplate;
      coverColor: string;
      pageCount: number;
    }) => void
  ): (() => void) => {
    this.copyCreatedListeners.add(listener);
    return () => {
      this.copyCreatedListeners.delete(listener);
    };
  };

  getSnapshot = (): CloudSyncSnapshot => this.snapshot;

  private emit(patch: Partial<CloudSyncSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) {
      listener();
    }
  }

  private async loadAuthModule() {
    if (this.authMod) return this.authMod;
    if (!this.authModulePromise) {
      this.authModulePromise = import('./googleAuth').then((mod) => {
        this.authMod = mod;
        return mod;
      });
    }
    return this.authModulePromise;
  }

  /**
   * Eagerly preload Firebase Auth so tapping "Sign in with Google" invokes
   * signInWithPopup synchronously inside the user gesture (critical on iPad Safari).
   */
  preloadAuth(): void {
    void this.attachAuthListener();
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.handleOnlineChange);
      window.addEventListener('offline', this.handleOnlineChange);
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }

    const [savedFolders, savedLastSync] = await Promise.all([
      getLocalMeta<DriveFolderStructure>(META_FOLDERS_KEY),
      getLocalMeta<number>(META_LAST_SYNC_KEY),
    ]);
    if (savedFolders) {
      this.folders = savedFolders;
    }
    if (typeof savedLastSync === 'number') {
      this.emit({ lastSyncedAt: savedLastSync, foldersReady: Boolean(savedFolders) });
    }

    await this.refreshLocalSummary();

    // Defer Firebase Auth listener initialization slightly so initial PDF paint stays instant
    window.setTimeout(() => {
      void this.attachAuthListener();
    }, 350);
  }

  private async attachAuthListener(): Promise<void> {
    try {
      const authMod = await this.loadAuthModule();
      if (this.authUnsub) return;
      this.authUnsub = authMod.initGoogleAuth(
        (profile) => {
          this.emit({
            connectionStatus: 'connected',
            user: profile,
            error: null,
            errorAction: null,
          });
          void this.syncNow();
        },
        (signedInProfile) => {
          if (signedInProfile) {
            // Firebase remembers user identity across reloads, but OAuth Drive access token is in-memory only.
            this.emit({
              connectionStatus: 'token-expired',
              user: signedInProfile,
            });
          } else {
            this.emit({
              connectionStatus: 'disconnected',
              user: null,
              foldersReady: false,
            });
          }
        }
      );
    } catch {
      // Offline or blocked script — local IndexedDB mode continues working cleanly
    }
  }

  private handleOnlineChange = (): void => {
    const online = typeof navigator !== 'undefined' ? navigator.onLine : true;
    this.emit({
      isOnline: online,
      syncStatus: online
        ? this.snapshot.conflicts.length > 0
          ? 'conflict'
          : 'idle'
        : 'offline',
    });
    if (online && this.snapshot.connectionStatus === 'connected') {
      void this.syncNow();
    }
  };

  private handleVisibilityChange = (): void => {
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible' &&
      this.snapshot.connectionStatus === 'connected' &&
      this.snapshot.isOnline
    ) {
      void this.syncNow();
    }
  };

  /**
   * Connect or reconnect user's Google account with minimal `drive.file` scope.
   */
  async connectGoogleDrive(forceAccountPicker = false): Promise<boolean> {
    this.emit({ connectionStatus: 'connecting', error: null, errorAction: null });
    try {
      // If auth module is already preloaded, start signInWithPopup immediately in the
      // same user-click turn so Safari / iPadOS never drops the popup gesture token.
      const authMod = this.authMod ?? (await this.loadAuthModule());
      const signInPromise = authMod.googleSignIn({ forceAccountPicker });
      void this.attachAuthListener();
      const { profile } = await signInPromise;
      this.emit({
        connectionStatus: 'connected',
        user: profile,
        error: null,
        errorAction: null,
      });
      await this.syncNow();
      return true;
    } catch (err) {
      const authMod = this.authMod;
      const formatted = authMod
        ? authMod.formatGoogleAuthError(err)
        : {
            message: err instanceof Error ? err.message : 'Could not connect to Google Drive.',
          };
      const currentProfile = this.snapshot.user;
      this.emit({
        connectionStatus: currentProfile ? 'token-expired' : 'disconnected',
        error: formatted.message,
        errorAction:
          formatted.actionLabel && formatted.actionUrl
            ? { label: formatted.actionLabel, url: formatted.actionUrl }
            : null,
      });
      return false;
    }
  }

  /**
   * Disconnect Google Drive account cleanly without wiping local offline IndexedDB cache.
   */
  async disconnectGoogleDrive(): Promise<void> {
    try {
      const authMod = await this.loadAuthModule();
      await authMod.googleSignOut();
    } catch {
      // ignore sign-out network error
    }
    this.folders = null;
    this.latestCatalog = [];
    this.resyncRequested = false;
    await deleteLocalMeta(META_FOLDERS_KEY);
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.emit({
      connectionStatus: 'disconnected',
      user: null,
      syncStatus: this.snapshot.isOnline ? 'idle' : 'offline',
      activeOperation: null,
      error: null,
      errorAction: null,
      conflicts: [],
      foldersReady: false,
    });
    await this.refreshLocalSummary();
  }

  private async getValidToken(): Promise<string | null> {
    const authMod = await this.loadAuthModule();
    return authMod.getAccessToken();
  }

  private async handleDriveError(err: unknown, context: string): Promise<boolean> {
    if (err instanceof DriveApiError && err.isAuthError) {
      const authMod = await this.loadAuthModule();
      authMod.clearAccessToken();
      this.emit({
        connectionStatus: 'token-expired',
        syncStatus: 'error',
        activeOperation: null,
        error: 'Google Drive session expired. Tap Reconnect to resume cloud sync.',
        errorAction: null,
      });
      return false;
    }
    const msg = err instanceof Error ? err.message : `${context} failed.`;
    this.emit({
      syncStatus: this.snapshot.isOnline ? 'error' : 'offline',
      activeOperation: null,
      error: msg,
      errorAction: null,
    });
    return err instanceof DriveApiError ? err.isRetryable : true;
  }

  /**
   * Persist original PDF binary locally in IndexedDB (instant offline access!)
   * and enqueue background Drive upload if connected.
   */
  async savePdfLocallyAndQueue(opts: {
    docKey: string;
    name: string;
    bytes: Uint8Array;
    skipCloudUpload?: boolean;
  }): Promise<void> {
    const contentHash = computeFastDigest(opts.bytes);
    const existing = await getLocalPdf(opts.docKey);
    await putLocalPdf({
      docKey: opts.docKey,
      name: opts.name,
      bytes: opts.bytes,
      contentHash,
      updatedAt: Date.now(),
      driveFileId: existing?.driveFileId,
      driveModifiedTime: existing?.driveModifiedTime,
      syncedHash: existing?.syncedHash,
    });

    if (!opts.skipCloudUpload && existing?.syncedHash !== contentHash) {
      const job: SyncQueueJob = {
        id: `pdf::${opts.docKey}`,
        docKey: opts.docKey,
        op: 'upload-pdf',
        attempts: 0,
        nextRetryAt: 0,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      await putSyncJob(job);
    }

    await this.refreshLocalSummary();

    if (
      !opts.skipCloudUpload &&
      this.snapshot.connectionStatus === 'connected' &&
      this.snapshot.isOnline
    ) {
      void this.syncNow();
    }
  }

  /**
   * Persist structured annotations + extracted attachments locally in IndexedDB immediately
   * and enqueue background Google Drive sync.
   */
  async saveNotebookLocallyAndQueue(opts: {
    docKey: string;
    name: string;
    kind: 'pdf' | 'notebook';
    payload: PersistedNotebookPayload;
  }): Promise<boolean> {
    this.emit({
      syncStatus: this.snapshot.isOnline ? 'saving-local' : 'offline',
    });

    const { strippedPayload, attachments } = extractAttachmentsFromPayload(opts.payload);

    // Store binary image attachments separately in IndexedDB
    for (const att of attachments) {
      const existingAtt = await getLocalAttachment(att.id);
      if (!existingAtt || existingAtt.contentHash !== att.contentHash) {
        await putLocalAttachment({
          id: att.id,
          docKey: opts.docKey,
          mimeType: att.mimeType,
          bytes: att.bytes,
          contentHash: att.contentHash,
          driveFileId: existingAtt?.driveFileId,
          updatedAt: Date.now(),
        });
        await putSyncJob({
          id: `att::${att.id}`,
          docKey: opts.docKey,
          op: 'upload-attachment',
          attachmentId: att.id,
          attempts: 0,
          nextRetryAt: 0,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
      }
    }

    const serializedForHash = JSON.stringify({
      pages: strippedPayload.pages,
      annotationsByPage: strippedPayload.annotationsByPage,
    });
    const contentHash = computeFastDigest(serializedForHash);
    const prev = await getLocalAnnotation(opts.docKey);
    const nextLocalVersion = (prev?.localVersion ?? 0) + 1;

    const record: LocalAnnotationRecord = {
      docKey: opts.docKey,
      name: opts.name,
      kind: opts.kind,
      payload: strippedPayload,
      contentHash,
      localVersion: nextLocalVersion,
      syncedVersion: prev?.syncedVersion ?? 0,
      syncedHash: prev?.syncedHash,
      syncedModifiedTime: prev?.syncedModifiedTime,
      driveFileId: prev?.driveFileId,
      dirty: prev?.syncedHash !== contentHash,
      updatedAt: opts.payload.savedAt || Date.now(),
      lastSyncedAt: prev?.lastSyncedAt,
    };

    const storedInIdb = await putLocalAnnotation(record);

    // Light mirror to legacy localStorage ONLY when tiny (< 250 KB) so we never trip iPad Safari 5MB quota
    if (serializedForHash.length < 250_000) {
      saveNotebookToStorage(strippedPayload);
    }

    if (record.dirty) {
      await putSyncJob({
        id: `ann::${opts.docKey}`,
        docKey: opts.docKey,
        op: 'upload-annotations',
        attempts: 0,
        nextRetryAt: 0,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    }

    await this.refreshLocalSummary();

    if (this.snapshot.connectionStatus === 'connected' && this.snapshot.isOnline) {
      void this.syncNow();
    } else {
      this.emit({
        syncStatus: this.snapshot.isOnline
          ? this.snapshot.conflicts.length > 0
            ? 'conflict'
            : 'idle'
          : 'offline',
      });
    }

    return storedInIdb;
  }

  /**
   * Load original PDF binary from IndexedDB first (offline-fast!),
   * falling back to downloading from Google Drive and caching locally.
   */
  async loadPdfBytesWithCloudFallback(
    docKey: string,
    drivePdfFileId?: string,
    name?: string
  ): Promise<Uint8Array | null> {
    const local = await getLocalPdf(docKey);
    if (local && local.bytes.byteLength > 0) {
      return new Uint8Array(local.bytes.slice(0));
    }

    const token = await this.getValidToken();
    if (!token || !this.snapshot.isOnline) {
      return null;
    }

    try {
      let fileId = drivePdfFileId;
      if (!fileId) {
        const folders = await ensureAppFolderStructure(token, this.folders);
        this.folders = folders;
        await putLocalMeta(META_FOLDERS_KEY, folders);
        const found = await findDriveFileByDocKey(token, folders.pdfsFolderId, 'pdf', docKey);
        fileId = found?.id;
      }
      if (!fileId) return null;

      this.emit({
        syncStatus: 'syncing',
        activeOperation: `Downloading ${name || 'PDF'} from Google Drive…`,
      });
      const bytes = await downloadDriveFileBytes(token, fileId);
      const hash = computeFastDigest(bytes);
      await putLocalPdf({
        docKey,
        name: name || docKey,
        bytes,
        contentHash: hash,
        updatedAt: Date.now(),
        driveFileId: fileId,
        syncedHash: hash,
      });
      await this.refreshLocalSummary();
      this.emit({ syncStatus: 'idle', activeOperation: null });
      return bytes;
    } catch (err) {
      await this.handleDriveError(err, 'Download PDF');
      return null;
    }
  }

  /**
   * Load structured annotations from IndexedDB (migrating legacy localStorage automatically)
   * and rehydrate binary attachments (downloading from Drive if missing locally).
   */
  async loadNotebookWithCloudFallback(
    docKey: string,
    driveMetaFileId?: string
  ): Promise<PersistedNotebookPayload | null> {
    let record = await getLocalAnnotation(docKey);

    if (!record && this.snapshot.isOnline) {
      const token = await this.getValidToken();
      if (token) {
        try {
          let fileId = driveMetaFileId;
          if (!fileId) {
            const folders = await ensureAppFolderStructure(token, this.folders);
            this.folders = folders;
            const found = await findDriveFileByDocKey(
              token,
              folders.notebooksFolderId,
              'annotation',
              docKey
            );
            fileId = found?.id;
          }
          if (fileId) {
            const remoteMeta = await getDriveFileMetadata(token, fileId);
            const cloudDoc = await downloadAnnotationJsonFromDrive(token, fileId);
            if (cloudDoc) {
              record = {
                docKey,
                name: cloudDoc.name,
                kind: cloudDoc.kind,
                payload: {
                  version: 1,
                  savedAt: cloudDoc.savedAt,
                  documentKey: docKey,
                  pages: cloudDoc.pages,
                  annotationsByPage: cloudDoc.annotationsByPage,
                },
                contentHash: cloudDoc.contentHash,
                localVersion: cloudDoc.syncVersion,
                syncedVersion: cloudDoc.syncVersion,
                syncedHash: cloudDoc.contentHash,
                syncedModifiedTime: remoteMeta?.modifiedTime,
                driveFileId: fileId,
                dirty: false,
                updatedAt: cloudDoc.savedAt,
                lastSyncedAt: Date.now(),
              };
              await putLocalAnnotation(record);
            }
          }
        } catch (err) {
          await this.handleDriveError(err, 'Load annotations from Drive');
        }
      }
    }

    if (!record) return null;
    return this.rehydratePayloadAttachments(record.payload);
  }

  private async rehydratePayloadAttachments(
    payload: PersistedNotebookPayload
  ): Promise<PersistedNotebookPayload> {
    const attIds = listReferencedAttachmentIds(payload);
    if (attIds.length === 0) return payload;

    const lookup = new Map<string, { mimeType: string; bytes: Uint8Array }>();
    const token = await this.getValidToken();

    for (const attId of attIds) {
      const localAtt = await getLocalAttachment(attId);
      if (localAtt) {
        lookup.set(attId, {
          mimeType: localAtt.mimeType,
          bytes: new Uint8Array(localAtt.bytes.slice(0)),
        });
        continue;
      }

      // Download missing attachment from Drive attachments/ folder if connected
      if (token && this.snapshot.isOnline) {
        try {
          const folders = await ensureAppFolderStructure(token, this.folders);
          this.folders = folders;
          const found = await findDriveFileByDocKey(
            token,
            folders.attachmentsFolderId,
            'attachment',
            attId
          );
          if (found) {
            const bytes = await downloadDriveFileBytes(token, found.id);
            const mimeType = found.mimeType || 'image/png';
            await putLocalAttachment({
              id: attId,
              docKey: payload.documentKey,
              mimeType,
              bytes,
              contentHash: found.appProperties?.gnHash || computeFastDigest(bytes),
              driveFileId: found.id,
              updatedAt: Date.now(),
            });
            lookup.set(attId, { mimeType, bytes });
          }
        } catch {
          // Best-effort attachment hydration
        }
      }
    }

    return rehydrateAttachmentsInPayload(payload, lookup);
  }

  /**
   * Main bidirectional synchronization pass:
   *  1. Ensure dedicated GoodNotes Cloud folder tree (deduplicated)
   *  2. Inspect remote catalog & detect remote-newer changes or conflicts
   *  3. Process pending upload queue (attachments -> PDFs -> annotations) with conflict protection & retry backoff
   */
  async syncNow(forceRetryAll = false): Promise<void> {
    if (this.syncInFlight) {
      // Remember that a new edit/trigger arrived mid-sync so we run one clean follow-up pass right after!
      this.resyncRequested = true;
      return this.syncInFlight;
    }
    if (!this.snapshot.isOnline) {
      this.emit({ syncStatus: 'offline' });
      return;
    }

    const token = await this.getValidToken();
    if (!token) {
      if (this.snapshot.user) {
        this.emit({ connectionStatus: 'token-expired' });
      }
      return;
    }

    this.resyncRequested = false;
    this.syncInFlight = this.runSyncPass(token, forceRetryAll);
    try {
      await this.syncInFlight;
    } finally {
      this.syncInFlight = null;
    }

    if (
      this.resyncRequested &&
      this.snapshot.connectionStatus === 'connected' &&
      this.snapshot.isOnline
    ) {
      this.resyncRequested = false;
      void this.syncNow(false);
    }
  }

  private async runSyncPass(token: string, forceRetryAll: boolean): Promise<void> {
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }

    this.emit({
      syncStatus: 'syncing',
      activeOperation: 'Checking GoodNotes Cloud folder…',
      error: null,
    });

    try {
      const folders = await ensureAppFolderStructure(token, this.folders);
      this.folders = folders;
      await putLocalMeta(META_FOLDERS_KEY, folders);
      this.emit({ foldersReady: true });

      // Step 1: Pull remote catalog from pdfs/ and notebooks/
      this.emit({ activeOperation: 'Checking Google Drive changes…' });
      const { catalog, annotationMetaByDocKey, pdfMetaByDocKey } = await listDriveCatalog(
        token,
        folders
      );
      this.latestCatalog = catalog;

      // Reconcile remote annotations with local IndexedDB records (NEVER overwrite newer data silently!)
      const nextConflicts = new Map<string, SyncConflictItem>(
        this.snapshot.conflicts.map((c) => [c.docKey, c])
      );

      for (const [docKey, remoteMeta] of annotationMetaByDocKey.entries()) {
        const localRec = await getLocalAnnotation(docKey);
        const remoteComparable = {
          driveFileId: remoteMeta.id,
          modifiedTime: remoteMeta.modifiedTime,
          syncVersion: Number(remoteMeta.appProperties?.gnSyncVersion ?? 1) || 1,
          contentHash: remoteMeta.appProperties?.gnHash,
        };
        const decision = detectSyncConflict(
          localRec
            ? {
                dirty: localRec.dirty,
                contentHash: localRec.contentHash,
                syncedVersion: localRec.syncedVersion,
                syncedHash: localRec.syncedHash,
                syncedModifiedTime: localRec.syncedModifiedTime,
                updatedAt: localRec.updatedAt,
              }
            : null,
          remoteComparable
        );

        if (decision === 'in-sync') {
          nextConflicts.delete(docKey);
          if (localRec && (localRec.driveFileId !== remoteMeta.id || localRec.dirty)) {
            await putLocalAnnotation({
              ...localRec,
              driveFileId: remoteMeta.id,
              syncedModifiedTime: remoteMeta.modifiedTime,
              syncedVersion: Math.max(localRec.syncedVersion, remoteComparable.syncVersion),
              syncedHash: localRec.contentHash,
              dirty: false,
              lastSyncedAt: Date.now(),
            });
          }
        } else if (decision === 'pull-remote') {
          nextConflicts.delete(docKey);
          const remoteDoc = await downloadAnnotationJsonFromDrive(token, remoteMeta.id);
          if (remoteDoc) {
            const pulled: LocalAnnotationRecord = {
              docKey,
              name: remoteDoc.name,
              kind: remoteDoc.kind,
              payload: {
                version: 1,
                savedAt: remoteDoc.savedAt,
                documentKey: docKey,
                pages: remoteDoc.pages,
                annotationsByPage: remoteDoc.annotationsByPage,
              },
              contentHash: remoteDoc.contentHash,
              localVersion: remoteDoc.syncVersion,
              syncedVersion: remoteDoc.syncVersion,
              syncedHash: remoteDoc.contentHash,
              syncedModifiedTime: remoteMeta.modifiedTime,
              driveFileId: remoteMeta.id,
              dirty: false,
              updatedAt: remoteDoc.savedAt,
              lastSyncedAt: Date.now(),
            };
            await putLocalAnnotation(pulled);
            const rehydrated = await this.rehydratePayloadAttachments(pulled.payload);
            for (const listener of this.remoteReloadListeners) {
              listener(docKey, rehydrated);
            }
          }
        } else if (decision === 'conflict' && localRec) {
          const remoteDoc = await downloadAnnotationJsonFromDrive(token, remoteMeta.id);
          if (remoteDoc) {
            const remotePayload: PersistedNotebookPayload = {
              version: 1,
              savedAt: remoteDoc.savedAt,
              documentKey: docKey,
              pages: remoteDoc.pages,
              annotationsByPage: remoteDoc.annotationsByPage,
            };
            nextConflicts.set(docKey, {
              id: `conflict::${docKey}`,
              docKey,
              name: localRec.name || remoteDoc.name,
              kind: localRec.kind,
              localUpdatedAt: localRec.updatedAt,
              remoteModifiedTime: remoteMeta.modifiedTime,
              remoteDriveFileId: remoteMeta.id,
              localSummary: countAnnotationsInPayload(localRec.payload),
              remoteSummary: countAnnotationsInPayload(remotePayload),
              remoteDoc,
            });
          }
        }
      }

      // Step 2: Process pending upload queue (attachments first -> PDFs -> annotations)
      const jobs = await listSyncJobs();
      const orderedJobs = [...jobs].sort((a, b) => {
        const weight = (op: SyncQueueJob['op']) =>
          op === 'upload-attachment' ? 0 : op === 'upload-pdf' ? 1 : 2;
        return weight(a.op) - weight(b.op);
      });

      const now = Date.now();
      let earliestNextRetry = Infinity;
      let hadRetryableFailure = false;

      for (const job of orderedJobs) {
        if (!forceRetryAll && job.nextRetryAt > now) {
          earliestNextRetry = Math.min(earliestNextRetry, job.nextRetryAt);
          continue;
        }
        // Never silently push over a document currently flagged in conflict!
        if (nextConflicts.has(job.docKey) && job.op === 'upload-annotations') {
          continue;
        }

        try {
          if (job.op === 'upload-attachment' && job.attachmentId) {
            const att = await getLocalAttachment(job.attachmentId);
            if (!att) {
              await removeSyncJob(job.id);
              continue;
            }
            this.emit({ activeOperation: 'Uploading image attachment…' });
            const uploaded = await uploadAttachmentToDrive({
              accessToken: token,
              folders,
              attachmentId: att.id,
              docKey: att.docKey,
              mimeType: att.mimeType,
              bytes: new Uint8Array(att.bytes.slice(0)),
              contentHash: att.contentHash,
            });
            await putLocalAttachment({
              ...att,
              bytes: att.bytes,
              driveFileId: uploaded.id,
            });
            await removeSyncJob(job.id);
          } else if (job.op === 'upload-pdf') {
            const pdfRec = await getLocalPdf(job.docKey);
            if (!pdfRec) {
              await removeSyncJob(job.id);
              continue;
            }
            const knownDriveId = pdfRec.driveFileId ?? pdfMetaByDocKey.get(job.docKey)?.id;
            this.emit({ activeOperation: `Uploading ${pdfRec.name}…` });
            const uploaded = await uploadPdfToDrive({
              accessToken: token,
              folders,
              docKey: pdfRec.docKey,
              name: pdfRec.name,
              bytes: new Uint8Array(pdfRec.bytes.slice(0)),
              contentHash: pdfRec.contentHash,
              existingFileId: knownDriveId,
              onProgress: (pct) => {
                this.emit({
                  activeOperation: `Uploading ${pdfRec.name} (${pct}%)…`,
                });
              },
            });
            // Guard against concurrent re-import overwriting newer local PDF bytes mid-upload
            const latestPdf = await getLocalPdf(job.docKey);
            if (!latestPdf || latestPdf.contentHash === pdfRec.contentHash) {
              await putLocalPdf({
                ...(latestPdf ?? pdfRec),
                bytes: (latestPdf ?? pdfRec).bytes,
                driveFileId: uploaded.id,
                driveModifiedTime: uploaded.modifiedTime,
                syncedHash: pdfRec.contentHash,
              });
              await removeSyncJob(job.id);
            } else {
              await putLocalPdf({
                ...latestPdf,
                bytes: latestPdf.bytes,
                driveFileId: uploaded.id,
                driveModifiedTime: uploaded.modifiedTime,
                syncedHash: pdfRec.contentHash,
              });
              this.resyncRequested = true;
            }
          } else if (job.op === 'upload-annotations') {
            const annRec = await getLocalAnnotation(job.docKey);
            if (!annRec) {
              await removeSyncJob(job.id);
              continue;
            }
            const remoteMeta =
              annotationMetaByDocKey.get(job.docKey) ??
              (annRec.driveFileId
                ? await getDriveFileMetadata(token, annRec.driveFileId)
                : await findDriveFileByDocKey(
                    token,
                    folders.notebooksFolderId,
                    'annotation',
                    job.docKey
                  ));

            if (remoteMeta) {
              const decision = detectSyncConflict(
                {
                  dirty: annRec.dirty,
                  contentHash: annRec.contentHash,
                  syncedVersion: annRec.syncedVersion,
                  syncedHash: annRec.syncedHash,
                  syncedModifiedTime: annRec.syncedModifiedTime,
                  updatedAt: annRec.updatedAt,
                },
                {
                  driveFileId: remoteMeta.id,
                  modifiedTime: remoteMeta.modifiedTime,
                  syncVersion: Number(remoteMeta.appProperties?.gnSyncVersion ?? 1) || 1,
                  contentHash: remoteMeta.appProperties?.gnHash,
                }
              );

              if (decision === 'conflict') {
                const remoteDoc = await downloadAnnotationJsonFromDrive(token, remoteMeta.id);
                if (remoteDoc) {
                  nextConflicts.set(job.docKey, {
                    id: `conflict::${job.docKey}`,
                    docKey: job.docKey,
                    name: annRec.name,
                    kind: annRec.kind,
                    localUpdatedAt: annRec.updatedAt,
                    remoteModifiedTime: remoteMeta.modifiedTime,
                    remoteDriveFileId: remoteMeta.id,
                    localSummary: countAnnotationsInPayload(annRec.payload),
                    remoteSummary: countAnnotationsInPayload({
                      version: 1,
                      savedAt: remoteDoc.savedAt,
                      documentKey: job.docKey,
                      pages: remoteDoc.pages,
                      annotationsByPage: remoteDoc.annotationsByPage,
                    }),
                    remoteDoc,
                  });
                }
                continue;
              }
            }

            const pdfRec = await getLocalPdf(job.docKey);
            const nextSyncVersion = Math.max(annRec.syncedVersion, annRec.localVersion) + 1;
            const structuredDoc = buildStructuredAnnotationDoc({
              docKey: annRec.docKey,
              name: annRec.name,
              kind: annRec.kind,
              syncVersion: nextSyncVersion,
              contentHash: annRec.contentHash,
              pdfDriveFileId: pdfRec?.driveFileId ?? pdfMetaByDocKey.get(job.docKey)?.id,
              payload: annRec.payload,
            });

            this.emit({ activeOperation: `Syncing notes for ${annRec.name}…` });
            const uploaded = await uploadAnnotationJsonToDrive({
              accessToken: token,
              folders,
              doc: structuredDoc,
              existingFileId: annRec.driveFileId ?? remoteMeta?.id,
            });

            // CRITICAL concurrency guard: re-read latest IndexedDB record before clearing dirty flag
            // so strokes written while this HTTP upload was in-flight are NEVER overwritten!
            const latestAnn = await getLocalAnnotation(job.docKey);
            if (!latestAnn || latestAnn.contentHash === annRec.contentHash) {
              await putLocalAnnotation({
                ...(latestAnn ?? annRec),
                driveFileId: uploaded.id,
                syncedVersion: nextSyncVersion,
                syncedHash: annRec.contentHash,
                syncedModifiedTime: uploaded.modifiedTime,
                dirty: false,
                lastSyncedAt: Date.now(),
              });
              await removeSyncJob(job.id);
            } else {
              // User added newer strokes during upload — preserve newer payload & keep dirty/queued!
              await putLocalAnnotation({
                ...latestAnn,
                driveFileId: uploaded.id,
                syncedVersion: nextSyncVersion,
                syncedHash: annRec.contentHash,
                syncedModifiedTime: uploaded.modifiedTime,
                dirty: true,
                lastSyncedAt: Date.now(),
              });
              this.resyncRequested = true;
            }
          } else {
            await removeSyncJob(job.id);
          }
        } catch (jobErr) {
          if (jobErr instanceof DriveApiError && jobErr.isAuthError) {
            throw jobErr;
          }
          const retryable = jobErr instanceof DriveApiError ? jobErr.isRetryable : true;
          const nextAttempts = job.attempts + 1;
          const delay = computeBackoffMs(nextAttempts);
          const nextRetryAt = Date.now() + delay;
          await putSyncJob({
            ...job,
            attempts: nextAttempts,
            nextRetryAt: retryable ? nextRetryAt : Date.now() + 300_000,
            lastError: jobErr instanceof Error ? jobErr.message : 'Sync failed',
            updatedAt: Date.now(),
          });
          earliestNextRetry = Math.min(earliestNextRetry, nextRetryAt);
          hadRetryableFailure = true;
        }
      }

      // Refresh remote catalog once after uploads so Library receives latest Drive IDs
      const refreshed = await listDriveCatalog(token, folders);
      this.latestCatalog = refreshed.catalog;

      const syncedAt = Date.now();
      await putLocalMeta(META_LAST_SYNC_KEY, syncedAt);

      const conflictsList = [...nextConflicts.values()];
      this.emit({
        lastSyncedAt: syncedAt,
        conflicts: conflictsList,
        activeOperation: null,
        syncStatus:
          conflictsList.length > 0
            ? 'conflict'
            : hadRetryableFailure
              ? 'error'
              : 'idle',
        error: hadRetryableFailure
          ? 'Some uploads failed and will retry automatically.'
          : null,
      });

      await this.refreshLocalSummary();

      if (earliestNextRetry < Infinity && this.snapshot.isOnline) {
        const waitMs = Math.max(1500, earliestNextRetry - Date.now());
        this.retryTimer = window.setTimeout(() => {
          this.retryTimer = null;
          if (this.snapshot.connectionStatus === 'connected' && this.snapshot.isOnline) {
            void this.syncNow();
          }
        }, waitMs);
      }
    } catch (err) {
      await this.handleDriveError(err, 'Google Drive sync');
      await this.refreshLocalSummary();
    }
  }

  /**
   * Resolve a detected sync conflict explicitly chosen by the user.
   */
  async resolveConflict(
    docKey: string,
    resolution: 'keep-local' | 'load-cloud' | 'keep-both'
  ): Promise<void> {
    const conflict = this.snapshot.conflicts.find((c) => c.docKey === docKey);
    if (!conflict) return;

    const token = await this.getValidToken();
    const localRec = await getLocalAnnotation(docKey);

    this.emit({
      syncStatus: 'syncing',
      activeOperation: `Resolving conflict for ${conflict.name}…`,
      error: null,
    });

    try {
      if (resolution === 'keep-local') {
        if (!token || !localRec) {
          throw new Error('Reconnect Google Drive to upload your local version.');
        }
        const folders = await ensureAppFolderStructure(token, this.folders);
        this.folders = folders;

        // Always create a safety backup of the remote cloud version inside backups/ before overwriting!
        await createDriveBackupSnapshot({
          accessToken: token,
          folders,
          doc: conflict.remoteDoc,
          reason: 'conflict',
        });

        const nextSyncVersion =
          Math.max(conflict.remoteDoc.syncVersion, localRec.localVersion) + 1;
        const structuredDoc = buildStructuredAnnotationDoc({
          docKey: localRec.docKey,
          name: localRec.name,
          kind: localRec.kind,
          syncVersion: nextSyncVersion,
          contentHash: localRec.contentHash,
          payload: localRec.payload,
        });

        const uploaded = await uploadAnnotationJsonToDrive({
          accessToken: token,
          folders,
          doc: structuredDoc,
          existingFileId: conflict.remoteDriveFileId,
        });

        await putLocalAnnotation({
          ...localRec,
          driveFileId: uploaded.id,
          syncedVersion: nextSyncVersion,
          syncedHash: localRec.contentHash,
          syncedModifiedTime: uploaded.modifiedTime,
          dirty: false,
          lastSyncedAt: Date.now(),
        });
        await removeSyncJob(`ann::${docKey}`);
      } else if (resolution === 'load-cloud') {
        // Save local version as safety backup in Drive if connected
        if (token && localRec) {
          const folders = await ensureAppFolderStructure(token, this.folders);
          this.folders = folders;
          await createDriveBackupSnapshot({
            accessToken: token,
            folders,
            doc: buildStructuredAnnotationDoc({
              docKey: localRec.docKey,
              name: localRec.name,
              kind: localRec.kind,
              syncVersion: localRec.localVersion,
              contentHash: localRec.contentHash,
              payload: localRec.payload,
            }),
            reason: 'conflict',
          });
        }

        const remotePayload: PersistedNotebookPayload = {
          version: 1,
          savedAt: conflict.remoteDoc.savedAt,
          documentKey: docKey,
          pages: conflict.remoteDoc.pages,
          annotationsByPage: conflict.remoteDoc.annotationsByPage,
        };

        await putLocalAnnotation({
          docKey,
          name: conflict.remoteDoc.name,
          kind: conflict.remoteDoc.kind,
          payload: remotePayload,
          contentHash: conflict.remoteDoc.contentHash,
          localVersion: conflict.remoteDoc.syncVersion,
          syncedVersion: conflict.remoteDoc.syncVersion,
          syncedHash: conflict.remoteDoc.contentHash,
          syncedModifiedTime: conflict.remoteModifiedTime,
          driveFileId: conflict.remoteDriveFileId,
          dirty: false,
          updatedAt: conflict.remoteDoc.savedAt,
          lastSyncedAt: Date.now(),
        });
        await removeSyncJob(`ann::${docKey}`);

        const rehydrated = await this.rehydratePayloadAttachments(remotePayload);
        for (const listener of this.remoteReloadListeners) {
          listener(docKey, rehydrated);
        }
      } else if (resolution === 'keep-both') {
        // Preserve local edits under a new copy docKey, and accept the cloud version on the original docKey
        if (localRec) {
          const stamp = new Date().toLocaleDateString(undefined, {
            month: 'short',
            day: 'numeric',
          });
          const copyName = `${localRec.name.replace(/\.pdf$/i, '')} (Local Copy ${stamp})${
            localRec.kind === 'pdf' ? '.pdf' : ''
          }`;
          const copyDocKey = `gn_web_notebook_v1:${copyName.toLowerCase().trim()}::${localRec.payload.pages.length}::${Date.now()}`;
          const copyPayload: PersistedNotebookPayload = {
            ...localRec.payload,
            documentKey: copyDocKey,
            savedAt: Date.now(),
          };
          await putLocalAnnotation({
            ...localRec,
            docKey: copyDocKey,
            name: copyName,
            payload: copyPayload,
            driveFileId: undefined,
            syncedVersion: 0,
            syncedHash: undefined,
            syncedModifiedTime: undefined,
            dirty: true,
            updatedAt: Date.now(),
          });
          await putSyncJob({
            id: `ann::${copyDocKey}`,
            docKey: copyDocKey,
            op: 'upload-annotations',
            attempts: 0,
            nextRetryAt: 0,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          });

          const localPdf = await getLocalPdf(docKey);
          if (localPdf) {
            await putLocalPdf({
              docKey: copyDocKey,
              name: copyName,
              bytes: localPdf.bytes,
              contentHash: localPdf.contentHash,
              updatedAt: Date.now(),
            });
            await putSyncJob({
              id: `pdf::${copyDocKey}`,
              docKey: copyDocKey,
              op: 'upload-pdf',
              attempts: 0,
              nextRetryAt: 0,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            });
          }

          for (const listener of this.copyCreatedListeners) {
            listener({
              docKey: copyDocKey,
              name: copyName,
              kind: localRec.kind,
              template: localRec.payload.pages[0]?.template ?? 'blank',
              coverColor: '#2563EB',
              pageCount: localRec.payload.pages.length,
            });
          }
        }

        // Load cloud version onto original docKey
        const remotePayload: PersistedNotebookPayload = {
          version: 1,
          savedAt: conflict.remoteDoc.savedAt,
          documentKey: docKey,
          pages: conflict.remoteDoc.pages,
          annotationsByPage: conflict.remoteDoc.annotationsByPage,
        };
        await putLocalAnnotation({
          docKey,
          name: conflict.remoteDoc.name,
          kind: conflict.remoteDoc.kind,
          payload: remotePayload,
          contentHash: conflict.remoteDoc.contentHash,
          localVersion: conflict.remoteDoc.syncVersion,
          syncedVersion: conflict.remoteDoc.syncVersion,
          syncedHash: conflict.remoteDoc.contentHash,
          syncedModifiedTime: conflict.remoteModifiedTime,
          driveFileId: conflict.remoteDriveFileId,
          dirty: false,
          updatedAt: conflict.remoteDoc.savedAt,
          lastSyncedAt: Date.now(),
        });
        await removeSyncJob(`ann::${docKey}`);

        const rehydrated = await this.rehydratePayloadAttachments(remotePayload);
        for (const listener of this.remoteReloadListeners) {
          listener(docKey, rehydrated);
        }
      }

      const remaining = this.snapshot.conflicts.filter((c) => c.docKey !== docKey);
      this.emit({
        conflicts: remaining,
        activeOperation: null,
        syncStatus: remaining.length > 0 ? 'conflict' : 'idle',
      });
      await this.refreshLocalSummary();

      if (resolution === 'keep-both' && token) {
        void this.syncNow();
      }
    } catch (err) {
      await this.handleDriveError(err, 'Resolve conflict');
    }
  }

  /**
   * Create an explicit manual snapshot in GoodNotes Cloud/backups/.
   */
  async createManualBackup(docKey: string): Promise<boolean> {
    const token = await this.getValidToken();
    if (!token) {
      this.emit({ error: 'Connect Google Drive to create a cloud backup.' });
      return false;
    }
    const localRec = await getLocalAnnotation(docKey);
    if (!localRec) {
      this.emit({ error: 'No saved annotations yet for this document.' });
      return false;
    }
    this.emit({
      syncStatus: 'syncing',
      activeOperation: `Creating backup for ${localRec.name}…`,
      error: null,
    });
    try {
      const folders = await ensureAppFolderStructure(token, this.folders);
      this.folders = folders;
      await createDriveBackupSnapshot({
        accessToken: token,
        folders,
        doc: buildStructuredAnnotationDoc({
          docKey: localRec.docKey,
          name: localRec.name,
          kind: localRec.kind,
          syncVersion: localRec.localVersion,
          contentHash: localRec.contentHash,
          payload: localRec.payload,
        }),
        reason: 'manual',
      });
      this.emit({ syncStatus: 'idle', activeOperation: null });
      return true;
    } catch (err) {
      await this.handleDriveError(err, 'Create backup');
      return false;
    }
  }

  /**
   * Delete a document's files from Google Drive (and optionally local IndexedDB cache).
   * MUST ONLY be invoked after explicit user confirmation in UI!
   */
  async deleteDocumentFromCloud(docKey: string, alsoRemoveLocalCache = false): Promise<boolean> {
    const token = await this.getValidToken();
    const fileEntry = this.snapshot.files.find((f) => f.docKey === docKey);

    this.emit({
      syncStatus: 'syncing',
      activeOperation: `Removing ${fileEntry?.name || 'document'} from Google Drive…`,
      error: null,
    });

    try {
      if (token && fileEntry) {
        if (fileEntry.drivePdfFileId) {
          await deleteDriveFile(token, fileEntry.drivePdfFileId);
        }
        if (fileEntry.driveMetaFileId) {
          await deleteDriveFile(token, fileEntry.driveMetaFileId);
        }
      }

      await clearSyncJobsForDoc(docKey);
      if (alsoRemoveLocalCache) {
        await deleteLocalPdf(docKey);
        await deleteLocalAnnotation(docKey);
      } else {
        // Detach cloud references while keeping local offline copy intact
        const localAnn = await getLocalAnnotation(docKey);
        if (localAnn) {
          await putLocalAnnotation({
            ...localAnn,
            driveFileId: undefined,
            syncedVersion: 0,
            syncedHash: undefined,
            syncedModifiedTime: undefined,
            dirty: false,
          });
        }
        const localPdf = await getLocalPdf(docKey);
        if (localPdf) {
          await putLocalPdf({
            ...localPdf,
            bytes: localPdf.bytes,
            driveFileId: undefined,
            driveModifiedTime: undefined,
            syncedHash: undefined,
          });
        }
      }

      this.latestCatalog = this.latestCatalog.filter((c) => c.docKey !== docKey);
      const remainingConflicts = this.snapshot.conflicts.filter((c) => c.docKey !== docKey);
      this.emit({
        conflicts: remainingConflicts,
        activeOperation: null,
        syncStatus: remainingConflicts.length > 0 ? 'conflict' : 'idle',
      });
      await this.refreshLocalSummary();
      return true;
    } catch (err) {
      await this.handleDriveError(err, 'Delete from Google Drive');
      return false;
    }
  }

  /**
   * Rebuilds live counts, pending upload badge, local cache stats, and notifies Library subscribers.
   */
  async refreshLocalSummary(): Promise<void> {
    const [pdfs, annotations, jobs] = await Promise.all([
      listLocalPdfs(),
      listLocalAnnotationSummaries(),
      listSyncJobs(),
    ]);

    let totalBytes = 0;
    for (const pdf of pdfs) {
      totalBytes += pdf.byteLength;
    }
    for (const ann of annotations) {
      totalBytes += Math.max(512, ann.pageCount * 1024);
    }
    const stats = {
      pdfCount: pdfs.length,
      annotationCount: annotations.length,
      totalBytes,
    };

    const localPdfKeys = new Set(pdfs.map((p) => p.docKey));
    const pendingDocKeys = new Set(jobs.map((j) => j.docKey));
    const conflictDocKeys = new Set(this.snapshot.conflicts.map((c) => c.docKey));

    const fileMap = new Map<string, CloudFileSummary>();
    for (const remote of this.latestCatalog) {
      fileMap.set(remote.docKey, {
        docKey: remote.docKey,
        name: remote.name,
        kind: remote.kind,
        hasLocalPdf: localPdfKeys.has(remote.docKey),
        hasLocalAnnotations: false,
        drivePdfFileId: remote.drivePdfFileId,
        driveMetaFileId: remote.driveMetaFileId,
        byteLength: remote.byteLength,
        updatedAt: remote.updatedAt,
        lastSyncedAt: remote.updatedAt,
        dirty: pendingDocKeys.has(remote.docKey),
        hasConflict: conflictDocKeys.has(remote.docKey),
      });
    }

    for (const pdf of pdfs) {
      const existing = fileMap.get(pdf.docKey);
      fileMap.set(pdf.docKey, {
        docKey: pdf.docKey,
        name: existing?.name || pdf.name,
        kind: 'pdf',
        hasLocalPdf: true,
        hasLocalAnnotations: existing?.hasLocalAnnotations ?? false,
        drivePdfFileId: pdf.driveFileId ?? existing?.drivePdfFileId,
        driveMetaFileId: existing?.driveMetaFileId,
        byteLength: pdf.byteLength || existing?.byteLength,
        updatedAt: Math.max(existing?.updatedAt ?? 0, pdf.updatedAt),
        lastSyncedAt: existing?.lastSyncedAt,
        dirty: pendingDocKeys.has(pdf.docKey) || (existing?.dirty ?? false),
        hasConflict: conflictDocKeys.has(pdf.docKey),
      });
    }

    for (const ann of annotations) {
      const existing = fileMap.get(ann.docKey);
      fileMap.set(ann.docKey, {
        docKey: ann.docKey,
        name: existing?.name || ann.name,
        kind: existing?.kind ?? ann.kind,
        hasLocalPdf: existing?.hasLocalPdf ?? localPdfKeys.has(ann.docKey),
        hasLocalAnnotations: true,
        drivePdfFileId: existing?.drivePdfFileId,
        driveMetaFileId: ann.driveFileId ?? existing?.driveMetaFileId,
        byteLength: existing?.byteLength,
        updatedAt: Math.max(existing?.updatedAt ?? 0, ann.updatedAt),
        lastSyncedAt: ann.lastSyncedAt ?? existing?.lastSyncedAt,
        dirty: ann.dirty || pendingDocKeys.has(ann.docKey) || (existing?.dirty ?? false),
        hasConflict: conflictDocKeys.has(ann.docKey),
      });
    }

    const sortedFiles = [...fileMap.values()].sort((a, b) => b.updatedAt - a.updatedAt);

    this.emit({
      pendingCount: jobs.length,
      localCacheStats: stats,
      files: sortedFiles,
    });

    const catalogPayload: RemoteCatalogUpdatePayload = {
      catalog: this.latestCatalog,
      localPdfKeys,
      pendingDocKeys,
      conflictDocKeys,
    };
    for (const listener of this.catalogListeners) {
      listener(catalogPayload);
    }
  }
}

export const cloudSyncManager = new CloudSyncManager();
