import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createDefaultLibrary } from '../pad/library';
import type { PersistedNotebookPayload } from '../pad/persistence';
import {
  buildStructuredAnnotationDoc,
  computeBackoffMs,
  computeFastDigest,
  detectSyncConflict,
  extractAttachmentsFromPayload,
  mergeRemoteCatalogIntoLibrary,
  parseStructuredAnnotationDoc,
  rehydrateAttachmentsInPayload,
  sanitizeDriveFileName,
} from './syncCore';

function makeSamplePayload(): PersistedNotebookPayload {
  return {
    version: 1,
    savedAt: 1700000000000,
    documentKey: 'gn_web_notebook_v1:calculus.pdf::2',
    pages: [
      {
        id: 'pg-1',
        pdfPageIndex: 1,
        width: 612,
        height: 792,
        template: 'blank',
        bookmarked: true,
        rotation: 0,
      },
      {
        id: 'pg-2',
        pdfPageIndex: 2,
        width: 612,
        height: 792,
        template: 'blank',
        bookmarked: false,
        rotation: 0,
      },
    ],
    annotationsByPage: {
      'pg-1': {
        strokes: [
          {
            id: 1,
            tool: 'pen',
            pointerType: 'pen',
            lineWidth: 2.5,
            color: '#1D4ED8',
            opacity: 1,
            startedAt: 1700000000000,
            coords: [10, 20, 30, 40],
          },
        ],
        shapes: [],
        texts: [],
        tapes: [],
        elements: [
          {
            id: 7,
            kind: 'image',
            x: 50,
            y: 60,
            width: 120,
            height: 80,
            color: '#111111',
            imageDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
          },
        ],
      },
    },
  };
}

describe('syncCore — conflict detection & safety guarantees', () => {
  it('detects conflict when both local has unsynced edits and remote changed', () => {
    const decision = detectSyncConflict(
      {
        dirty: true,
        contentHash: 'local_new_hash',
        syncedVersion: 3,
        syncedHash: 'base_hash',
        syncedModifiedTime: '2026-12-01T08:00:00.000Z',
        updatedAt: 1700000005000,
      },
      {
        driveFileId: 'drive-123',
        modifiedTime: '2026-12-01T08:05:00.000Z',
        syncVersion: 4,
        contentHash: 'remote_new_hash',
      }
    );
    assert.equal(decision, 'conflict');
  });

  it('pushes local edits safely when remote has not changed since last sync', () => {
    const decision = detectSyncConflict(
      {
        dirty: true,
        contentHash: 'local_new_hash',
        syncedVersion: 3,
        syncedHash: 'base_hash',
        syncedModifiedTime: '2026-12-01T08:00:00.000Z',
        updatedAt: 1700000005000,
      },
      {
        driveFileId: 'drive-123',
        modifiedTime: '2026-12-01T08:00:00.000Z',
        syncVersion: 3,
        contentHash: 'base_hash',
      }
    );
    assert.equal(decision, 'push-local');
  });

  it('pulls remote changes when local is clean and remote advanced', () => {
    const decision = detectSyncConflict(
      {
        dirty: false,
        contentHash: 'base_hash',
        syncedVersion: 2,
        syncedHash: 'base_hash',
        syncedModifiedTime: '2026-12-01T07:00:00.000Z',
        updatedAt: 1700000000000,
      },
      {
        driveFileId: 'drive-123',
        modifiedTime: '2026-12-01T09:00:00.000Z',
        syncVersion: 3,
        contentHash: 'remote_new_hash',
      }
    );
    assert.equal(decision, 'pull-remote');
  });

  it('reports in-sync when local and remote hashes match identically', () => {
    const decision = detectSyncConflict(
      {
        dirty: true,
        contentHash: 'same_hash',
        syncedVersion: 2,
        syncedHash: 'old_hash',
        syncedModifiedTime: '2026-12-01T07:00:00.000Z',
        updatedAt: 1700000000000,
      },
      {
        driveFileId: 'drive-123',
        modifiedTime: '2026-12-01T09:00:00.000Z',
        syncVersion: 5,
        contentHash: 'same_hash',
      }
    );
    assert.equal(decision, 'in-sync');
  });

  it('never silently overwrites existing remote file when local was never synced before', () => {
    const decision = detectSyncConflict(
      {
        dirty: true,
        contentHash: 'fresh_local_hash',
        syncedVersion: 0,
        updatedAt: 1700000005000,
      },
      {
        driveFileId: 'drive-123',
        modifiedTime: '2026-12-01T08:05:00.000Z',
        syncVersion: 2,
        contentHash: 'other_device_hash',
      }
    );
    assert.equal(decision, 'conflict');
  });
});

