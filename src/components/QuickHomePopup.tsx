import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  FileText,
  Folder,
  FolderOpen,
  Home,
  Search,
  Star,
  X,
} from 'lucide-react';
import {
  filterAndSortLibraryItems,
  type LibraryFilter,
  type LibraryItem,
  type LibraryState,
} from '../pad/library';
import type { DocumentTabSummary } from '../pad/types';

interface QuickHomePopupProps {
  open: boolean;
  onClose: () => void;
  library: LibraryState;
  openTabs: readonly DocumentTabSummary[];
  onOpenItem: (item: LibraryItem) => void;
  onImportPdf: () => void;
  onOpenFullHome: () => void;
}

function formatShortAge(ts: number): string {
  const diffMs = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diffMs / 60000);
  if (mins < 2) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return days === 1 ? 'Yesterday' : `${days}d ago`;
}

export const QuickHomePopup: React.FC<QuickHomePopupProps> = ({
  open,
  onClose,
  library,
  openTabs,
  onOpenItem,
  onImportPdf,
  onOpenFullHome,
}) => {
  const [filter, setFilter] = useState<LibraryFilter>('all');
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setFilter('all');
    setQuery('');
    const timer = window.setTimeout(() => searchRef.current?.focus(), 40);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  const visibleItems = useMemo(
    () => filterAndSortLibraryItems(library.items, filter, query, 'date'),
    [library.items, filter, query]
  );

  const openNamesSet = useMemo(
    () => new Set(openTabs.map((t) => t.name.toLowerCase())),
    [openTabs]
  );

  if (!open) return null;

  const totalCount = library.items.filter((i) => !i.trashed).length;
  const favCount = library.items.filter((i) => !i.trashed && i.favorite).length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-3 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Files Quick Home"
      data-testid="quick-home-popup"
    >
      <div
        className="flex max-h-[80vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-black/10 bg-[#F7F8FA] shadow-2xl select-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header */}
        <div className="flex items-center justify-between gap-3 border-b border-black/[0.07] bg-white px-4 py-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
              <Home className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-neutral-950 leading-tight">
                Files
              </h2>
              <p className="text-[11px] text-neutral-500 leading-tight">
                Choose a document or notebook to open in a tab
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative hidden sm:block">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-400"
                aria-hidden="true"
              />
              <input
                ref={searchRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search files…"
                data-testid="quick-home-search"
                className="h-8 w-44 rounded-lg border border-neutral-200 bg-neutral-50 pl-8 pr-2.5 text-xs text-neutral-900 placeholder:text-neutral-400 focus:border-blue-500 focus:bg-white focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Files popup"
              data-testid="quick-home-close"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 transition-colors"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Filter Bar (Compact Home Navigation) */}
        <div className="flex items-center gap-1.5 overflow-x-auto border-b border-black/[0.06] bg-white/80 px-4 py-2 no-scrollbar">
          <button
            type="button"
            onClick={() => setFilter('all')}
            data-testid="quick-home-filter-all"
            className={`inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
              filter === 'all'
                ? 'bg-neutral-900 text-white'
                : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950'
            }`}
          >
            <span>All Files</span>
            <span className="text-[10px] opacity-75 tabular-nums">{totalCount}</span>
          </button>

          <button
            type="button"
            onClick={() => setFilter('favorites')}
            data-testid="quick-home-filter-favorites"
            className={`inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
              filter === 'favorites'
                ? 'bg-amber-500 text-white'
                : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950'
            }`}
          >
            <Star className="h-3 w-3" aria-hidden="true" />
            <span>Favorites</span>
            <span className="text-[10px] opacity-75 tabular-nums">{favCount}</span>
          </button>

          {library.folders.map((folder) => {
            const key: LibraryFilter = `folder:${folder.id}`;
            const active = filter === key;
            return (
              <button
                key={folder.id}
                type="button"
                onClick={() => setFilter(key)}
                data-testid={`quick-home-folder-${folder.id}`}
                className={`inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950'
                }`}
              >
                <Folder
                  className="h-3 w-3"
                  style={active ? undefined : { color: folder.color }}
                  aria-hidden="true"
                />
                <span>{folder.name}</span>
              </button>
            );
          })}
        </div>

        {/* Mobile search */}
        <div className="px-4 pt-2.5 sm:hidden">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search files…"
              className="h-8 w-full rounded-lg border border-neutral-200 bg-white pl-8 pr-2.5 text-xs text-neutral-900 placeholder:text-neutral-400 focus:border-blue-500 focus:outline-none"
            />
          </div>
        </div>

        {/* Mini Document Grid */}
        <div className="flex-1 overflow-y-auto p-4">
          {visibleItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-neutral-300 bg-white/70 py-10 text-center">
              <FileText className="mb-2 h-6 w-6 text-neutral-400" aria-hidden="true" />
              <p className="text-xs font-medium text-neutral-700">No matching files found</p>
              <p className="mt-0.5 text-[11px] text-neutral-500">
                Try another filter or import a PDF from your device.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {visibleItems.map((item) => {
                const isAlreadyOpen = openNamesSet.has(item.name.toLowerCase());
                const folderName = item.folderId
                  ? library.folders.find((f) => f.id === item.folderId)?.name
                  : null;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`quick-home-item-${item.id}`}
                    onClick={() => onOpenItem(item)}
                    className="group flex flex-col overflow-hidden rounded-xl border border-black/[0.08] bg-white text-left shadow-2xs transition-all hover:-translate-y-0.5 hover:border-blue-400 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    {/* Miniature Cover Preview */}
                    <div
                      className="relative flex h-24 w-full flex-col justify-between p-2.5"
                      style={{
                        backgroundColor: item.kind === 'pdf' ? '#F8FAFC' : item.coverColor,
                      }}
                    >
                      {item.kind === 'notebook' && (
                        <div
                          className="pointer-events-none absolute inset-y-0 left-0 w-2.5 bg-black/15"
                          aria-hidden="true"
                        />
                      )}
                      {item.kind === 'pdf' && (
                        <div className="pointer-events-none absolute inset-x-3 top-9 space-y-1.5 opacity-35">
                          <div className="h-1.5 w-3/4 rounded bg-neutral-400" />
                          <div className="h-1 w-full rounded bg-neutral-300" />
                          <div className="h-1 w-5/6 rounded bg-neutral-300" />
                        </div>
                      )}

                      <div className="relative flex items-center justify-between gap-1">
                        <span
                          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wide ${
                            item.kind === 'pdf'
                              ? 'bg-blue-100 text-blue-700'
                              : 'bg-white/20 text-white backdrop-blur-xs'
                          }`}
                        >
                          {item.kind === 'pdf' ? (
                            <FileText className="h-2.5 w-2.5" aria-hidden="true" />
                          ) : (
                            <BookOpen className="h-2.5 w-2.5" aria-hidden="true" />
                          )}
                          {item.kind === 'pdf' ? 'PDF' : item.template}
                        </span>

                        {item.favorite && (
                          <Star
                            className={`h-3.5 w-3.5 fill-amber-400 ${
                              item.kind === 'pdf' ? 'text-amber-500' : 'text-amber-300'
                            }`}
                            aria-hidden="true"
                          />
                        )}
                      </div>

                      <div className="relative flex items-center justify-between">
                        {isAlreadyOpen ? (
                          <span className="rounded bg-emerald-600/90 px-1.5 py-0.5 text-[9.5px] font-semibold text-white">
                            Open tab
                          </span>
                        ) : (
                          <span />
                        )}
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-[9.5px] font-medium tabular-nums ${
                            item.kind === 'pdf'
                              ? 'bg-neutral-200/80 text-neutral-700'
                              : 'bg-black/25 text-white'
                          }`}
                        >
                          {item.pageCount}p
                        </span>
                      </div>
                    </div>

                    {/* Metadata */}
                    <div className="flex flex-1 flex-col justify-between p-2.5">
                      <div className="line-clamp-2 text-xs font-semibold text-neutral-900 group-hover:text-blue-700">
                        {item.name}
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-1 text-[10.5px] text-neutral-500">
                        <span className="truncate">{folderName ?? 'Unsorted'}</span>
                        <span className="shrink-0 tabular-nums">
                          {formatShortAge(item.updatedAt)}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between gap-2 border-t border-black/[0.07] bg-white px-4 py-2.5">
          <button
            type="button"
            data-testid="quick-home-import-pdf"
            onClick={onImportPdf}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition-colors"
          >
            <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Import PDF from Device…</span>
          </button>

          <button
            type="button"
            data-testid="quick-home-full-link"
            onClick={onOpenFullHome}
            className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950 transition-colors"
          >
            <span>Open Full Home</span>
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
};
