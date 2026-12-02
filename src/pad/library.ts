import type { PaperTemplate } from './types';

export interface LibraryFolder {
  id: string;
  name: string;
  color: string;
  createdAt: number;
}

export type ItemSyncStatus = 'local' | 'pending' | 'syncing' | 'synced' | 'cloud-only' | 'conflict' | 'error';

export interface LibraryItem {
  id: string;
  name: string;
  kind: 'pdf' | 'notebook';
  template: PaperTemplate;
  coverColor: string;
  pageCount: number;
  folderId: string | null;
  favorite: boolean;
  trashed: boolean;
  updatedAt: number;
  storageKey: string;
  isSamplePdf?: boolean;
  /** Cloud & local binary cache metadata */
  drivePdfFileId?: string;
  driveMetaFileId?: string;
  syncStatus?: ItemSyncStatus;
  lastSyncedAt?: number;
  byteLength?: number;
  hasLocalPdf?: boolean;
}

export interface LibraryState {
  version: 1;
  folders: LibraryFolder[];
  items: LibraryItem[];
}

export type LibraryFilter = 'all' | 'favorites' | 'trash' | `folder:${string}`;
export type LibrarySort = 'date' | 'name' | 'type';

export const COVER_PALETTE = [
  { name: 'Cobalt Study', hex: '#2563EB' },
  { name: 'Emerald Grid', hex: '#059669' },
  { name: 'Terracotta', hex: '#C2410C' },
  { name: 'Royal Plum', hex: '#6D28D9' },
  { name: 'Slate Graphite', hex: '#334155' },
  { name: 'Warm Ochre', hex: '#B45309' },
] as const;

const LIBRARY_STORAGE_KEY = 'gn_web_library_v1';

export function createDefaultLibrary(now = Date.now()): LibraryState {
  return {
    version: 1,
    folders: [
      { id: 'folder-exam', name: 'Exam Prep', color: '#2563EB', createdAt: now - 86400000 * 3 },
      { id: 'folder-notes', name: 'Lecture Notes', color: '#059669', createdAt: now - 86400000 * 2 },
    ],
    items: [
      {
        id: 'lib-sample-pdf',
        name: 'Physics_Calculus_Practice.pdf',
        kind: 'pdf',
        template: 'blank',
        coverColor: '#1E3A8A',
        pageCount: 3,
        folderId: 'folder-exam',
        favorite: true,
        trashed: false,
        updatedAt: now,
        storageKey: 'gn_web_notebook_v1:physics_calculus_practice.pdf::3',
        isSamplePdf: true,
      },
      {
        id: 'lib-cornell-1',
        name: 'Mechanics & Kinematics Cornell',
        kind: 'notebook',
        template: 'cornell',
        coverColor: '#059669',
        pageCount: 1,
        folderId: 'folder-notes',
        favorite: true,
        trashed: false,
        updatedAt: now - 3600000 * 4,
        storageKey: 'gn_web_notebook_v1:mechanics_kinematics_cornell::1',
      },
      {
        id: 'lib-grid-1',
        name: 'Calculus Formula Scratchpad',
        kind: 'notebook',
        template: 'grid',
        coverColor: '#6D28D9',
        pageCount: 1,
        folderId: 'folder-exam',
        favorite: false,
        trashed: false,
        updatedAt: now - 86400000,
        storageKey: 'gn_web_notebook_v1:calculus_formula_scratchpad::1',
      },
      {
        id: 'lib-ruled-1',
        name: 'Quick Revision Notes',
        kind: 'notebook',
        template: 'ruled',
        coverColor: '#B45309',
        pageCount: 1,
        folderId: null,
        favorite: false,
        trashed: false,
        updatedAt: now - 86400000 * 2,
        storageKey: 'gn_web_notebook_v1:quick_revision_notes::1',
      },
    ],
  };
}

export function loadLibraryState(): LibraryState {
  if (typeof window === 'undefined' || !window.localStorage) {
    return createDefaultLibrary();
  }
  try {
    const raw = window.localStorage.getItem(LIBRARY_STORAGE_KEY);
    if (!raw) return createDefaultLibrary();
    const parsed = JSON.parse(raw) as LibraryState;
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.items)) {
      return createDefaultLibrary();
    }
    return parsed;
  } catch {
    return createDefaultLibrary();
  }
}

export function saveLibraryState(state: LibraryState): boolean {
  if (typeof window === 'undefined' || !window.localStorage) {
    return false;
  }
  try {
    window.localStorage.setItem(LIBRARY_STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function filterAndSortLibraryItems(
  items: readonly LibraryItem[],
  filter: LibraryFilter,
  query: string,
  sort: LibrarySort
): LibraryItem[] {
  const q = query.trim().toLowerCase();
  const filtered = items.filter((item) => {
    if (filter === 'trash') {
      if (!item.trashed) return false;
    } else {
      if (item.trashed) return false;
      if (filter === 'favorites' && !item.favorite) return false;
      if (filter.startsWith('folder:')) {
        const folderId = filter.slice('folder:'.length);
        if (item.folderId !== folderId) return false;
      }
    }
    if (q && !item.name.toLowerCase().includes(q) && !item.template.toLowerCase().includes(q)) {
      return false;
    }
    return true;
  });

  return filtered.sort((a, b) => {
    if (sort === 'name') {
      return a.name.localeCompare(b.name);
    }
    if (sort === 'type') {
      if (a.kind !== b.kind) return a.kind === 'pdf' ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    }
    return b.updatedAt - a.updatedAt;
  });
}

export function toggleFavoriteInLibrary(state: LibraryState, itemId: string): LibraryState {
  return {
    ...state,
    items: state.items.map((it) =>
      it.id === itemId ? { ...it, favorite: !it.favorite } : it
    ),
  };
}

export function moveItemToTrashInLibrary(state: LibraryState, itemId: string): LibraryState {
  return {
    ...state,
    items: state.items.map((it) =>
      it.id === itemId ? { ...it, trashed: true, favorite: false } : it
    ),
  };
}

export function restoreItemFromTrashInLibrary(state: LibraryState, itemId: string): LibraryState {
  return {
    ...state,
    items: state.items.map((it) =>
      it.id === itemId ? { ...it, trashed: false } : it
    ),
  };
}

export function emptyTrashInLibrary(state: LibraryState): LibraryState {
  return {
    ...state,
    items: state.items.filter((it) => !it.trashed),
  };
}
