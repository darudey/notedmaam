import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Cloud,
  CloudOff,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Grid2x2,
  List,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Star,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import type { CloudSyncSnapshot } from '../cloud/syncManager';
import {
  COVER_PALETTE,
  filterAndSortLibraryItems,
  type LibraryFilter,
  type LibraryItem,
  type LibrarySort,
  type LibraryState,
} from '../pad/library';
import type { UserPreferences } from '../pad/preferences';
import type { DocumentTabSummary, PaperTemplate } from '../pad/types';

interface GoodNotesHomeProps {
  library: LibraryState;
  openTabs: readonly DocumentTabSummary[];
  prefs: UserPreferences;
  onOpenItem: (item: LibraryItem) => void;
  onOpenExistingTab: (tabId: string) => void;
  onCreateNotebook: (opts: {
    title: string;
    template: PaperTemplate;
    coverColor: string;
    folderId: string | null;
  }) => void;
  onImportPdf: () => void;
  onCreateFolder: (name: string) => void;
  onToggleFavorite: (itemId: string) => void;
  onMoveToTrash: (itemId: string) => void;
  onRestoreFromTrash: (itemId: string) => void;
  onEmptyTrash: () => void;
  onOpenSettings: () => void;
  cloud: CloudSyncSnapshot;
  onOpenCloudStorage: () => void;
}

const TEMPLATES: Array<{ id: PaperTemplate; label: string }> = [
  { id: 'cornell', label: 'Cornell' },
  { id: 'ruled', label: 'Ruled' },
  { id: 'grid', label: 'Grid' },
  { id: 'dotted', label: 'Dotted' },
  { id: 'blank', label: 'Blank' },
];

function formatRelativeDate(ts: number): string {
  const diffMs = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diffMs / 60000);
  if (mins < 2) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days === 1) return 'Yesterday';
  return `${days}d ago`;
}