describe('syncCore — attachments, structured JSON, backoff & library merge', () => {
  it('extracts base64 image attachments and rehydrates them losslessly', () => {
    const payload = makeSamplePayload();
    const originalUrl = payload.annotationsByPage['pg-1'].elements?.[0].imageDataUrl;
    assert.ok(originalUrl && originalUrl.startsWith('data:image/png;base64,'));

    const { strippedPayload, attachments } = extractAttachmentsFromPayload(payload);
    assert.equal(attachments.length, 1);
    assert.ok(
      strippedPayload.annotationsByPage['pg-1'].elements?.[0].imageDataUrl?.startsWith(
        'gn-attachment://'
      )
    );

    const lookup = new Map(
      attachments.map((att) => [att.id, { mimeType: att.mimeType, bytes: att.bytes }])
    );
    const rehydrated = rehydrateAttachmentsInPayload(strippedPayload, lookup);
    assert.equal(rehydrated.annotationsByPage['pg-1'].elements?.[0].imageDataUrl, originalUrl);
  });

  it('builds and parses structured annotation JSON preserving bookmarks & metadata', () => {
    const payload = makeSamplePayload();
    const doc = buildStructuredAnnotationDoc({
      docKey: payload.documentKey,
      name: 'Calculus.pdf',
      kind: 'pdf',
      syncVersion: 4,
      contentHash: computeFastDigest(JSON.stringify(payload)),
      pdfDriveFileId: 'pdf-drive-id-99',
      payload,
    });
    assert.deepEqual(doc.bookmarks, ['pg-1']);
    assert.equal(doc.pdfDriveFileId, 'pdf-drive-id-99');

    const parsed = parseStructuredAnnotationDoc(JSON.parse(JSON.stringify(doc)));
    assert.ok(parsed);
    assert.equal(parsed.docKey, payload.documentKey);
    assert.equal(parsed.syncVersion, 4);
    assert.deepEqual(parsed.bookmarks, ['pg-1']);
  });

  it('computes capped exponential backoff delays', () => {
    assert.equal(computeBackoffMs(0, 2000, 30000), 2000);
    assert.equal(computeBackoffMs(1, 2000, 30000), 4000);
    assert.equal(computeBackoffMs(2, 2000, 30000), 8000);
    assert.equal(computeBackoffMs(6, 2000, 30000), 30000);
  });

  it('sanitizes filenames cleanly without duplicate extensions', () => {
    assert.equal(sanitizeDriveFileName('Exam: Ch. 1 / Part*2.pdf', '.pdf'), 'Exam_ Ch. 1 _ Part_2.pdf');
    assert.equal(sanitizeDriveFileName('Lecture Notes', '.gn.json'), 'Lecture Notes.gn.json');
  });

  it('merges remote Drive catalog into local library without duplicating existing docs', () => {
    const lib = createDefaultLibrary(1000);
    const existingSampleKey = lib.items[0].storageKey;
    const merged = mergeRemoteCatalogIntoLibrary(
      lib,
      [
        {
          docKey: existingSampleKey,
          name: 'Physics_Calculus_Practice.pdf',
          kind: 'pdf',
          updatedAt: 2000,
          drivePdfFileId: 'drive-pdf-1',
          driveMetaFileId: 'drive-meta-1',
          pageCount: 3,
        },
        {
          docKey: 'gn_web_notebook_v1:remote_textbook.pdf::42',
          name: 'Remote_Textbook.pdf',
          kind: 'pdf',
          updatedAt: 3000,
          drivePdfFileId: 'drive-pdf-2',
          pageCount: 42,
        },
      ],
      new Set([existingSampleKey]),
      new Set(),
      new Set()
    );

    // Existing item updated in place (no duplicates), new remote item added as cloud-only
    const sampleMatches = merged.items.filter((i) => i.storageKey === existingSampleKey);
    assert.equal(sampleMatches.length, 1);
    assert.equal(sampleMatches[0].drivePdfFileId, 'drive-pdf-1');
    assert.equal(sampleMatches[0].syncStatus, 'synced');

    const remoteItem = merged.items.find(
      (i) => i.storageKey === 'gn_web_notebook_v1:remote_textbook.pdf::42'
    );
    assert.ok(remoteItem);
    assert.equal(remoteItem.syncStatus, 'cloud-only');
    assert.equal(remoteItem.pageCount, 42);
  });
});
