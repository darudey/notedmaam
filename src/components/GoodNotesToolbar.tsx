import { memo, useState, type RefObject } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Bookmark,
  BookOpen,
  Circle,
  Cloud,
  CloudOff,
  Download,
  Edit3,
  Eraser,
  Eye,
  EyeOff,
  FileText,
  Folder,
  FolderOpen,
  Hand,
  Highlighter,
  Home,
  Hourglass,
  ImageDown,
  ImagePlus,
  Lasso,
  Lock,
  Maximize2,
  Minus,
  Moon,
  PaintBucket,
  Palette,
  PanelLeft,
  PenTool,
  Plus,
  RefreshCw,
  Redo2,
  RotateCw,
  Ruler,
  ScanSearch,
  Search,
  Shapes,
  Sparkles,
  Square,
  Sticker,
  StickyNote,
  Sun,
  Trash2,
  Triangle,
  Type,
  Undo2,
  Wand2,
  WifiOff,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { CloudSyncSnapshot } from '../cloud/syncManager';
import type { UserPreferences } from '../pad/preferences';
import {
  ERASER_SIZE_PRESETS,
  HIGHLIGHTER_COLORS,
  HIGHLIGHTER_WIDTH_PRESETS,
  PEN_COLORS,
  PEN_WIDTH_PRESETS,
  STICKY_COLORS,
  TAPE_COLORS,
  TAPE_HEIGHT_PRESETS,
  TIMER_PEN_COLORS,
  TIMER_PEN_DURATION_PRESETS,
  type DocumentTabSummary,
  type ElementKind,
  type PageTheme,
  type PaperTemplate,
  type PenStyle,
  type ShapeKind,
  type TimerPenMode,
  type TimerPenStyle,
  type ToolSettings,
  type ToolType,
} from '../pad/types';
import { StudyTimerPopover } from './StudyTimerPopover';

interface GoodNotesToolbarProps {
  tabs: readonly DocumentTabSummary[];
  activeTabId: string;
  onSelectTab: (id: string) => void;
  onCloseTab: (id: string) => void;
  onCreateNotebookTab: (template: PaperTemplate, title: string) => void;
  onImportPdfInNewTab: () => void;
  onOpenFilesPopup: () => void;
  onGoHome: () => void;
  prefs: UserPreferences;
  onOpenSettings: () => void;
  headerStatusRef: RefObject<HTMLSpanElement | null>;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  settings: ToolSettings;
  onUpdateSettings: (patch: Partial<ToolSettings>) => void;
  canUndo: boolean;
  canRedo: boolean;
  hasAnnotations: boolean;
  tapeTotal: number;
  tapeRevealed: number;
  onUndo: () => void;
  onRedo: () => void;
  onClearPage: () => void;
  onToggleAllTapes: (reveal: boolean) => void;
  isBookmarked: boolean;
  onToggleBookmark: () => void;
  onRotatePage: () => void;
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitWidth: () => void;
  zoomWindowOpen: boolean;
  onToggleZoomWindow: () => void;
  rulerVisible: boolean;
  onToggleRuler: () => void;
  readOnly: boolean;
  onToggleReadOnly: () => void;
  onInsertImageClick: () => void;
  searchOpen: boolean;
  onToggleSearch: () => void;
  onImportPdfClick: () => void;
  onExportPdf: () => void;
  onExportPng: () => void;
  isExporting: boolean;
  cloud: CloudSyncSnapshot;
  onOpenCloudStorage: () => void;
}

const TOOL_ITEMS: Array<{ id: ToolType; label: string; icon: typeof PenTool }> = [
  { id: 'pen', label: 'Pen', icon: PenTool },
  { id: 'timer-pen', label: 'Timer Pen', icon: Hourglass },
  { id: 'highlighter', label: 'Highlighter', icon: Highlighter },
  { id: 'eraser', label: 'Eraser', icon: Eraser },
  { id: 'shape', label: 'Shapes', icon: Shapes },
  { id: 'tape', label: 'Tape', icon: EyeOff },
  { id: 'element', label: 'Elements', icon: Sticker },
  { id: 'lasso', label: 'Lasso', icon: Lasso },
  { id: 'text', label: 'Text', icon: Type },
  { id: 'pan', label: 'Pan', icon: Hand },
];

const ELEMENT_ITEMS: Array<{ id: Exclude<ElementKind, 'image'>; label: string; badge: string }> = [
  { id: 'stamp-star', label: 'Key Star', badge: '★ Key' },
  { id: 'stamp-check', label: 'Verified', badge: '✓ Done' },
  { id: 'stamp-alert', label: 'Important', badge: '! Alert' },
  { id: 'stamp-question', label: 'Review', badge: '? Qs' },
  { id: 'diagram-axes', label: 'XY Axes', badge: 'XY' },
  { id: 'diagram-triangle', label: 'Right Triangle', badge: '⊿ Tri' },
  { id: 'diagram-numberline', label: 'Number Line', badge: '←0→' },
];

const SHAPE_ITEMS: Array<{ id: ShapeKind; label: string; icon: typeof Minus }> = [
  { id: 'line', label: 'Line', icon: Minus },
  { id: 'arrow', label: 'Arrow', icon: ArrowUpRight },
  { id: 'rectangle', label: 'Rectangle', icon: Square },
  { id: 'ellipse', label: 'Ellipse', icon: Circle },
  { id: 'triangle', label: 'Triangle', icon: Triangle },
];

const PEN_STYLES: Array<{ id: PenStyle; label: string }> = [
  { id: 'ballpen', label: 'Ball' },
  { id: 'fountain', label: 'Fountain' },
  { id: 'dashed', label: 'Dashed' },
];

