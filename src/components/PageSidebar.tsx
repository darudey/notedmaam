import { memo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  Copy,
  FilePlus2,
  Trash2,
  X,
} from 'lucide-react';
import type { DocumentPage, PaperTemplate } from '../pad/types';

interface PageSidebarProps {
  open: boolean;
  onClose: () => void;
  pages: readonly DocumentPage[];
  activePageId: string;
  thumbnails: Readonly<Record<string, string>>;
  annotatedPageIds: ReadonlySet<string>;
  onSelectPage: (pageId: string) => void;
  onInsertPage: (template: PaperTemplate) => void;
  onDuplicatePage: (pageId: string) => void;
  onDeletePage: (pageId: string) => void;
  onMovePage: (pageId: string, direction: 'up' | 'down') => void;
  onChangeScratchpadTemplate: (pageId: string, template: PaperTemplate) => void;
  onToggleBookmark: (pageId: string) => void;
}

const TEMPLATES: Array<{ id: PaperTemplate; label: string }> = [
  { id: 'cornell', label: 'Cornell' },
  { id: 'ruled', label: 'Ruled' },
  { id: 'grid', label: 'Grid' },
  { id: 'dotted', label: 'Dotted' },
  { id: 'blank', label: 'Blank' },
];

export const PageSidebar = memo(function PageSidebar({
  open,
  onClose,
  pages,
  activePageId,
  thumbnails,
  annotatedPageIds,
  onSelectPage,
  onInsertPage,
  onDuplicatePage,
  onDeletePage,
  onMovePage,
  onChangeScratchpadTemplate,
  onToggleBookmark,
}: PageSidebarProps) {
  const [filterMode, setFilterMode] = useState<'all' | 'saved' | 'annotated'>('all');
  const [showAddMenu, setShowAddMenu] = useState(false);

  if (!open) {
    return null;
  }

  const visiblePages =
    filterMode === 'saved'
      ? pages.filter((p) => p.bookmarked)
      : filterMode === 'annotated'
        ? pages.filter((p) => annotatedPageIds.has(p.id))
        : pages;

  const content = (
    <aside
      aria-label="Document pages"
      className="flex h-full w-60 flex-col border-r border-neutral-200 bg-[#F7F8FA] select-none"
    >
      <div className="flex items-center justify-between border-b border-neutral-200/80 px-2.5 py-2.5">
        <div className="flex items-center gap-0.5 rounded-md bg-neutral-200/70 p-0.5 text-[11px]">
          <button
            type="button"
            data-testid="sidebar-filter-all"
            onClick={() => setFilterMode('all')}
            className={`rounded px-2 py-1 font-medium transition-colors ${
              filterMode === 'all' ? 'bg-white text-neutral-950 shadow-xs' : 'text-neutral-600'
            }`}
          >
            All ({pages.length})
          </button>
          <button
            type="button"
            data-testid="sidebar-filter-saved"
            onClick={() => setFilterMode('saved')}
            className={`rounded px-2 py-1 font-medium transition-colors ${
              filterMode === 'saved' ? 'bg-white text-neutral-950 shadow-xs' : 'text-neutral-600'
            }`}
          >
            Saved
          </button>
          <button
            type="button"
            data-testid="sidebar-filter-annotated"
            onClick={() => setFilterMode('annotated')}
            className={`rounded px-2 py-1 font-medium transition-colors ${
              filterMode === 'annotated' ? 'bg-white text-neutral-950 shadow-xs' : 'text-neutral-600'
            }`}
          >
            Notes ({annotatedPageIds.size})
          </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close pages sidebar"
          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-200/70 hover:text-neutral-900 lg:hidden"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Page Thumbnails List */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {visiblePages.length === 0 ? (
          <p className="py-8 text-center text-xs text-neutral-500">
            {filterMode === 'saved'
              ? 'No bookmarked pages yet.'
              : filterMode === 'annotated'
                ? 'No annotated pages yet.'
                : 'Loading pages…'}
          </p>
        ) : (
          visiblePages.map((page) => {
            const pageIndex = pages.findIndex((p) => p.id === page.id);
            const isActive = page.id === activePageId;
            const thumb = page.pdfPageIndex !== null ? thumbnails[page.id] : undefined;

            return (
              <div
                key={page.id}
                className={`group rounded-lg p-2 transition-colors ${
                  isActive ? 'bg-blue-50/90 ring-1 ring-blue-500' : 'hover:bg-neutral-200/50'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectPage(page.id)}
                  className="block w-full text-left focus-visible:outline-2 focus-visible:outline-blue-600 rounded"
                >
                  <div
                    className="relative mx-auto overflow-hidden rounded border border-neutral-300/80 bg-white shadow-xs"
                    style={{
                      aspectRatio: `${page.width} / ${page.height}`,
                      maxHeight: 168,
                    }}
                  >
                    {thumb ? (
                      <img
                        src={thumb}
                        alt={`Page ${pageIndex + 1} preview`}
                        style={
                          page.rotation
                            ? { transform: `rotate(${page.rotation}deg)` }
                            : undefined
                        }
                        className="h-full w-full object-contain transition-transform"
                      />
                    ) : (
                      <div className="flex h-full w-full flex-col items-center justify-center p-2 text-[10px] font-medium text-neutral-400">
                        {page.template === 'ruled' && (
                          <div className="h-full w-full space-y-2 border-l border-red-200 pl-2 pt-2">
                            <div className="h-px bg-neutral-200" />
                            <div className="h-px bg-neutral-200" />
                            <div className="h-px bg-neutral-200" />
                            <div className="h-px bg-neutral-200" />
                            <div className="h-px bg-neutral-200" />
                          </div>
                        )}
                        {page.template === 'grid' && (
                          <div
                            className="h-full w-full opacity-60"
                            style={{
                              backgroundImage:
                                'linear-gradient(to right, #cbd5e1 1px, transparent 1px), linear-gradient(to bottom, #cbd5e1 1px, transparent 1px)',
                              backgroundSize: '12px 12px',
                            }}
                          />
                        )}
                        {page.template === 'dotted' && (
                          <div
                            className="h-full w-full opacity-70"
                            style={{
                              backgroundImage: 'radial-gradient(#94a3b8 1px, transparent 1px)',
                              backgroundSize: '10px 10px',
                            }}
                          />
                        )}
                        {page.template === 'cornell' && (
                          <div className="flex h-full w-full flex-col border border-neutral-200/60">
                            <div className="h-3 border-b border-neutral-300" />
                            <div className="flex flex-1">
                              <div className="w-[30%] border-r border-neutral-300" />
                              <div className="flex-1 space-y-1.5 p-1">
                                <div className="h-px bg-neutral-200" />
                                <div className="h-px bg-neutral-200" />
                                <div className="h-px bg-neutral-200" />
                                <div className="h-px bg-neutral-200" />
                              </div>
                            </div>
                            <div className="h-4 border-t border-neutral-300" />
                          </div>
                        )}
                        {page.template === 'blank' && (
                          <span>{page.pdfPageIndex !== null ? `PDF ${page.pdfPageIndex}` : 'Blank'}</span>
                        )}
                      </div>
                    )}
                    {annotatedPageIds.has(page.id) && (
                      <span
                        title="Page has annotations"
                        className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-blue-600 ring-2 ring-white"
                      />
                    )}
                  </div>
                </button>

                <div className="mt-1.5 flex items-center justify-between px-0.5">
                  <span className="font-mono text-[11px] font-medium text-neutral-600 tabular-nums">
                    {pageIndex + 1}
                    {page.pdfPageIndex === null ? ` · ${page.template}` : ''}
                  </span>

                  <div className="flex items-center gap-0.5">
                    {filterMode === 'all' && pageIndex > 0 && (
                      <button
                        type="button"
                        onClick={() => onMovePage(page.id, 'up')}
                        aria-label={`Move page ${pageIndex + 1} up`}
                        title="Move page up"
                        className="inline-flex h-6 w-6 items-center justify-center rounded text-neutral-400 hover:bg-neutral-200/80 hover:text-neutral-700 transition-colors"
                      >
                        <ArrowUp className="h-3 w-3" aria-hidden="true" />
                      </button>
                    )}
                    {filterMode === 'all' && pageIndex < pages.length - 1 && (
                      <button
                        type="button"
                        onClick={() => onMovePage(page.id, 'down')}
                        aria-label={`Move page ${pageIndex + 1} down`}
                        title="Move page down"
                        className="inline-flex h-6 w-6 items-center justify-center rounded text-neutral-400 hover:bg-neutral-200/80 hover:text-neutral-700 transition-colors"
                      >
                        <ArrowDown className="h-3 w-3" aria-hidden="true" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onToggleBookmark(page.id)}
                      aria-label={`Bookmark page ${pageIndex + 1}`}
                      className={`inline-flex h-6 w-6 items-center justify-center rounded transition-colors ${
                        page.bookmarked
                          ? 'text-blue-600'
                          : 'text-neutral-400 hover:bg-neutral-200/80 hover:text-neutral-700'
                      }`}
                    >
                      <Bookmark
                        className="h-3.5 w-3.5"
                        fill={page.bookmarked ? 'currentColor' : 'none'}
                        aria-hidden="true"
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDuplicatePage(page.id)}
                      aria-label={`Duplicate page ${pageIndex + 1}`}
                      title="Duplicate page"
                      className="inline-flex h-6 w-6 items-center justify-center rounded text-neutral-400 hover:bg-neutral-200/80 hover:text-neutral-700 transition-colors"
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    {pages.length > 1 && (
                      <button
                        type="button"
                        onClick={() => onDeletePage(page.id)}
                        aria-label={`Delete page ${pageIndex + 1}`}
                        title="Delete page"
                        className="inline-flex h-6 w-6 items-center justify-center rounded text-neutral-400 hover:bg-red-50 hover:text-red-600 transition-colors"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Quick Template Switcher for Active Scratchpad Page */}
                {isActive && page.pdfPageIndex === null && (
                  <div className="mt-1.5 grid grid-cols-3 gap-1 border-t border-blue-200/60 pt-1.5">
                    {TEMPLATES.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => onChangeScratchpadTemplate(page.id, t.id)}
                        className={`rounded py-0.5 text-[10px] font-medium transition-colors ${
                          page.template === t.id
                            ? 'bg-blue-600 text-white'
                            : 'bg-white text-neutral-600 hover:bg-neutral-100'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Insert Scratchpad Page Footer */}
      <div className="border-t border-neutral-200/80 bg-white p-2.5">
        {showAddMenu ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] font-medium text-neutral-500">Insert page after current</span>
              <button
                type="button"
                onClick={() => setShowAddMenu(false)}
                aria-label="Cancel add page"
                className="text-neutral-400 hover:text-neutral-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {TEMPLATES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    onInsertPage(t.id);
                    setShowAddMenu(false);
                  }}
                  className="rounded-md border border-neutral-200 bg-neutral-50 px-2.5 py-2 text-xs font-medium text-neutral-800 hover:bg-neutral-100 active:bg-neutral-200/70 transition-colors"
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setShowAddMenu(true)}
            className="flex w-full min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs font-medium text-neutral-800 hover:bg-neutral-100 transition-colors"
          >
            <FilePlus2 className="h-4 w-4" aria-hidden="true" />
            <span>Add scratchpad page</span>
          </button>
        )}
      </div>
    </aside>
  );

  return (
    <>
      {/* Desktop persistent left rail */}
      <div className="hidden h-full shrink-0 lg:block">{content}</div>

      {/* Mobile slide-over drawer */}
      <div className="fixed inset-0 z-40 flex lg:hidden">
        <div
          className="fixed inset-0 bg-black/30 backdrop-blur-[1px]"
          onClick={onClose}
          aria-hidden="true"
        />
        <div className="relative z-10 h-full shadow-xl">{content}</div>
      </div>
    </>
  );
});
