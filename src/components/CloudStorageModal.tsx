import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  BookOpen,
  CheckCircle2,
  Cloud,
  CloudOff,
  FileText,
  FolderTree,
  HardDrive,
  LogOut,
  RefreshCw,
  Trash2,
  UploadCloud,
  WifiOff,
  X,
} from 'lucide-react';
import {
  cloudSyncManager,
  type CloudFileSummary,
  type CloudSyncSnapshot,
  type SyncConflictItem,
} from '../cloud/syncManager';
import { DriveConfirmDialog, type DriveConfirmRequest } from './DriveConfirmDialog';
import { GoogleSignInButton } from './GoogleSignInButton';

interface CloudStorageModalProps {
  open: boolean;
  onClose: () => void;
  cloud: CloudSyncSnapshot;
  activeDocKey?: string;
  activeDocName?: string;
  onOpenCloudFile: (file: CloudFileSummary) => void;
  onToast?: (msg: string) => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTime(ts: number | string | null | undefined): string {
  if (!ts) return 'Never';
  const ms = typeof ts === 'string' ? Date.parse(ts) : ts;
  if (!Number.isFinite(ms)) return 'Unknown';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 45) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  return new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function summarizeCounts(s: SyncConflictItem['localSummary']): string {
  const parts: string[] = [];
  if (s.strokes > 0) parts.push(`${s.strokes} strokes`);
  if (s.shapes > 0) parts.push(`${s.shapes} shapes`);
  if (s.texts > 0) parts.push(`${s.texts} notes`);
  if (s.tapes > 0) parts.push(`${s.tapes} tapes`);
  if (s.elements > 0) parts.push(`${s.elements} items`);
  if (s.bookmarks > 0) parts.push(`${s.bookmarks} bookmarks`);
  return parts.length > 0 ? parts.join(' · ') : 'No annotations';
}

export const CloudStorageModal: React.FC<CloudStorageModalProps> = ({
  open,
  onClose,
  cloud,
  activeDocKey,
  activeDocName,
  onOpenCloudFile,
  onToast,
}) => {
  const [confirmReq, setConfirmReq] = useState<DriveConfirmRequest | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    // Warm up Firebase Auth chunk before user taps Sign in (preserves iPad Safari popup gesture)
    cloudSyncManager.preloadAuth();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !confirmReq) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, confirmReq]);

  if (!open) return null;

  const isConnected = cloud.connectionStatus === 'connected';
  const isConnecting = cloud.connectionStatus === 'connecting';
  const isTokenExpired = cloud.connectionStatus === 'token-expired';
  const isSyncing = cloud.syncStatus === 'syncing';

  const runConfirmed = async (action: () => Promise<void>) => {
    setConfirmBusy(true);
    try {
      await action();
      setConfirmReq(null);
    } finally {
      setConfirmBusy(false);
    }
  };

  const handleConnect = async (forceAccountPicker = false) => {
    const ok = await cloudSyncManager.connectGoogleDrive(forceAccountPicker);
    if (ok) {
      onToast?.('Connected to Google Drive');
    }
  };

  const handleDisconnectClick = () => {
    if (cloud.pendingCount > 0) {
      setConfirmReq({
        title: 'Disconnect Google Drive?',
        description: `You have ${cloud.pendingCount} pending upload(s) that have not finished syncing. Your files remain safely stored in offline local cache on this device.`,
        confirmLabel: 'Disconnect',
        destructive: true,
        onConfirm: () =>
          runConfirmed(async () => {
            await cloudSyncManager.disconnectGoogleDrive();
            onToast?.('Disconnected Google Drive (local cache kept)');
          }),
      });
      return;
    }
    void cloudSyncManager.disconnectGoogleDrive().then(() => {
      onToast?.('Disconnected Google Drive');
    });
  };

  const handleManualBackup = async () => {
    if (!activeDocKey) return;
    const ok = await cloudSyncManager.createManualBackup(activeDocKey);
    if (ok) {
      onToast?.('Saved snapshot to GoodNotes Cloud/backups');
    }
  };

  const handleConflictAction = (
    conflict: SyncConflictItem,
    mode: 'keep-local' | 'load-cloud' | 'keep-both'
  ) => {
    if (mode === 'keep-local') {
      setConfirmReq({
        title: `Overwrite Google Drive copy of "${conflict.name}"?`,
        description:
          'Your current local edits will replace the newer version in Google Drive. A safety backup of the cloud version will be saved in GoodNotes Cloud/backups first.',
        details: [
          `Local: ${formatTime(conflict.localUpdatedAt)} (${summarizeCounts(conflict.localSummary)})`,
          `Cloud: ${formatTime(conflict.remoteModifiedTime)} (${summarizeCounts(conflict.remoteSummary)})`,
        ],
        confirmLabel: 'Backup Cloud & Upload Local',
        onConfirm: () =>
          runConfirmed(async () => {
            await cloudSyncManager.resolveConflict(conflict.docKey, 'keep-local');
            onToast?.('Uploaded local version (cloud backup saved)');
          }),
      });
    } else if (mode === 'load-cloud') {
      setConfirmReq({
        title: `Replace local edits for "${conflict.name}"?`,
        description:
          'The Google Drive version will replace your unsynced local edits on this device. A backup of your local notes will be saved in GoodNotes Cloud/backups first.',
        details: [
          `Cloud: ${formatTime(conflict.remoteModifiedTime)} (${summarizeCounts(conflict.remoteSummary)})`,
          `Local: ${formatTime(conflict.localUpdatedAt)} (${summarizeCounts(conflict.localSummary)})`,
        ],
        confirmLabel: 'Load Cloud Version',
        onConfirm: () =>
          runConfirmed(async () => {
            await cloudSyncManager.resolveConflict(conflict.docKey, 'load-cloud');
            onToast?.('Loaded cloud version');
          }),
      });
    } else {
      setConfirmReq({
        title: `Keep both versions of "${conflict.name}"?`,
        description:
          'Your local edits will be saved as a separate copy in your library and uploaded to Google Drive, while the original document loads the cloud version.',
        confirmLabel: 'Keep Both Versions',
        onConfirm: () =>
          runConfirmed(async () => {
            await cloudSyncManager.resolveConflict(conflict.docKey, 'keep-both');
            onToast?.('Saved local copy and loaded cloud version');
          }),
      });
    }
  };

  const handleDeleteCloudFile = (file: CloudFileSummary) => {
    const affected: string[] = [];
    if (file.drivePdfFileId) affected.push(`Original PDF in GoodNotes Cloud/pdfs/${file.name}`);
    if (file.driveMetaFileId) {
      affected.push(`Annotations JSON in GoodNotes Cloud/notebooks/`);
    }
    setConfirmReq({
      title: `Delete "${file.name}" from Google Drive?`,
      description:
        'This permanently deletes the cloud copy from your Google Drive app folder. Your offline copy in this browser will remain unless you clear it separately.',
      details: affected.length > 0 ? affected : [`Document: ${file.name}`],
      confirmLabel: 'Delete from Drive',
      destructive: true,
      onConfirm: () =>
        runConfirmed(async () => {
          const ok = await cloudSyncManager.deleteDocumentFromCloud(file.docKey, false);
          if (ok) {
            onToast?.(`Removed "${file.name}" from Google Drive`);
          }
        }),
    });
  };

  const statusText = !cloud.isOnline
    ? 'Offline'
    : cloud.syncStatus === 'conflict'
      ? `${cloud.conflicts.length} conflict${cloud.conflicts.length > 1 ? 's' : ''}`
      : cloud.syncStatus === 'syncing'
        ? 'Syncing…'
        : cloud.syncStatus === 'saving-local'
          ? 'Saving…'
          : cloud.syncStatus === 'error'
            ? 'Retry needed'
            : isConnected
              ? cloud.pendingCount > 0
                ? `${cloud.pendingCount} pending`
                : 'Synced'
              : isTokenExpired
                ? 'Reconnect'
                : 'Local cache';

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-6 backdrop-blur-[2px]"
        role="dialog"
        aria-modal="true"
        aria-label="Google Drive Cloud Storage"
        data-testid="cloud-storage-modal"
        onClick={onClose}
      >
        <div
          className="flex max-h-[90dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-neutral-100 px-5 py-4">
            <div className="flex items-center gap-2.5">
              <Cloud className="h-4.5 w-4.5 text-blue-600" aria-hidden="true" />
              <div>
                <h2 className="text-base font-semibold tracking-tight text-neutral-950">
                  Google Drive Storage
                </h2>
                <p className="text-[11px] text-neutral-500">
                  Personal Drive sync + offline IndexedDB cache
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Google Drive storage panel"
              data-testid="cloud-modal-close"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 transition-colors"
            >
              <X className="h-4.5 w-4.5" aria-hidden="true" />
            </button>
          </div>

          {/* Body */}
          <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
            {/* 1. Connection Card */}
            <section className="rounded-xl border border-neutral-200/80 bg-neutral-50/70 p-4">
              {isConnected && cloud.user ? (
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-center gap-3">
                    {cloud.user.photoURL ? (
                      <img
                        src={cloud.user.photoURL}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="h-10 w-10 shrink-0 rounded-full border border-neutral-200 object-cover"
                      />
                    ) : (
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-600 text-xs font-bold text-white">
                        {cloud.user.displayName.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-semibold text-neutral-950">
                          {cloud.user.displayName}
                        </span>
                        <CheckCircle2
                          className="h-3.5 w-3.5 shrink-0 text-emerald-600"
                          aria-hidden="true"
                        />
                      </div>
                      <p className="truncate text-xs text-neutral-500">{cloud.user.email}</p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleConnect(true)}
                      disabled={isConnecting}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-neutral-200 bg-white px-2.5 text-xs font-medium text-neutral-700 hover:bg-neutral-100"
                    >
                      Switch
                    </button>
                    <button
                      type="button"
                      onClick={handleDisconnectClick}
                      data-testid="drive-disconnect-btn"
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-neutral-200 bg-white px-2.5 text-xs font-medium text-red-600 hover:bg-red-50"
                    >
                      <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Disconnect</span>
                    </button>
                  </div>
                </div>
              ) : isTokenExpired && cloud.user ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-neutral-950">
                        Reconnect {cloud.user.email || cloud.user.displayName}
                      </p>
                      <p className="mt-0.5 text-xs text-neutral-600">
                        Your local PDFs and annotations are safe in offline cache. Sign in again to resume Google Drive sync.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <GoogleSignInButton
                      onClick={() => void handleConnect(false)}
                      disabled={isConnecting}
                      label={isConnecting ? 'Reconnecting…' : 'Reconnect Google Drive'}
                      testId="google-reconnect-btn"
                    />
                    <button
                      type="button"
                      onClick={handleDisconnectClick}
                      className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 text-xs font-medium text-neutral-600 hover:bg-neutral-100"
                    >
                      Disconnect
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div>
                    <p className="text-sm font-semibold text-neutral-950">
                      Connect your personal Google Drive
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-neutral-600">
                      Store original PDFs, handwritten annotations, bookmarks, and attachments inside a dedicated{' '}
                      <span className="font-medium text-neutral-800">GoodNotes Cloud</span> folder in your Drive. Only files created by this app are accessed.
                    </p>
                  </div>
                  <GoogleSignInButton
                    onClick={() => void handleConnect(false)}
                    disabled={isConnecting}
                    label={isConnecting ? 'Connecting…' : 'Sign in with Google'}
                    testId="google-signin-btn"
                  />
                </div>
              )}
            </section>

            {/* 2. Live Sync & Cache Summary */}
            <section className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-xl border border-neutral-200/80 bg-white px-3 py-2.5">
                <div className="text-[11px] font-medium text-neutral-500">Status</div>
                <div className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-neutral-900">
                  {!cloud.isOnline ? (
                    <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                  ) : isSyncing ? (
                    <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-600" />
                  ) : isConnected ? (
                    <Cloud className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  ) : (
                    <CloudOff className="h-3.5 w-3.5 shrink-0 text-neutral-400" />
                  )}
                  <span className="truncate">{statusText}</span>
                </div>
              </div>

              <div className="rounded-xl border border-neutral-200/80 bg-white px-3 py-2.5">
                <div className="text-[11px] font-medium text-neutral-500">Last synced</div>
                <div className="mt-1 text-xs font-semibold text-neutral-900 tabular-nums">
                  {formatTime(cloud.lastSyncedAt)}
                </div>
              </div>

              <div className="rounded-xl border border-neutral-200/80 bg-white px-3 py-2.5">
                <div className="text-[11px] font-medium text-neutral-500">Pending uploads</div>
                <div className="mt-1 flex items-center gap-1 text-xs font-semibold text-neutral-900 tabular-nums">
                  <UploadCloud className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
                  <span>{cloud.pendingCount}</span>
                </div>
              </div>

              <div className="rounded-xl border border-neutral-200/80 bg-white px-3 py-2.5">
                <div className="text-[11px] font-medium text-neutral-500">Offline cache</div>
                <div className="mt-1 flex items-center gap-1 text-xs font-semibold text-neutral-900 tabular-nums">
                  <HardDrive className="h-3.5 w-3.5 text-neutral-500" aria-hidden="true" />
                  <span>{formatBytes(cloud.localCacheStats.totalBytes)}</span>
                </div>
              </div>
            </section>

            {/* Error Banner */}
            {cloud.error && (
              <div
                data-testid="cloud-error-banner"
                className="flex flex-col gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" />
                    <span>{cloud.error}</span>
                  </div>
                  {isConnected && (
                    <button
                      type="button"
                      onClick={() => void cloudSyncManager.syncNow(true)}
                      className="shrink-0 rounded-md bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-700"
                    >
                      Retry
                    </button>
                  )}
                </div>
                {cloud.errorAction && (
                  <div className="pl-5">
                    <a
                      href={cloud.errorAction.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center rounded-md bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-700"
                    >
                      {cloud.errorAction.label}
                    </a>
                  </div>
                )}
              </div>
            )}

            {/* 3. Sync Conflicts (Never Silently Overwrite!) */}
            {cloud.conflicts.length > 0 && (
              <section
                data-testid="cloud-conflicts-section"
                className="space-y-2.5 rounded-xl border border-amber-300 bg-amber-50/70 p-4"
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
                  <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden="true" />
                  <span>
                    Sync Conflicts Detected ({cloud.conflicts.length}) — Choose which version to keep
                  </span>
                </div>
                {cloud.conflicts.map((conflict) => (
                  <div
                    key={conflict.id}
                    className="space-y-2.5 rounded-lg border border-amber-200 bg-white p-3"
                  >
                    <div className="text-xs font-semibold text-neutral-950">{conflict.name}</div>
                    <div className="grid grid-cols-1 gap-2 text-[11px] text-neutral-600 sm:grid-cols-2">
                      <div className="rounded-lg bg-neutral-50 p-2">
                        <div className="font-semibold text-neutral-800">
                          This device ({formatTime(conflict.localUpdatedAt)})
                        </div>
                        <div className="mt-0.5">{summarizeCounts(conflict.localSummary)}</div>
                      </div>
                      <div className="rounded-lg bg-blue-50/60 p-2">
                        <div className="font-semibold text-blue-900">
                          Google Drive ({formatTime(conflict.remoteModifiedTime)})
                        </div>
                        <div className="mt-0.5 text-blue-800/80">
                          {summarizeCounts(conflict.remoteSummary)}
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleConflictAction(conflict, 'keep-local')}
                        className="rounded-lg bg-neutral-900 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-neutral-800"
                      >
                        Keep Local
                      </button>
                      <button
                        type="button"
                        onClick={() => handleConflictAction(conflict, 'load-cloud')}
                        className="rounded-lg bg-blue-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-blue-700"
                      >
                        Load Cloud
                      </button>
                      <button
                        type="button"
                        onClick={() => handleConflictAction(conflict, 'keep-both')}
                        className="rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-neutral-700 hover:bg-neutral-50"
                      >
                        Keep Both as Copy
                      </button>
                    </div>
                  </div>
                ))}
              </section>
            )}

            {/* 4. Actions & Folder Layout */}
            <section className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-neutral-200/80 px-4 py-3">
              <div className="flex items-center gap-2 text-xs text-neutral-600">
                <FolderTree className="h-4 w-4 shrink-0 text-blue-600" aria-hidden="true" />
                <span>
                  <span className="font-semibold text-neutral-900">GoodNotes Cloud</span> / pdfs ·
                  notebooks · attachments · backups
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                {isConnected && activeDocKey && (
                  <button
                    type="button"
                    disabled={isSyncing || !cloud.isOnline}
                    onClick={() => void handleManualBackup()}
                    title={activeDocName ? `Save backup snapshot of ${activeDocName}` : 'Save backup snapshot'}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-2.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-45"
                  >
                    <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Backup Note</span>
                  </button>
                )}
                {isConnected && (
                  <button
                    type="button"
                    disabled={isSyncing || !cloud.isOnline}
                    onClick={() => void cloudSyncManager.syncNow(true)}
                    data-testid="cloud-sync-now-btn"
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-45"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>{isSyncing ? 'Syncing…' : 'Sync Now'}</span>
                  </button>
                )}
              </div>
            </section>

            {/* 5. Synced & Cached Documents List */}
            <section className="space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-neutral-500">
                <span>Stored PDFs &amp; Notebooks ({cloud.files.length})</span>
                <span className="font-normal text-[11px] text-neutral-400">
                  Originals &amp; annotations stored separately
                </span>
              </div>

              {cloud.files.length === 0 ? (
                <div className="rounded-xl border border-dashed border-neutral-200 px-4 py-6 text-center text-xs text-neutral-500">
                  Import a PDF or draw notes to cache them offline in IndexedDB and sync to Google Drive.
                </div>
              ) : (
                <div className="divide-y divide-neutral-100 overflow-hidden rounded-xl border border-neutral-200/80 bg-white">
                  {cloud.files.map((file) => {
                    const isSynced = Boolean(
                      (file.drivePdfFileId || file.driveMetaFileId) && !file.dirty && !file.hasConflict
                    );
                    const stateLabel = file.hasConflict
                      ? 'Conflict'
                      : file.dirty
                        ? 'Pending sync'
                        : isSynced
                          ? file.kind === 'pdf' && !file.hasLocalPdf
                            ? 'In Drive'
                            : 'Synced'
                          : 'Local cache';

                    return (
                      <div
                        key={file.docKey}
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-neutral-50/70"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onOpenCloudFile(file);
                            onClose();
                          }}
                          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                        >
                          {file.kind === 'pdf' ? (
                            <FileText
                              className="h-4 w-4 shrink-0 text-blue-600"
                              aria-hidden="true"
                            />
                          ) : (
                            <BookOpen
                              className="h-4 w-4 shrink-0 text-emerald-600"
                              aria-hidden="true"
                            />
                          )}
                          <div className="min-w-0">
                            <div className="truncate text-xs font-semibold text-neutral-900">
                              {file.name}
                            </div>
                            <div className="flex items-center gap-1.5 text-[11px] text-neutral-500 tabular-nums">
                              <span>{stateLabel}</span>
                              {file.byteLength ? <span>· {formatBytes(file.byteLength)}</span> : null}
                              <span>· {formatTime(file.updatedAt)}</span>
                            </div>
                          </div>
                        </button>

                        {(file.drivePdfFileId || file.driveMetaFileId) && isConnected && (
                          <button
                            type="button"
                            onClick={() => handleDeleteCloudFile(file)}
                            aria-label={`Delete ${file.name} from Google Drive`}
                            title="Delete from Google Drive"
                            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-neutral-400 hover:bg-red-50 hover:text-red-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      </div>

      <DriveConfirmDialog
        request={confirmReq}
        busy={confirmBusy}
        onCancel={() => setConfirmReq(null)}
      />
    </>
  );
};