export const GoodNotesHome: React.FC<GoodNotesHomeProps> = ({
  library,
  openTabs,
  prefs,
  onOpenItem,
  onOpenExistingTab,
  onCreateNotebook,
  onImportPdf,
  onCreateFolder,
  onToggleFavorite,
  onMoveToTrash,
  onRestoreFromTrash,
  onEmptyTrash,
  onOpenSettings,
  cloud,
  onOpenCloudStorage,
}) => {
  const [filter, setFilter] = useState<LibraryFilter>('all');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<LibrarySort>('date');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [newSheetOpen, setNewSheetOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('Physics Study Notebook');
  const [newTemplate, setNewTemplate] = useState<PaperTemplate>('cornell');
  const [newCoverColor, setNewCoverColor] = useState<string>(COVER_PALETTE[0].hex);
  const [addingFolder, setAddingFolder] = useState(false);
  const [folderNameInput, setFolderNameInput] = useState('');

  const activeFolderId = filter.startsWith('folder:') ? filter.slice('folder:'.length) : null;

  const visibleItems = useMemo(
    () => filterAndSortLibraryItems(library.items, filter, query, sort),
    [library.items, filter, query, sort]
  );

  const totalDocs = library.items.filter((i) => !i.trashed).length;
  const favCount = library.items.filter((i) => !i.trashed && i.favorite).length;
  const trashCount = library.items.filter((i) => i.trashed).length;

  const headingTitle =
    filter === 'all'
      ? 'Documents'
      : filter === 'favorites'
        ? 'Favorites'
        : filter === 'trash'
          ? 'Trash'
          : library.folders.find((f) => f.id === activeFolderId)?.name ?? 'Folder';

  const initials =
    prefs.profileName
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? '')
      .join('') || 'GN';

  const handleSubmitNewNotebook = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newTitle.trim() || 'Untitled Notebook';
    onCreateNotebook({
      title: cleaned,
      template: newTemplate,
      coverColor: newCoverColor,
      folderId: activeFolderId,
    });
    setNewSheetOpen(false);
  };

  const handleCreateFolderSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = folderNameInput.trim();
    if (!cleaned) return;
    onCreateFolder(cleaned);
    setFolderNameInput('');
    setAddingFolder(false);
  };

  return (
    <div
      data-testid="goodnotes-home"
      className="flex h-dvh w-screen overflow-hidden bg-[#F5F6F8] text-neutral-900 select-none"
    >
      {/* Desktop GoodNotes Library Rail */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-neutral-200/80 bg-[#ECEEF2] px-3 py-4 md:flex">
        <div className="mb-5 flex items-center justify-between px-2">
          <span className="text-base font-bold tracking-tight text-neutral-950">GoodNotes</span>
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Open Profile and Settings"
            data-testid="home-settings-btn-rail"
            className="flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold text-white shadow-xs hover:opacity-90 transition-opacity"
            style={{ backgroundColor: prefs.profileAvatarColor }}
          >
            {initials}
          </button>
        </div>

        <nav className="space-y-1" aria-label="Library sections">
          <button
            type="button"
            data-testid="home-nav-all"
            onClick={() => setFilter('all')}
            className={`flex h-10 w-full items-center justify-between rounded-xl px-3 text-sm font-medium transition-colors ${
              filter === 'all'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-neutral-700 hover:bg-black/[0.04]'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <FileText className="h-4 w-4" aria-hidden="true" />
              <span>Documents</span>
            </span>
            <span className="font-mono text-xs opacity-75 tabular-nums">{totalDocs}</span>
          </button>

          <button
            type="button"
            data-testid="home-nav-favorites"
            onClick={() => setFilter('favorites')}
            className={`flex h-10 w-full items-center justify-between rounded-xl px-3 text-sm font-medium transition-colors ${
              filter === 'favorites'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-neutral-700 hover:bg-black/[0.04]'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Star className="h-4 w-4" aria-hidden="true" />
              <span>Favorites</span>
            </span>
            <span className="font-mono text-xs opacity-75 tabular-nums">{favCount}</span>
          </button>

          <button
            type="button"
            data-testid="home-nav-trash"
            onClick={() => setFilter('trash')}
            className={`flex h-10 w-full items-center justify-between rounded-xl px-3 text-sm font-medium transition-colors ${
              filter === 'trash'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-neutral-700 hover:bg-black/[0.04]'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              <span>Trash</span>
            </span>
            <span className="font-mono text-xs opacity-75 tabular-nums">{trashCount}</span>
          </button>
        </nav>

        {/* Folders List */}
        <div className="mt-6 flex items-center justify-between px-3">
          <span className="text-xs font-semibold text-neutral-500">Folders</span>
          <button
            type="button"
            onClick={() => setAddingFolder((v) => !v)}
            aria-label="New folder"
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-neutral-500 hover:bg-black/[0.05] hover:text-neutral-900"
          >
            <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        {addingFolder && (
          <form onSubmit={handleCreateFolderSubmit} className="mt-2 flex items-center gap-1 px-2">
            <input
              type="text"
              value={folderNameInput}
              onChange={(e) => setFolderNameInput(e.target.value)}
              placeholder="Folder name…"
              autoFocus
              className="w-full rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-900 outline-none focus:border-blue-500"
            />
            <button
              type="submit"
              className="rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
            >
              Add
            </button>
          </form>
        )}

        <div className="mt-1.5 flex-1 space-y-1 overflow-y-auto">
          {library.folders.map((folder) => {
            const folderKey: LibraryFilter = `folder:${folder.id}`;
            const count = library.items.filter(
              (i) => !i.trashed && i.folderId === folder.id
            ).length;
            const active = filter === folderKey;
            return (
              <button
                key={folder.id}
                type="button"
                onClick={() => setFilter(folderKey)}
                className={`flex h-9 w-full items-center justify-between rounded-xl px-3 text-sm font-medium transition-colors ${
                  active
                    ? 'bg-white text-neutral-950 shadow-xs'
                    : 'text-neutral-700 hover:bg-black/[0.04]'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <Folder
                    className="h-4 w-4 shrink-0"
                    style={{ color: folder.color }}
                    aria-hidden="true"
                  />
                  <span className="truncate">{folder.name}</span>
                </span>
                <span className="font-mono text-xs text-neutral-400 tabular-nums">{count}</span>
              </button>
            );
          })}
        </div>

        {/* Quick Open Tabs Return */}
        {openTabs.length > 0 && (
          <div className="mt-4 border-t border-neutral-300/60 pt-3">
            <div className="mb-1.5 px-2 text-xs font-semibold text-neutral-500">
              Open in Workspace
            </div>
            <div className="space-y-1">
              {openTabs.slice(0, 3).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onOpenExistingTab(tab.id)}
                  className="flex h-8 w-full items-center justify-between gap-2 rounded-lg bg-white/80 px-2.5 text-xs font-medium text-neutral-800 hover:bg-white transition-colors"
                >
                  <span className="truncate">{tab.name}</span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-blue-600" aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>
        )}
        {/* Google Drive Sync Status Entry Point */}
        <div className="mt-3 border-t border-neutral-300/60 pt-3">
          <button
            type="button"
            data-testid="home-cloud-btn-rail"
            onClick={onOpenCloudStorage}
            className="flex w-full items-center justify-between gap-2 rounded-xl bg-white/85 px-3 py-2 text-left text-xs transition-colors hover:bg-white shadow-2xs"
          >
            <span className="flex min-w-0 items-center gap-2">
              {!cloud.isOnline ? (
                <WifiOff className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
              ) : cloud.conflicts.length > 0 ? (
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
              ) : cloud.syncStatus === 'syncing' ? (
                <RefreshCw className="h-4 w-4 shrink-0 animate-spin text-blue-600" aria-hidden="true" />
              ) : cloud.connectionStatus === 'connected' ? (
                <Cloud className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
              ) : (
                <CloudOff className="h-4 w-4 shrink-0 text-neutral-400" aria-hidden="true" />
              )}
              <span className="min-w-0">
                <span className="block truncate font-semibold text-neutral-900">
                  {cloud.connectionStatus === 'connected' ? 'Google Drive' : 'Connect Drive'}
                </span>
                <span className="block truncate text-[10px] text-neutral-500">
                  {!cloud.isOnline
                    ? 'Offline cache active'
                    : cloud.conflicts.length > 0
                      ? `${cloud.conflicts.length} conflict(s)`
                      : cloud.syncStatus === 'syncing'
                        ? 'Syncing…'
                        : cloud.connectionStatus === 'connected'
                          ? cloud.pendingCount > 0
                            ? `${cloud.pendingCount} pending`
                            : 'Synced'
                          : cloud.connectionStatus === 'token-expired'
                            ? 'Tap to reconnect'
                            : 'Local cache only'}
                </span>
              </span>
            </span>
            <ArrowRight className="h-3.5 w-3.5 shrink-0 text-neutral-400" aria-hidden="true" />
          </button>
        </div>
      </aside>

      {/* Main Shelf Column */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Clean Top Library Bar */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-neutral-200/80 bg-white px-4 py-3 pt-[calc(0.75rem+env(safe-area-inset-top))] sm:px-6">
          <div className="flex items-center gap-3">
            <h1 className="text-xl font-bold tracking-tight text-neutral-950">{headingTitle}</h1>
            {openTabs.length > 0 && (
              <button
                type="button"
                data-testid="home-return-editor-btn"
                onClick={() => onOpenExistingTab(openTabs[0].id)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-blue-50 px-3 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition-colors whitespace-nowrap"
              >
                <span>Resume</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {/* Search Box */}
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search library…"
                aria-label="Search library documents"
                data-testid="home-search-input"
                className="h-9 w-36 rounded-lg border border-neutral-200 bg-neutral-50 pl-8 pr-3 text-xs text-neutral-900 placeholder:text-neutral-400 outline-none focus:border-blue-500 focus:bg-white sm:w-56"
              />
            </div>

            {/* Sort selector */}
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as LibrarySort)}
              aria-label="Sort documents"
              className="hidden h-9 rounded-lg border border-neutral-200 bg-white px-2.5 text-xs font-medium text-neutral-700 outline-none focus:border-blue-500 sm:block"
            >
              <option value="date">Sort: Recent</option>
              <option value="name">Sort: Name</option>
              <option value="type">Sort: Type</option>
            </select>

            {/* Grid / List Toggle */}
            <div className="hidden items-center rounded-lg bg-neutral-100 p-0.5 sm:flex">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                aria-label="Grid view"
                aria-pressed={viewMode === 'grid'}
                className={`inline-flex h-8 w-8 items-center justify-center rounded-md ${
                  viewMode === 'grid' ? 'bg-white text-neutral-950 shadow-xs' : 'text-neutral-500'
                }`}
              >
                <Grid2x2 className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                aria-label="List view"
                aria-pressed={viewMode === 'list'}
                className={`inline-flex h-8 w-8 items-center justify-center rounded-md ${
                  viewMode === 'list' ? 'bg-white text-neutral-950 shadow-xs' : 'text-neutral-500'
                }`}
              >
                <List className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {/* Mobile Google Drive Button */}
            <button
              type="button"
              onClick={onOpenCloudStorage}
              aria-label="Google Drive Cloud Storage"
              data-testid="home-cloud-btn-mobile"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50 md:hidden"
            >
              {cloud.connectionStatus === 'connected' ? (
                <Cloud className="h-4 w-4 text-emerald-600" aria-hidden="true" />
              ) : (
                <CloudOff className="h-4 w-4 text-neutral-500" aria-hidden="true" />
              )}
            </button>

            {/* Mobile Profile & Settings Button */}
            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="Open Profile and Settings"
              data-testid="home-settings-btn"
              className="flex h-9 w-9 items-center justify-center rounded-full text-xs font-bold text-white shadow-xs hover:opacity-90 transition-opacity md:hidden"
              style={{ backgroundColor: prefs.profileAvatarColor }}
            >
              {initials}
            </button>
          </div>
        </header>

        {/* Mobile Section Switcher */}
        <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-neutral-200/70 bg-white px-4 py-2 no-scrollbar md:hidden">
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`h-8 rounded-lg px-3 text-xs font-semibold whitespace-nowrap ${
              filter === 'all' ? 'bg-blue-600 text-white' : 'bg-neutral-100 text-neutral-700'
            }`}
          >
            Documents ({totalDocs})
          </button>
          <button
            type="button"
            onClick={() => setFilter('favorites')}
            className={`h-8 rounded-lg px-3 text-xs font-semibold whitespace-nowrap ${
              filter === 'favorites' ? 'bg-blue-600 text-white' : 'bg-neutral-100 text-neutral-700'
            }`}
          >
            Favorites ({favCount})
          </button>
          {library.folders.map((folder) => {
            const key: LibraryFilter = `folder:${folder.id}`;
            return (
              <button
                key={folder.id}
                type="button"
                onClick={() => setFilter(key)}
                className={`h-8 rounded-lg px-3 text-xs font-semibold whitespace-nowrap ${
                  filter === key ? 'bg-blue-600 text-white' : 'bg-neutral-100 text-neutral-700'
                }`}
              >
                {folder.name}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setFilter('trash')}
            className={`h-8 rounded-lg px-3 text-xs font-semibold whitespace-nowrap ${
              filter === 'trash' ? 'bg-blue-600 text-white' : 'bg-neutral-100 text-neutral-700'
            }`}
          >
            Trash ({trashCount})
          </button>
        </div>

        {/* Trash Banner */}
        {filter === 'trash' && trashCount > 0 && (
          <div className="flex items-center justify-between border-b border-amber-200 bg-amber-50 px-6 py-2.5 text-xs text-amber-900">
            <span>Deleted notebooks stay here until you restore them or empty Trash.</span>
            <button
              type="button"
              onClick={onEmptyTrash}
              className="rounded-lg bg-red-600 px-3 py-1.5 font-semibold text-white hover:bg-red-700"
            >
              Empty Trash
            </button>
          </div>
        )}

        {/* Shelf Grid / List */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-6">
          {viewMode === 'grid' ? (
            <div className="mx-auto grid max-w-6xl grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {/* GoodNotes "+ New..." dashed creation card */}
              {filter !== 'trash' && (
                <div className="flex flex-col">
                  <button
                    type="button"
                    data-testid="home-new-card"
                    onClick={() => setNewSheetOpen(true)}
                    className="group flex aspect-[3/4] w-full flex-col items-center justify-center gap-2.5 rounded-2xl border-2 border-dashed border-blue-300 bg-blue-50/40 text-blue-700 transition-colors hover:border-blue-500 hover:bg-blue-50"
                  >
                    <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white text-blue-600 shadow-xs transition-transform group-hover:scale-105">
                      <Plus className="h-6 w-6" aria-hidden="true" />
                    </span>
                    <span className="text-sm font-semibold">New…</span>
                    <span className="text-[11px] text-blue-600/80">Notebook or PDF</span>
                  </button>
                  <button
                    type="button"
                    data-testid="home-import-pdf-btn"
                    onClick={onImportPdf}
                    className="mt-2 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-neutral-200 bg-white text-xs font-medium text-neutral-700 hover:bg-neutral-50 transition-colors"
                  >
                    <FolderOpen className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
                    <span>Import PDF</span>
                  </button>
                </div>
              )}

              {/* Library Document / Notebook Cards */}
              {visibleItems.map((item) => (
                <article
                  key={item.id}
                  data-testid={`library-card-${item.id}`}
                  className="group flex flex-col"
                >
                  {/* Tactile Book Cover */}
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => !item.trashed && onOpenItem(item)}
                      disabled={item.trashed}
                      className="relative flex aspect-[3/4] w-full flex-col justify-between overflow-hidden rounded-2xl text-left shadow-[0_3px_12px_rgba(15,23,42,0.10)] transition-transform duration-150 group-hover:-translate-y-0.5 disabled:opacity-75"
                      style={{
                        backgroundColor: item.kind === 'pdf' ? '#FFFFFF' : item.coverColor,
                      }}
                    >
                      {/* Realistic Notebook Spine Strip */}
                      <div
                        className="pointer-events-none absolute inset-y-0 left-0 w-3.5"
                        style={{
                          backgroundColor:
                            item.kind === 'pdf' ? item.coverColor : 'rgba(0,0,0,0.22)',
                        }}
                      />

                      {item.kind === 'pdf' ? (
                        /* Clean PDF Document Cover Preview */
                        <div className="flex h-full w-full flex-col justify-between p-4 pl-6">
                          <div className="space-y-2">
                            <span className="inline-block text-[10px] font-bold tracking-wider text-blue-700 uppercase">
                              PDF Document
                            </span>
                            <div className="line-clamp-3 text-sm font-bold leading-snug text-neutral-900">
                              {item.name.replace(/\.pdf$/i, '')}
                            </div>
                            <div className="space-y-1.5 pt-2">
                              <div className="h-1.5 w-4/5 rounded bg-neutral-200" />
                              <div className="h-1.5 w-full rounded bg-neutral-100" />
                              <div className="h-1.5 w-3/4 rounded bg-neutral-100" />
                            </div>
                          </div>
                          <div className="flex items-center justify-between text-[11px] font-medium text-neutral-400">
                            <span>{item.pageCount} pages</span>
                            <FileText className="h-4 w-4 text-blue-600/80" aria-hidden="true" />
                          </div>
                        </div>
                      ) : (
                        /* GoodNotes Bound Study Notebook Cover */
                        <div className="flex h-full w-full flex-col justify-between p-4 pl-6 text-white">
                          <div className="rounded-lg bg-white/15 px-2.5 py-2 backdrop-blur-[1px]">
                            <div className="line-clamp-2 text-xs font-bold leading-snug">
                              {item.name}
                            </div>
                            <div className="mt-1 text-[10px] capitalize text-white/80">
                              {item.template} paper
                            </div>
                          </div>
                          <div className="flex items-center justify-between text-[11px] text-white/80">
                            <span>{item.pageCount} pg</span>
                            <BookOpen className="h-4 w-4 opacity-80" aria-hidden="true" />
                          </div>
                        </div>
                      )}
                    </button>

                    {/* Favorite Star Button */}
                    {!item.trashed && (
                      <button
                        type="button"
                        onClick={() => onToggleFavorite(item.id)}
                        aria-label={
                          item.favorite
                            ? `Remove ${item.name} from favorites`
                            : `Add ${item.name} to favorites`
                        }
                        data-testid={`fav-btn-${item.id}`}
                        className="absolute right-2 top-2 inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-neutral-500 shadow-xs hover:text-amber-500 transition-colors"
                      >
                        <Star
                          className={`h-4 w-4 ${item.favorite ? 'fill-amber-400 text-amber-500' : ''}`}
                          aria-hidden="true"
                        />
                      </button>
                    )}
                  </div>

                  {/* Card Footer: Title + Clean Unboxed Metadata */}
                  <div className="mt-2 flex items-start justify-between gap-1 px-0.5">
                    <div className="min-w-0 flex-1">
                      <h2 className="truncate text-xs font-semibold text-neutral-900">
                        {item.name}
                      </h2>
                      <p className="mt-0.5 text-[11px] text-neutral-500 tabular-nums">
                        {item.kind === 'pdf' ? 'PDF' : `${item.template}`} · {item.pageCount}p ·{' '}
                        {formatRelativeDate(item.updatedAt)}
                        {item.syncStatus === 'synced'
                          ? ' · Drive'
                          : item.syncStatus === 'cloud-only'
                            ? ' · Cloud'
                            : item.syncStatus === 'pending'
                              ? ' · Pending'
                              : item.syncStatus === 'conflict'
                                ? ' · Conflict'
                                : ''}
                      </p>
                    </div>

                    {item.trashed ? (
                      <button
                        type="button"
                        onClick={() => onRestoreFromTrash(item.id)}
                        aria-label={`Restore ${item.name}`}
                        title="Restore notebook"
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-blue-600 hover:bg-blue-50"
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onMoveToTrash(item.id)}
                        aria-label={`Move ${item.name} to trash`}
                        title="Move to trash"
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-neutral-400 opacity-70 hover:bg-red-50 hover:text-red-600 hover:opacity-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          ) : (
            /* Clean List View */
            <div className="mx-auto max-w-4xl divide-y divide-neutral-200/80 overflow-hidden rounded-2xl border border-neutral-200/80 bg-white">
              {visibleItems.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-neutral-50"
                >
                  <button
                    type="button"
                    onClick={() => !item.trashed && onOpenItem(item)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <span
                      className="flex h-10 w-8 shrink-0 items-center justify-center rounded-md text-white shadow-xs"
                      style={{ backgroundColor: item.coverColor }}
                    >
                      {item.kind === 'pdf' ? (
                        <FileText className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <BookOpen className="h-4 w-4" aria-hidden="true" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-neutral-900">
                        {item.name}
                      </div>
                      <div className="text-xs text-neutral-500 tabular-nums">
                        {item.kind === 'pdf' ? 'PDF' : `${item.template} notebook`} ·{' '}
                        {item.pageCount} pages · Updated {formatRelativeDate(item.updatedAt)}
                      </div>
                    </div>
                  </button>
                  <div className="flex items-center gap-1">
                    {!item.trashed && (
                      <button
                        type="button"
                        onClick={() => onToggleFavorite(item.id)}
                        aria-label={`Toggle favorite for ${item.name}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-neutral-400 hover:bg-neutral-100"
                      >
                        <Star
                          className={`h-4 w-4 ${item.favorite ? 'fill-amber-400 text-amber-500' : ''}`}
                        />
                      </button>
                    )}
                    {item.trashed ? (
                      <button
                        type="button"
                        onClick={() => onRestoreFromTrash(item.id)}
                        aria-label={`Restore ${item.name}`}
                        className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-blue-600 hover:bg-blue-50"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>Restore</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onMoveToTrash(item.id)}
                        aria-label={`Trash ${item.name}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-neutral-400 hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {visibleItems.length === 0 && (
            <div className="mx-auto mt-12 max-w-sm text-center">
              <p className="text-sm font-medium text-neutral-600">
                {filter === 'trash'
                  ? 'Trash is empty.'
                  : filter === 'favorites'
                    ? 'No favorite documents yet. Star a notebook to pin it here.'
                    : 'No matching documents found.'}
              </p>
            </div>
          )}
        </main>
      </div>

      {/* Create New Notebook Modal */}
      {newSheetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="Create New Notebook"
          data-testid="new-notebook-dialog"
          onClick={() => setNewSheetOpen(false)}
        >
          <form
            onSubmit={handleSubmitNewNotebook}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-neutral-100 px-5 py-4">
              <h2 className="text-base font-semibold text-neutral-950">Create New Notebook</h2>
              <button
                type="button"
                onClick={() => setNewSheetOpen(false)}
                aria-label="Close new notebook dialog"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-neutral-500 hover:bg-neutral-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 p-5">
              <div>
                <label
                  htmlFor="new-notebook-title"
                  className="mb-1.5 block text-xs font-semibold text-neutral-700"
                >
                  Notebook title
                </label>
                <input
                  id="new-notebook-title"
                  data-testid="new-notebook-title-input"
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g. Thermodynamics Notes"
                  className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm text-neutral-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15"
                />
              </div>

              <div>
                <span className="mb-1.5 block text-xs font-semibold text-neutral-700">
                  Paper template
                </span>
                <div className="grid grid-cols-5 gap-1.5">
                  {TEMPLATES.map((tpl) => {
                    const active = newTemplate === tpl.id;
                    return (
                      <button
                        key={tpl.id}
                        type="button"
                        data-testid={`new-nb-tpl-${tpl.id}`}
                        aria-pressed={active}
                        onClick={() => setNewTemplate(tpl.id)}
                        className={`h-9 rounded-lg border text-xs font-medium transition-colors ${
                          active
                            ? 'border-blue-600 bg-blue-50 text-blue-700'
                            : 'border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50'
                        }`}
                      >
                        {tpl.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <span className="mb-1.5 block text-xs font-semibold text-neutral-700">
                  Cover color
                </span>
                <div className="flex items-center gap-2">
                  {COVER_PALETTE.map((c) => {
                    const active = newCoverColor === c.hex;
                    return (
                      <button
                        key={c.hex}
                        type="button"
                        onClick={() => setNewCoverColor(c.hex)}
                        aria-label={c.name}
                        aria-pressed={active}
                        className={`h-8 w-8 rounded-full transition-transform ${
                          active ? 'ring-2 ring-blue-600 ring-offset-2 scale-105' : 'hover:scale-105'
                        }`}
                        style={{ backgroundColor: c.hex }}
                      />
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-neutral-100 bg-neutral-50/70 px-5 py-3">
              <button
                type="button"
                onClick={() => {
                  setNewSheetOpen(false);
                  onImportPdf();
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 text-xs font-semibold text-neutral-700 hover:bg-neutral-50"
              >
                <FolderOpen className="h-3.5 w-3.5 text-blue-600" />
                <span>Import PDF instead</span>
              </button>
              <button
                type="submit"
                data-testid="create-notebook-submit"
                className="inline-flex h-9 items-center justify-center rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 transition-colors"
              >
                Create &amp; Open
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