const NOTEBOOK_OPTIONS: Array<{ template: PaperTemplate; label: string; title: string }> = [
  { template: 'cornell', label: 'Cornell Notes', title: 'Cornell Study Notes' },
  { template: 'ruled', label: 'Ruled Notebook', title: 'Ruled Scratchpad' },
  { template: 'grid', label: 'Grid Paper', title: 'Grid Worksheet' },
  { template: 'dotted', label: 'Dotted Journal', title: 'Dotted Notes' },
  { template: 'blank', label: 'Blank Canvas', title: 'Blank Scratchpad' },
];

const THEME_CYCLE: PageTheme[] = ['light', 'sepia', 'dark'];

export const GoodNotesToolbar = memo(function GoodNotesToolbar({
  tabs,
  activeTabId,
  onSelectTab,
  onCloseTab,
  onCreateNotebookTab,
  onImportPdfInNewTab,
  onOpenFilesPopup,
  onGoHome,
  prefs,
  onOpenSettings,
  headerStatusRef,
  sidebarOpen,
  onToggleSidebar,
  settings,
  onUpdateSettings,
  canUndo,
  canRedo,
  hasAnnotations,
  tapeTotal,
  tapeRevealed,
  onUndo,
  onRedo,
  onClearPage,
  onToggleAllTapes,
  isBookmarked,
  onToggleBookmark,
  onRotatePage,
  zoom,
  onZoomIn,
  onZoomOut,
  onFitWidth,
  zoomWindowOpen,
  onToggleZoomWindow,
  rulerVisible,
  onToggleRuler,
  readOnly,
  onToggleReadOnly,
  onInsertImageClick,
  searchOpen,
  onToggleSearch,
  onImportPdfClick,
  onExportPdf,
  onExportPng,
  isExporting,
  cloud,
  onOpenCloudStorage,
}: GoodNotesToolbarProps) {
  const [newTabMenuOpen, setNewTabMenuOpen] = useState(false);

  const isHighlighter = settings.tool === 'highlighter';
  const isTimerPen = settings.tool === 'timer-pen';
  const showColorAndSize =
    settings.tool === 'pen' ||
    settings.tool === 'timer-pen' ||
    settings.tool === 'highlighter' ||
    settings.tool === 'shape' ||
    settings.tool === 'text';

  const cycleTheme = () => {
    const idx = THEME_CYCLE.indexOf(settings.pageTheme);
    const next = THEME_CYCLE[(idx + 1) % THEME_CYCLE.length];
    onUpdateSettings({ pageTheme: next });
  };

  const activeColors = isHighlighter
    ? HIGHLIGHTER_COLORS
    : isTimerPen
      ? TIMER_PEN_COLORS
      : PEN_COLORS;
  const currentColor = isHighlighter
    ? settings.highlighterColor
    : isTimerPen
      ? settings.timerPenColor
      : settings.tool === 'text'
        ? settings.textColor
        : settings.penColor;
  const isCustomTimerColor =
    isTimerPen &&
    !TIMER_PEN_COLORS.some((c) => c.hex.toLowerCase() === settings.timerPenColor.toLowerCase());

  const activeWidths = isHighlighter ? HIGHLIGHTER_WIDTH_PRESETS : PEN_WIDTH_PRESETS;
  const currentWidth = isHighlighter
    ? settings.highlighterWidth
    : isTimerPen
      ? settings.timerPenWidth
      : settings.penWidth;
  const allTapesRevealed = tapeTotal > 0 && tapeRevealed >= tapeTotal;

  const initials =
    prefs.profileName
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? '')
      .join('') || 'GN';

  return (
    <header
      data-testid="workspace-header"
      className="shrink-0 border-b border-neutral-200 bg-white pt-[env(safe-area-inset-top)] select-none"
    >
      {/* HEADER 1 (40px): Home, Sidebar, Multi-Document Tabs + New, Undo/Redo, Import/Export & Profile/Settings */}
      <div
        data-testid="header-row-1"
        className="relative z-40 flex h-10 items-center justify-between gap-1.5 border-b border-black/[0.07] bg-[#E9ECF1] px-2 sm:px-3"
      >
        {/* Left: Home Library + Thumbnails Sidebar Toggle */}
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            data-testid="go-home-btn"
            onClick={onGoHome}
            aria-label="Go to Home library"
            title="GoodNotes Home Library"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-neutral-700 hover:bg-white/80 hover:text-neutral-950 transition-colors shrink-0"
          >
            <Home className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onToggleSidebar}
            aria-label="Toggle pages sidebar"
            aria-expanded={sidebarOpen}
            title="Pages sidebar"
            className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors shrink-0 ${
              sidebarOpen
                ? 'bg-white text-neutral-950 shadow-2xs'
                : 'text-neutral-600 hover:bg-white/70 hover:text-neutral-950'
            }`}
          >
            <PanelLeft className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Center: Multi-Document Tabs + Pinned "+ New" Menu */}
        <div
          data-testid="document-tabs"
          className="flex min-w-0 flex-1 items-end gap-1 self-stretch pt-1.5"
        >
          <div className="flex min-w-0 items-end gap-1 overflow-x-auto no-scrollbar">
            {tabs.map((tab) => {
              const isActive = tab.id === activeTabId;
              return (
                <div
                  key={tab.id}
                  role="tab"
                  aria-selected={isActive}
                  data-testid={`doc-tab-${tab.id}`}
                  onClick={() => onSelectTab(tab.id)}
                  className={`group flex h-8 max-w-[140px] sm:max-w-[210px] shrink-0 cursor-pointer items-center gap-1.5 rounded-t-lg px-2.5 text-[11.5px] font-medium transition-colors ${
                    isActive
                      ? 'border border-b-0 border-black/[0.08] bg-white text-neutral-950 shadow-[0_-1px_3px_rgba(0,0,0,0.03)]'
                      : 'text-neutral-600 hover:bg-white/60 hover:text-neutral-900'
                  }`}
                >
                  {tab.kind === 'pdf' ? (
                    <FileText
                      className={`h-3.5 w-3.5 shrink-0 ${isActive ? 'text-blue-600' : 'text-neutral-500'}`}
                      aria-hidden="true"
                    />
                  ) : (
                    <BookOpen
                      className={`h-3.5 w-3.5 shrink-0 ${isActive ? 'text-emerald-600' : 'text-neutral-500'}`}
                      aria-hidden="true"
                    />
                  )}
                  <span className="truncate">{tab.name}</span>
                  <span className="hidden sm:inline shrink-0 text-[10px] text-neutral-400 tabular-nums">
                    ({tab.pageCount})
                  </span>
                  {tabs.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onCloseTab(tab.id);
                      }}
                      title="Close tab"
                      aria-label={`Close ${tab.name}`}
                      className="ml-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded text-neutral-400 hover:bg-neutral-200/80 hover:text-neutral-800"
                    >
                      <X className="h-2.5 w-2.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <div className="relative shrink-0 self-center pb-0.5">
            <button
              type="button"
              data-testid="new-tab-btn"
              onClick={() => setNewTabMenuOpen((v) => !v)}
              title="New Notebook or Open PDF in New Tab"
              aria-label="New tab"
              className="flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-semibold text-neutral-600 hover:bg-white/80 hover:text-neutral-950 transition-colors"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden md:inline">New</span>
            </button>

            {newTabMenuOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setNewTabMenuOpen(false)} />
                <div
                  data-testid="new-tab-menu"
                  className="fixed right-3 top-11 z-50 w-56 rounded-xl border border-black/10 bg-white p-1.5 shadow-xl sm:absolute sm:left-0 sm:right-auto sm:top-full sm:mt-1"
                >
                  <button
                    type="button"
                    data-testid="new-tab-open-files"
                    onClick={() => {
                      setNewTabMenuOpen(false);
                      onOpenFilesPopup();
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-lg bg-blue-50/70 px-2.5 py-2 text-left text-xs font-semibold text-blue-700 hover:bg-blue-100/80 transition-colors"
                  >
                    <span className="flex items-center gap-2">
                      <Folder className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
                      <span>Files</span>
                    </span>
                    <span className="rounded bg-white/90 px-1.5 py-0.5 text-[10px] font-medium text-blue-600 shadow-2xs">
                      Library
                    </span>
                  </button>
                  <div className="my-1.5 border-t border-black/[0.06]" />
                  <div className="px-2 py-1 text-[10px] font-semibold tracking-wider text-neutral-400">
                    New notebook tab
                  </div>
                  {NOTEBOOK_OPTIONS.map((opt) => (
                    <button
                      key={opt.template}
                      type="button"
                      data-testid={`new-tab-${opt.template}`}
                      onClick={() => {
                        onCreateNotebookTab(opt.template, opt.title);
                        setNewTabMenuOpen(false);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-neutral-800 hover:bg-blue-50 hover:text-blue-700"
                    >
                      <BookOpen className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                      {opt.label}
                    </button>
                  ))}
                  <div className="my-1 border-t border-black/[0.06]" />
                  <button
                    type="button"
                    data-testid="new-tab-import-pdf"
                    onClick={() => {
                      setNewTabMenuOpen(false);
                      onImportPdfInNewTab();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-semibold text-neutral-700 hover:bg-neutral-100"
                  >
                    <FolderOpen className="h-3.5 w-3.5 text-neutral-500" aria-hidden="true" />
                    Import PDF from Device…
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Right: Quiet status + Undo/Redo + Import/Export + Profile & Settings */}
        <div className="flex shrink-0 items-center gap-1">
          <span
            ref={headerStatusRef}
            data-testid="writing-status"
            data-status="ready"
            className="hidden xl:inline px-1 text-[11px] text-neutral-500 whitespace-nowrap shrink-0"
          >
            Ready
          </span>

          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            aria-label="Undo"
            title="Undo (Ctrl+Z)"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-neutral-700 hover:bg-white/80 disabled:opacity-35 disabled:hover:bg-transparent transition-colors shrink-0"
          >
            <Undo2 className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            aria-label="Redo"
            title="Redo (Ctrl+Shift+Z)"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-neutral-700 hover:bg-white/80 disabled:opacity-35 disabled:hover:bg-transparent transition-colors shrink-0"
          >
            <Redo2 className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            data-testid="open-cloud-storage-btn"
            onClick={onOpenCloudStorage}
            aria-label="Google Drive Cloud Storage"
            title={
              !cloud.isOnline
                ? 'Offline — saved in local cache'
                : cloud.conflicts.length > 0
                  ? `${cloud.conflicts.length} sync conflict(s) — click to resolve`
                  : cloud.connectionStatus === 'connected'
                    ? cloud.pendingCount > 0
                      ? `Google Drive connected · ${cloud.pendingCount} pending upload(s)`
                      : 'Google Drive synced'
                    : cloud.connectionStatus === 'token-expired'
                      ? 'Google Drive session expired — reconnect'
                      : 'Connect Google Drive cloud storage'
            }
            className={`relative inline-flex h-8 items-center gap-1.5 rounded-lg border px-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              cloud.conflicts.length > 0
                ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                : cloud.syncStatus === 'error' || cloud.connectionStatus === 'token-expired'
                  ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                  : cloud.connectionStatus === 'connected'
                    ? 'border-emerald-200/80 bg-white text-emerald-700 hover:bg-emerald-50'
                    : 'border-black/[0.08] bg-white text-neutral-700 hover:bg-neutral-50'
            }`}
          >
            {!cloud.isOnline ? (
              <WifiOff className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
            ) : cloud.conflicts.length > 0 ? (
              <AlertTriangle className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
            ) : cloud.syncStatus === 'syncing' ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin text-blue-600" aria-hidden="true" />
            ) : cloud.connectionStatus === 'connected' ? (
              <Cloud className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
            ) : (
              <CloudOff className="h-3.5 w-3.5 text-neutral-500" aria-hidden="true" />
            )}
            <span className="hidden lg:inline">
              {!cloud.isOnline
                ? 'Offline'
                : cloud.conflicts.length > 0
                  ? 'Conflict'
                  : cloud.syncStatus === 'syncing'
                    ? 'Syncing'
                    : cloud.connectionStatus === 'connected'
                      ? cloud.pendingCount > 0
                        ? `Sync (${cloud.pendingCount})`
                        : 'Drive'
                      : cloud.connectionStatus === 'token-expired'
                        ? 'Reconnect'
                        : 'Drive'}
            </span>
          </button>

          <button
            type="button"
            onClick={onImportPdfClick}
            aria-label="Import PDF"
            title="Import PDF into current tab"
            className="hidden sm:inline-flex h-8 items-center gap-1.5 rounded-lg border border-black/[0.08] bg-white px-2.5 text-xs font-medium text-neutral-800 hover:bg-neutral-50 transition-colors whitespace-nowrap shrink-0"
          >
            <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden lg:inline">Import</span>
          </button>

          <button
            type="button"
            onClick={onExportPdf}
            disabled={isExporting}
            aria-label="Export annotated PDF"
            title="Export annotated PDF"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-neutral-950 px-2.5 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden md:inline">{isExporting ? 'Exporting…' : 'Export PDF'}</span>
          </button>

          <button
            type="button"
            data-testid="open-settings-btn"
            onClick={onOpenSettings}
            aria-label="Profile and Settings"
            title={`Profile & Settings · Palm: ${prefs.palmRejectionMode} · Scroll: ${prefs.scrollDirection}`}
            className="ml-0.5 inline-flex h-8 w-8 items-center justify-center rounded-full text-[11px] font-bold text-white shadow-xs hover:opacity-90 transition-opacity shrink-0"
            style={{ backgroundColor: prefs.profileAvatarColor }}
          >
            {initials}
          </button>
        </div>
      </div>

      {/* HEADER 2 (46px): Tools + Contextual Options + Adjusted Middle-Header Utilities */}
      <div
        data-testid="header-row-2"
        className="flex h-12 items-center justify-between gap-2 overflow-x-auto bg-white px-2 sm:px-3 no-scrollbar"
      >
        {readOnly ? (
          /* Quiet Read-Only Ribbon (still strictly 2 headers total!) */
          <div className="flex w-full items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-medium text-neutral-600 whitespace-nowrap">
              <Lock className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
              <span>Reading Mode · Tap Study Tape to peek</span>
            </div>
            <button
              type="button"
              onClick={onToggleReadOnly}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
            >
              <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Back to Edit</span>
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-1 shrink-0">
            {/* Primary Tool Selector */}
            <div className="flex items-center gap-0.5 rounded-lg bg-neutral-100/90 p-0.5">
              {TOOL_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = settings.tool === item.id;
                const isTimer = item.id === 'timer-pen';
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`tool-${item.id}`}
                    onClick={() => onUpdateSettings({ tool: item.id })}
                    aria-label={item.label}
                    aria-pressed={active}
                    title={
                      isTimer
                        ? `Timer Pen — auto-erases after ${settings.timerPenDurationSec}s`
                        : item.label
                    }
                    className={`inline-flex h-9 items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? isTimer
                          ? 'bg-violet-600 text-white shadow-xs'
                          : 'bg-white text-blue-600 shadow-xs'
                        : 'text-neutral-600 hover:text-neutral-950'
                    }`}
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                    <span className="hidden 2xl:inline">{item.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="mx-1 h-5 w-px bg-neutral-200 shrink-0" aria-hidden="true" />

            {/* Contextual Tool Options */}
            {showColorAndSize && (
              <div className="flex items-center gap-1.5 shrink-0">
                {/* Timer Pen Mode Switch: Color Pen vs Laser Pen */}
                {isTimerPen && (
                  <>
                    <div
                      className="flex items-center gap-0.5 rounded-md bg-neutral-100 p-0.5"
                      role="group"
                      aria-label="Timer pen style"
                    >
                      {(
                        [
                          { id: 'pen', label: 'Color Pen', icon: PenTool },
                          { id: 'laser', label: 'Laser', icon: Sparkles },
                        ] as Array<{ id: TimerPenStyle; label: string; icon: typeof PenTool }>
                      ).map((st) => {
                        const StIcon = st.icon;
                        const active = settings.timerPenStyle === st.id;
                        return (
                          <button
                            key={st.id}
                            type="button"
                            data-testid={`timer-pen-style-${st.id}`}
                            aria-pressed={active}
                            onClick={() => {
                              if (
                                st.id === 'laser' &&
                                settings.timerPenColor.toLowerCase() === '#111111'
                              ) {
                                onUpdateSettings({
                                  timerPenStyle: 'laser',
                                  timerPenColor: '#EF4444',
                                });
                              } else {
                                onUpdateSettings({ timerPenStyle: st.id });
                              }
                            }}
                            className={`inline-flex h-7 items-center gap-1 rounded px-2 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                              active
                                ? st.id === 'laser'
                                  ? 'bg-rose-600 text-white shadow-xs'
                                  : 'bg-white text-violet-700 shadow-xs'
                                : 'text-neutral-600 hover:text-neutral-950'
                            }`}
                          >
                            <StIcon className="h-3 w-3" aria-hidden="true" />
                            <span>{st.label}</span>
                          </button>
                        );
                      })}
                    </div>
                    <div className="h-4 w-px bg-neutral-200 shrink-0" aria-hidden="true" />
                  </>
                )}

                <div className="flex items-center gap-0.5" role="group" aria-label="Color swatches">
                  {activeColors.map((c) => {
                    const selected = currentColor.toLowerCase() === c.hex.toLowerCase();
                    return (
                      <button
                        key={c.hex}
                        type="button"
                        data-testid={
                          isTimerPen ? `timer-color-${c.hex.slice(1).toLowerCase()}` : undefined
                        }
                        onClick={() => {
                          if (isHighlighter) {
                            onUpdateSettings({ highlighterColor: c.hex });
                          } else if (isTimerPen) {
                            onUpdateSettings({ timerPenColor: c.hex });
                          } else if (settings.tool === 'text') {
                            onUpdateSettings({ textColor: c.hex });
                          } else {
                            onUpdateSettings({ penColor: c.hex });
                          }
                        }}
                        aria-label={c.name}
                        aria-pressed={selected}
                        title={c.name}
                        className={`inline-flex h-6.5 w-6.5 items-center justify-center rounded-full transition-transform ${
                          selected
                            ? isTimerPen && settings.timerPenStyle === 'laser'
                              ? 'ring-2 ring-rose-500 ring-offset-1 scale-105'
                              : 'ring-2 ring-blue-600 ring-offset-1 scale-105'
                            : 'hover:scale-105'
                        }`}
                      >
                        <span
                          className="h-4 w-4 rounded-full border border-black/15"
                          style={{
                            backgroundColor: c.hex,
                            boxShadow:
                              isTimerPen && settings.timerPenStyle === 'laser'
                                ? `0 0 6px ${c.hex}99`
                                : undefined,
                          }}
                        />
                      </button>
                    );
                  })}

                  {/* Custom color picker for Timer Pen */}
                  {isTimerPen && (
                    <label
                      title="Custom pen color"
                      className={`relative ml-0.5 inline-flex h-6.5 w-6.5 cursor-pointer items-center justify-center rounded-full border transition-transform hover:scale-105 ${
                        isCustomTimerColor
                          ? 'ring-2 ring-violet-600 ring-offset-1 border-transparent'
                          : 'border-neutral-300 bg-neutral-50 text-neutral-600 hover:bg-neutral-100'
                      }`}
                      style={
                        isCustomTimerColor ? { backgroundColor: settings.timerPenColor } : undefined
                      }
                    >
                      <Palette
                        className={`h-3.5 w-3.5 ${
                          isCustomTimerColor ? 'text-white drop-shadow-xs' : 'text-neutral-600'
                        }`}
                        aria-hidden="true"
                      />
                      <input
                        type="color"
                        aria-label="Custom timer pen color"
                        data-testid="timer-pen-custom-color"
                        value={settings.timerPenColor}
                        onChange={(e) => onUpdateSettings({ timerPenColor: e.target.value })}
                        className="sr-only"
                      />
                    </label>
                  )}
                </div>

                {settings.tool !== 'text' && (
                  <>
                    <div className="h-4 w-px bg-neutral-200 shrink-0" aria-hidden="true" />
                    <div className="flex items-center gap-0.5" role="group" aria-label="Stroke width">
                      {activeWidths.map((w, idx) => {
                        const selected = Math.abs(currentWidth - w) < 0.3;
                        const dotSize = idx === 0 ? 5 : idx === 1 ? 8 : 11;
                        return (
                          <button
                            key={w}
                            type="button"
                            onClick={() => {
                              if (isHighlighter) {
                                onUpdateSettings({ highlighterWidth: w });
                              } else if (isTimerPen) {
                                onUpdateSettings({ timerPenWidth: w });
                              } else {
                                onUpdateSettings({ penWidth: w });
                              }
                            }}
                            aria-label={`Stroke thickness ${idx + 1}`}
                            aria-pressed={selected}
                            className={`inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
                              selected
                                ? 'bg-neutral-900 text-white'
                                : 'text-neutral-700 hover:bg-neutral-100'
                            }`}
                          >
                            <span
                              className="rounded-full bg-current"
                              style={{ width: dotSize, height: dotSize }}
                            />
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}

                {/* Pen Style + Hold-to-Snap */}
                {settings.tool === 'pen' && (
                  <>
                    <div className="h-4 w-px bg-neutral-200 shrink-0" aria-hidden="true" />
                    <div
                      className="flex items-center gap-0.5 rounded-md bg-neutral-100 p-0.5"
                      role="group"
                      aria-label="Pen style"
                    >
                      {PEN_STYLES.map((st) => {
                        const active = settings.penStyle === st.id;
                        return (
                          <button
                            key={st.id}
                            type="button"
                            onClick={() => onUpdateSettings({ penStyle: st.id })}
                            aria-pressed={active}
                            className={`rounded px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                              active
                                ? 'bg-white text-neutral-950 shadow-xs'
                                : 'text-neutral-600 hover:text-neutral-900'
                            }`}
                          >
                            {st.label}
                          </button>
                        );
                      })}
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSettings({ penHoldToSnap: !settings.penHoldToSnap })
                      }
                      aria-pressed={settings.penHoldToSnap}
                      title="Hold stylus/finger still at end of stroke to auto-snap to crisp shape"
                      className={`inline-flex h-8 items-center gap-1 rounded-md border px-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        settings.penHoldToSnap
                          ? 'border-blue-200 bg-blue-50 text-blue-700'
                          : 'border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50'
                      }`}
                    >
                      <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Auto-shape</span>
                    </button>
                  </>
                )}

                {/* Timer Pen Auto-Erase Duration + Group/Stroke Mode */}
                {isTimerPen && (
                  <>
                    <div className="h-4 w-px bg-neutral-200 shrink-0" aria-hidden="true" />
                    <div
                      className="flex items-center gap-0.5 rounded-md bg-violet-50 p-0.5"
                      role="group"
                      aria-label="Auto-erase duration"
                    >
                      {TIMER_PEN_DURATION_PRESETS.map((sec) => {
                        const active = settings.timerPenDurationSec === sec;
                        return (
                          <button
                            key={sec}
                            type="button"
                            data-testid={`timer-pen-sec-${sec}`}
                            aria-pressed={active}
                            onClick={() => onUpdateSettings({ timerPenDurationSec: sec })}
                            className={`h-7 rounded px-2 font-mono text-[11px] font-semibold tabular-nums transition-colors ${
                              active
                                ? 'bg-violet-600 text-white shadow-xs'
                                : 'text-violet-700 hover:bg-violet-100'
                            }`}
                          >
                            {sec}s
                          </button>
                        );
                      })}
                    </div>

                    <div
                      className="flex items-center gap-0.5 rounded-md bg-neutral-100 p-0.5"
                      role="group"
                      aria-label="Timer pen mode"
                    >
                      {(
                        [
                          { id: 'group', label: 'After pause' },
                          { id: 'per-stroke', label: 'Per stroke' },
                        ] as Array<{ id: TimerPenMode; label: string }>
                      ).map((m) => {
                        const active = settings.timerPenMode === m.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            data-testid={`timer-pen-mode-${m.id}`}
                            aria-pressed={active}
                            onClick={() => onUpdateSettings({ timerPenMode: m.id })}
                            className={`h-7 rounded px-2 text-[11px] font-medium transition-colors whitespace-nowrap ${
                              active
                                ? 'bg-white text-neutral-950 shadow-xs'
                                : 'text-neutral-600 hover:text-neutral-900'
                            }`}
                          >
                            {m.label}
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}

                {/* Highlighter Straight-Line Toggle */}
                {isHighlighter && (
                  <>
                    <div className="h-4 w-px bg-neutral-200 shrink-0" aria-hidden="true" />
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          highlighterStraightLine: !settings.highlighterStraightLine,
                        })
                      }
                      aria-pressed={settings.highlighterStraightLine}
                      className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        settings.highlighterStraightLine
                          ? 'border-blue-200 bg-blue-50 text-blue-700'
                          : 'border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50'
                      }`}
                    >
                      <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Straight</span>
                    </button>
                  </>
                )}

                {/* Shape Kind Selector + Fill */}
                {settings.tool === 'shape' && (
                  <>
                    <div className="h-4 w-px bg-neutral-200 shrink-0" aria-hidden="true" />
                    <div className="flex items-center gap-0.5" role="group" aria-label="Shape type">
                      {SHAPE_ITEMS.map((sh) => {
                        const Icon = sh.icon;
                        const active = settings.shapeKind === sh.id;
                        return (
                          <button
                            key={sh.id}
                            type="button"
                            onClick={() => onUpdateSettings({ shapeKind: sh.id })}
                            aria-label={sh.label}
                            aria-pressed={active}
                            title={sh.label}
                            className={`inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
                              active
                                ? 'bg-blue-50 text-blue-600'
                                : 'text-neutral-600 hover:bg-neutral-100'
                            }`}
                          >
                            <Icon className="h-4 w-4" aria-hidden="true" />
                          </button>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      onClick={() => onUpdateSettings({ shapeFill: !settings.shapeFill })}
                      aria-pressed={settings.shapeFill}
                      className={`inline-flex h-8 items-center gap-1 rounded-md border px-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        settings.shapeFill
                          ? 'border-blue-200 bg-blue-50 text-blue-700'
                          : 'border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50'
                      }`}
                    >
                      <PaintBucket className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Fill</span>
                    </button>
                  </>
                )}

                {/* Text Plain vs Sticky + Size */}
                {settings.tool === 'text' && (
                  <>
                    <div className="h-4 w-px bg-neutral-200 shrink-0" aria-hidden="true" />
                    <div className="flex items-center gap-0.5 rounded-md bg-neutral-100 p-0.5">
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ textVariant: 'plain' })}
                        aria-pressed={settings.textVariant === 'plain'}
                        className={`inline-flex h-7 items-center gap-1 rounded px-2 text-xs font-medium transition-colors ${
                          settings.textVariant === 'plain'
                            ? 'bg-white text-neutral-950 shadow-xs'
                            : 'text-neutral-600'
                        }`}
                      >
                        <Type className="h-3 w-3" />
                        <span>Plain</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ textVariant: 'sticky' })}
                        aria-pressed={settings.textVariant === 'sticky'}
                        className={`inline-flex h-7 items-center gap-1 rounded px-2 text-xs font-medium transition-colors ${
                          settings.textVariant === 'sticky'
                            ? 'bg-white text-neutral-950 shadow-xs'
                            : 'text-neutral-600'
                        }`}
                      >
                        <StickyNote className="h-3 w-3" />
                        <span>Sticky</span>
                      </button>
                    </div>

                    {settings.textVariant === 'sticky' && (
                      <div className="flex items-center gap-1" role="group" aria-label="Sticky card color">
                        {STICKY_COLORS.map((sc) => {
                          const selected =
                            settings.stickyBgColor.toLowerCase() === sc.hex.toLowerCase();
                          return (
                            <button
                              key={sc.hex}
                              type="button"
                              onClick={() => onUpdateSettings({ stickyBgColor: sc.hex })}
                              aria-label={sc.name}
                              aria-pressed={selected}
                              className={`inline-flex h-6 w-6 items-center justify-center rounded-md border ${
                                selected ? 'ring-2 ring-blue-600 border-blue-400' : 'border-black/15'
                              }`}
                              style={{ backgroundColor: sc.hex }}
                            />
                          );
                        })}
                      </div>
                    )}

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateSettings({ textSize: Math.max(11, settings.textSize - 2) })
                        }
                        aria-label="Decrease text size"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-neutral-200 text-neutral-700 hover:bg-neutral-50"
                      >
                        <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <span className="min-w-[32px] text-center font-mono text-xs text-neutral-700 tabular-nums">
                        {settings.textSize}pt
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateSettings({ textSize: Math.min(36, settings.textSize + 2) })
                        }
                        aria-label="Increase text size"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-neutral-200 text-neutral-700 hover:bg-neutral-50"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Contextual Options: Study Tape */}
            {settings.tool === 'tape' && (
              <div className="flex items-center gap-1.5 shrink-0">
                <div className="flex items-center gap-1" role="group" aria-label="Tape colors">
                  {TAPE_COLORS.map((c) => {
                    const selected = settings.tapeColor.toLowerCase() === c.hex.toLowerCase();
                    return (
                      <button
                        key={c.hex}
                        type="button"
                        onClick={() => onUpdateSettings({ tapeColor: c.hex })}
                        aria-label={c.name}
                        aria-pressed={selected}
                        className={`inline-flex h-7 w-7 items-center justify-center rounded-full transition-transform ${
                          selected ? 'ring-2 ring-blue-600 ring-offset-1 scale-105' : 'hover:scale-105'
                        }`}
                      >
                        <span
                          className="h-4.5 w-4.5 rounded-full border border-black/15"
                          style={{ backgroundColor: c.hex }}
                        />
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center gap-0.5 rounded-md bg-neutral-100 p-0.5">
                  {TAPE_HEIGHT_PRESETS.map((h, i) => {
                    const active = settings.tapeThickness === h;
                    const lbl = i === 0 ? 'S' : i === 1 ? 'M' : 'L';
                    return (
                      <button
                        key={h}
                        type="button"
                        onClick={() => onUpdateSettings({ tapeThickness: h })}
                        aria-label={`Tape thickness ${lbl}`}
                        aria-pressed={active}
                        className={`h-7 w-7 rounded text-xs font-medium transition-colors ${
                          active ? 'bg-white text-neutral-950 shadow-xs' : 'text-neutral-600'
                        }`}
                      >
                        {lbl}
                      </button>
                    );
                  })}
                </div>
                {tapeTotal > 0 && (
                  <button
                    type="button"
                    onClick={() => onToggleAllTapes(!allTapesRevealed)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-neutral-200 bg-white px-2 text-xs font-medium text-neutral-700 hover:bg-neutral-50 whitespace-nowrap"
                  >
                    {allTapesRevealed ? (
                      <>
                        <EyeOff className="h-3.5 w-3.5" />
                        <span>Hide ({tapeTotal})</span>
                      </>
                    ) : (
                      <>
                        <Eye className="h-3.5 w-3.5" />
                        <span>Reveal ({tapeTotal})</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            )}

            {/* Contextual Options: Elements */}
            {settings.tool === 'element' && (
              <div className="flex items-center gap-1.5 shrink-0">
                <div className="flex items-center gap-0.5" role="group" aria-label="Element color">
                  {PEN_COLORS.slice(0, 5).map((c) => {
                    const selected = settings.penColor.toLowerCase() === c.hex.toLowerCase();
                    return (
                      <button
                        key={c.hex}
                        type="button"
                        onClick={() => onUpdateSettings({ penColor: c.hex })}
                        aria-label={c.name}
                        aria-pressed={selected}
                        className={`inline-flex h-6 w-6 items-center justify-center rounded-full transition-transform ${
                          selected ? 'ring-2 ring-blue-600 ring-offset-1 scale-105' : 'hover:scale-105'
                        }`}
                      >
                        <span
                          className="h-4 w-4 rounded-full border border-black/15"
                          style={{ backgroundColor: c.hex }}
                        />
                      </button>
                    );
                  })}
                </div>
                <div
                  className="flex items-center gap-0.5 rounded-md bg-neutral-100 p-0.5"
                  role="group"
                  aria-label="Study stamps and diagrams"
                >
                  {ELEMENT_ITEMS.map((item) => {
                    const active = settings.elementKind === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-testid={`element-pick-${item.id}`}
                        onClick={() => onUpdateSettings({ elementKind: item.id })}
                        aria-label={item.label}
                        aria-pressed={active}
                        title={`${item.label} — tap page to stamp`}
                        className={`h-7 rounded px-2 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-white text-blue-700 shadow-xs'
                            : 'text-neutral-700 hover:text-neutral-950'
                        }`}
                      >
                        {item.badge}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  data-testid="insert-image-btn"
                  onClick={onInsertImageClick}
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition-colors whitespace-nowrap shrink-0"
                >
                  <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Photo</span>
                </button>
              </div>
            )}

            {/* Contextual Options: Eraser */}
            {settings.tool === 'eraser' && (
              <div className="flex items-center gap-1.5 shrink-0">
                <div
                  className="flex items-center gap-0.5 rounded-md bg-neutral-100 p-0.5"
                  role="group"
                  aria-label="Eraser mode"
                >
                  <button
                    type="button"
                    data-testid="eraser-mode-stroke"
                    onClick={() => onUpdateSettings({ eraserMode: 'stroke' })}
                    aria-pressed={settings.eraserMode === 'stroke'}
                    className={`h-7 rounded px-2 text-[11px] font-medium transition-colors whitespace-nowrap ${
                      settings.eraserMode === 'stroke'
                        ? 'bg-white text-neutral-950 shadow-xs'
                        : 'text-neutral-600'
                    }`}
                  >
                    Stroke
                  </button>
                  <button
                    type="button"
                    data-testid="eraser-mode-precision"
                    onClick={() => onUpdateSettings({ eraserMode: 'precision' })}
                    aria-pressed={settings.eraserMode === 'precision'}
                    title="Precision Eraser splits strokes cleanly where touched"
                    className={`h-7 rounded px-2 text-[11px] font-medium transition-colors whitespace-nowrap ${
                      settings.eraserMode === 'precision'
                        ? 'bg-white text-blue-700 shadow-xs'
                        : 'text-neutral-600'
                    }`}
                  >
                    Precision
                  </button>
                </div>

                <div
                  className="flex items-center gap-0.5 rounded-md bg-neutral-100 p-0.5"
                  role="group"
                  aria-label="Eraser size"
                >
                  {ERASER_SIZE_PRESETS.map((preset) => {
                    const active = settings.eraserRadius === preset.radius;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => onUpdateSettings({ eraserRadius: preset.radius })}
                        aria-label={`Eraser size ${preset.label}`}
                        aria-pressed={active}
                        className={`h-7 w-7 rounded text-xs font-medium transition-colors ${
                          active ? 'bg-white text-neutral-950 shadow-xs' : 'text-neutral-600'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({ eraserHighlighterOnly: !settings.eraserHighlighterOnly })
                  }
                  aria-pressed={settings.eraserHighlighterOnly}
                  className={`inline-flex h-8 items-center gap-1 rounded-md border px-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    settings.eraserHighlighterOnly
                      ? 'border-blue-200 bg-blue-50 text-blue-700'
                      : 'border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50'
                  }`}
                >
                  <Highlighter className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Highlighter only</span>
                </button>

                <button
                  type="button"
                  data-testid="eraser-autodeselect-btn"
                  onClick={() =>
                    onUpdateSettings({ eraserAutoDeselect: !settings.eraserAutoDeselect })
                  }
                  aria-pressed={settings.eraserAutoDeselect}
                  title="Automatically return to your previous drawing tool after lifting eraser"
                  className={`inline-flex h-8 items-center gap-1 rounded-md border px-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    settings.eraserAutoDeselect
                      ? 'border-blue-200 bg-blue-50 text-blue-700'
                      : 'border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50'
                  }`}
                >
                  <span>Auto-deselect</span>
                </button>
              </div>
            )}

            {settings.tool === 'lasso' && (
              <span className="text-xs text-neutral-500 whitespace-nowrap">
                Circle strokes to move, scale, recolor, duplicate, or delete
              </span>
            )}

            {settings.tool === 'pan' && (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={onFitWidth}
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-neutral-200 px-2 text-xs text-neutral-700 hover:bg-neutral-50"
                >
                  <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Fit</span>
                </button>
                <button
                  type="button"
                  onClick={onRotatePage}
                  aria-label="Rotate page 90 degrees"
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-neutral-200 px-2 text-xs text-neutral-700 hover:bg-neutral-50 whitespace-nowrap"
                >
                  <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Rotate 90°</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Right Side of Header 2: Former Middle-Header Utilities Cleanly Adjusted Here */}
        {!readOnly && (
          <div className="flex items-center gap-0.5 border-l border-neutral-200 pl-2 shrink-0">
            <button
              type="button"
              onClick={onToggleSearch}
              aria-label="Search PDF text"
              aria-pressed={searchOpen}
              title="Search PDF (Ctrl+F)"
              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors shrink-0 ${
                searchOpen
                  ? 'bg-blue-50 text-blue-700'
                  : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950'
              }`}
            >
              <Search className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={onToggleZoomWindow}
              aria-label="Toggle zoom writing window"
              aria-pressed={zoomWindowOpen}
              title="Zoom Writing Box"
              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors shrink-0 ${
                zoomWindowOpen
                  ? 'bg-blue-50 text-blue-700'
                  : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950'
              }`}
            >
              <ScanSearch className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              data-testid="toggle-ruler-btn"
              onClick={onToggleRuler}
              aria-label="Toggle drafting ruler"
              aria-pressed={rulerVisible}
              title="Interactive Drafting Ruler"
              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors shrink-0 ${
                rulerVisible
                  ? 'bg-blue-50 text-blue-700'
                  : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950'
              }`}
            >
              <Ruler className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              data-testid="toggle-theme-btn"
              onClick={cycleTheme}
              aria-label={`Paper theme: ${settings.pageTheme}. Click to switch`}
              title={`Paper theme: ${settings.pageTheme} (Light / Sepia / Night)`}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors shrink-0 ${
                settings.pageTheme === 'sepia'
                  ? 'bg-amber-100/90 text-amber-900'
                  : settings.pageTheme === 'dark'
                    ? 'bg-slate-800 text-amber-200'
                    : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950'
              }`}
            >
              {settings.pageTheme === 'light' && <Sun className="h-4 w-4" aria-hidden="true" />}
              {settings.pageTheme === 'sepia' && <BookOpen className="h-4 w-4" aria-hidden="true" />}
              {settings.pageTheme === 'dark' && <Moon className="h-4 w-4" aria-hidden="true" />}
            </button>

            <button
              type="button"
              data-testid="toggle-readonly-btn"
              onClick={onToggleReadOnly}
              aria-label="Enter read-only reading mode"
              aria-pressed={readOnly}
              title="Read-Only Reading Mode"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950 transition-colors shrink-0"
            >
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            <StudyTimerPopover />

            <div className="hidden items-center gap-0.5 xl:flex">
              <div className="mx-0.5 h-4 w-px bg-neutral-200" aria-hidden="true" />
              <button
                type="button"
                onClick={onZoomOut}
                aria-label="Zoom out"
                className="inline-flex h-8 w-7 items-center justify-center rounded-lg text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950 transition-colors"
              >
                <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={onFitWidth}
                aria-label="Fit page width"
                title="Reset zoom to fit width"
                className="inline-flex h-8 min-w-[42px] items-center justify-center rounded-lg px-1 font-mono text-[11px] font-medium text-neutral-700 hover:bg-neutral-100 tabular-nums transition-colors"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={onZoomIn}
                aria-label="Zoom in"
                className="inline-flex h-8 w-7 items-center justify-center rounded-lg text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950 transition-colors"
              >
                <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <button
              type="button"
              onClick={onToggleBookmark}
              aria-label={isBookmarked ? 'Remove page bookmark' : 'Bookmark current page'}
              aria-pressed={isBookmarked}
              title={isBookmarked ? 'Bookmarked' : 'Bookmark page'}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors shrink-0 ${
                isBookmarked
                  ? 'bg-blue-50 text-blue-600'
                  : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950'
              }`}
            >
              <Bookmark
                className="h-4 w-4"
                fill={isBookmarked ? 'currentColor' : 'none'}
                aria-hidden="true"
              />
            </button>

            <button
              type="button"
              onClick={onExportPng}
              aria-label="Export page as PNG"
              title="Save current page as PNG"
              className="hidden lg:inline-flex h-8 w-8 items-center justify-center rounded-lg text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950 transition-colors shrink-0"
            >
              <ImageDown className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={onClearPage}
              disabled={!hasAnnotations}
              aria-label="Clear page annotations"
              title="Clear page annotations"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-neutral-500 hover:bg-red-50 hover:text-red-600 disabled:opacity-35 transition-colors shrink-0"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </header>
  );
});
