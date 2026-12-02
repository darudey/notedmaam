import { memo, useEffect, type RefObject } from 'react';
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';

export interface PdfSearchBarProps {
  searchInputRef: RefObject<HTMLInputElement | null>;
  searchQuery: string;
  onChangeQuery: (query: string) => void;
  isSearching: boolean;
  matchCount: number;
  searchCursor: number;
  onJumpMatch: (delta: number) => void;
  onClose: () => void;
}

export const PdfSearchBar = memo(function PdfSearchBar({
  searchInputRef,
  searchQuery,
  onChangeQuery,
  isSearching,
  matchCount,
  searchCursor,
  onJumpMatch,
  onClose,
}: PdfSearchBarProps) {
  useEffect(() => {
    searchInputRef.current?.focus();
  }, [searchInputRef]);

  return (
    <div
      data-testid="pdf-search-bar"
      className="absolute right-4 top-3 z-30 flex items-center gap-1.5 rounded-xl border border-neutral-200 bg-white/98 px-2.5 py-1.5 shadow-lg backdrop-blur-xs"
    >
      <Search className="h-3.5 w-3.5 text-neutral-400 shrink-0" aria-hidden="true" />
      <input
        ref={searchInputRef}
        type="search"
        value={searchQuery}
        onChange={(e) => onChangeQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            onJumpMatch(e.shiftKey ? -1 : 1);
          }
        }}
        placeholder="Find in PDF…"
        aria-label="Search text inside PDF"
        className="w-40 sm:w-52 bg-transparent text-xs text-neutral-900 placeholder:text-neutral-400 outline-none"
      />
      {searchQuery.trim() && (
        <span
          data-testid="pdf-search-count"
          className="font-mono text-[11px] text-neutral-500 tabular-nums whitespace-nowrap"
        >
          {isSearching ? '…' : matchCount > 0 ? `${searchCursor + 1}/${matchCount} pg` : '0'}
        </span>
      )}
      <button
        type="button"
        onClick={() => onJumpMatch(-1)}
        disabled={matchCount === 0}
        aria-label="Previous search match"
        className="inline-flex h-6 w-6 items-center justify-center rounded text-neutral-600 hover:bg-neutral-100 disabled:opacity-35"
      >
        <ChevronUp className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={() => onJumpMatch(1)}
        disabled={matchCount === 0}
        aria-label="Next search match"
        className="inline-flex h-6 w-6 items-center justify-center rounded text-neutral-600 hover:bg-neutral-100 disabled:opacity-35"
      >
        <ChevronDown className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={onClose}
        aria-label="Close PDF search"
        className="inline-flex h-6 w-6 items-center justify-center rounded text-neutral-400 hover:bg-neutral-100 hover:text-neutral-800"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
});
