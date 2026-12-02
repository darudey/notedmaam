import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Hourglass,
  X,
} from 'lucide-react';
import {
  AnnotationController,
  type LassoSelectionState,
} from '../pad/annotationController';
import { drawElementVector } from '../pad/canvasRenderer';
import {
  advanceZoomWindowRect,
  clampPageRect,
} from '../pad/geometry';
import {
  COVER_PALETTE,
  emptyTrashInLibrary,
  loadLibraryState,
  moveItemToTrashInLibrary,
  restoreItemFromTrashInLibrary,
  saveLibraryState,
  toggleFavoriteInLibrary,
  type LibraryItem,
  type LibraryState,
} from '../pad/library';
import { PageAnnotationStore } from '../pad/pageHistory';
import { mergeRemoteCatalogIntoLibrary } from '../cloud/syncCore';
import { cloudSyncManager, type CloudFileSummary } from '../cloud/syncManager';
import { useCloudSync } from '../cloud/useCloudSync';
import { getLocalMeta, putLocalMeta } from '../storage/localDb';
import {
  buildDocumentStorageKey,
  loadNotebookFromStorage,
  type PersistedNotebookPayload,
} from '../pad/persistence';
import {
  loadUserPreferences,
  saveUserPreferences,
  type UserPreferences,
} from '../pad/preferences';
import type { TimerPenStatusSnapshot } from '../pad/timerPen';
import {
  GOODNOTES_PAGE_GAP_PX,
  computeAnchoredScroll,
  computeVerticalPageStackLayout,
  computeVerticalStackAnchoredScroll,
  createEdgeWheelTurnState,
  easeOutCubic,
  evaluateEdgeWheelTurn,
  findDominantVisiblePageId,
  isDiscreteWheelEvent,
  shouldTriggerEdgePageTurn,
  stepEasedScroll,
  stepMomentumVelocity,
  type EdgeWheelTurnState,
  type VerticalStackLayoutResult,
} from '../pad/viewportPhysics';
import {
  DEFAULT_RULER_STATE,
  DEFAULT_TOOL_SETTINGS,
  type DocumentPage,
  type DocumentTabSummary,
  type ElementAnnotation,
  type ElementKind,
  type PadMetrics,
  type PadStatus,
  type PageRect,
  type PaperTemplate,
  type RulerState,
  type TextAnnotation,
  type ToolSettings,
  type ToolType,
} from '../pad/types';
import {
  loadPdfFromBytes,
  renderPdfThumbnailDataUrl,
  searchPdfText,
  type LoadedPdfDocument,
  type PdfSearchMatch,
} from '../pdf/pdfEngine';
import { ContinuousPageTile } from './ContinuousPageTile';
import { ElementOverlayLayer } from './ElementOverlayLayer';
import { GoodNotesToolbar } from './GoodNotesToolbar';
import { PageSidebar } from './PageSidebar';
import { TextOverlayLayer } from './TextOverlayLayer';

// Lazy-loaded on-demand views, modals, and overlays (zero initial JS cost!)
const GoodNotesHome = lazy(() =>
  import('./GoodNotesHome').then((m) => ({ default: m.GoodNotesHome }))
);
const QuickHomePopup = lazy(() =>
  import('./QuickHomePopup').then((m) => ({ default: m.QuickHomePopup }))
);
const SettingsModal = lazy(() =>
  import('./SettingsModal').then((m) => ({ default: m.SettingsModal }))
);
const ZoomWindowPanel = lazy(() =>
  import('./ZoomWindowPanel').then((m) => ({ default: m.ZoomWindowPanel }))
);
const RulerOverlay = lazy(() =>
  import('./RulerOverlay').then((m) => ({ default: m.RulerOverlay }))
);
const PdfSearchBar = lazy(() =>
  import('./PdfSearchBar').then((m) => ({ default: m.PdfSearchBar }))
);
const LassoActionBar = lazy(() =>
  import('./LassoActionBar').then((m) => ({ default: m.LassoActionBar }))
);
const DiagnosticsStrip = lazy(() =>
  import('./DiagnosticsStrip').then((m) => ({ default: m.DiagnosticsStrip }))
);
const CloudStorageModal = lazy(() =>
  import('./CloudStorageModal').then((m) => ({ default: m.CloudStorageModal }))
);

const LAST_OPEN_DOC_META_KEY = 'last_open_doc_v1';

const MIN_ZOOM = 0.55;
const MAX_ZOOM = 3.0;

interface DocumentTab {
  id: string;
  name: string;
  kind: 'pdf' | 'notebook';
  storageKey: string;
  pages: DocumentPage[];
  activePageId: string;
  thumbnails: Record<string, string>;
  loadedPdf: LoadedPdfDocument | null;
  store: PageAnnotationStore;
  zoom: number;
}

function getDefaultElementSize(kind: Exclude<ElementKind, 'image'>): { width: number; height: number } {
  switch (kind) {
    case 'diagram-axes':
      return { width: 170, height: 170 };
    case 'diagram-triangle':
      return { width: 150, height: 120 };
    case 'diagram-numberline':
      return { width: 220, height: 58 };
    default:
      return { width: 54, height: 54 };
  }
}

export function GoodNotesWorkspace() {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const pageStackRef = useRef<HTMLDivElement | null>(null);
  const pageSheetRef = useRef<HTMLDivElement | null>(null);
  const pdfCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pdfCanvasMapRef = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const inkCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const importTargetRef = useRef<'replace' | 'new-tab'>('replace');

  const fallbackStoreRef = useRef<PageAnnotationStore | null>(null);
  if (!fallbackStoreRef.current) {
    fallbackStoreRef.current = new PageAnnotationStore();
  }
  const controllerRef = useRef<AnnotationController | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const lastDrawingToolRef = useRef<ToolType>('pen');

  // Smooth Zoom & Scroll Physics refs (zero React re-renders during active pinch/wheel/inertia!)
  const pinchSessionRef = useRef<{
    active: boolean;
    baseZoom: number;
    originX: number;
    originY: number;
    lastScale: number;
    lastPanX: number;
    lastPanY: number;
  }>({
    active: false,
    baseZoom: 1,
    originX: 0,
    originY: 0,
    lastScale: 1,
    lastPanX: 0,
    lastPanY: 0,
  });
  const wheelZoomTimerRef = useRef<number | null>(null);
  const lastWheelZoomEndMsRef = useRef<number>(0);
  const edgeWheelStateRef = useRef<EdgeWheelTurnState>(createEdgeWheelTurnState());
  const pendingScrollAnchorRef = useRef<{ scrollLeft: number; scrollTop: number } | null>(null);
  const pendingPageScrollRef = useRef<'top' | 'bottom' | null>(null);
  const pendingScrollToPageIdRef = useRef<{ pageId: string; instant: boolean } | null>(null);
  const momentumRafRef = useRef<number | null>(null);
  const momentumVelRef = useRef<{ vx: number; vy: number; lastTs: number }>({
    vx: 0,
    vy: 0,
    lastTs: 0,
  });
  const wheelEaseRafRef = useRef<number | null>(null);
  const wheelTargetRef = useRef<{ left: number; top: number; lastTs: number }>({
    left: 0,
    top: 0,
    lastTs: 0,
  });
  const jumpScrollRafRef = useRef<number | null>(null);
  const programmaticScrollTargetPageRef = useRef<string | null>(null);
  const programmaticScrollLockUntilMsRef = useRef<number>(0);
  const scrollRectRafRef = useRef<number | null>(null);
  const dirtyPagesRef = useRef<Set<string>>(new Set());
  const prevActivePageIdRef = useRef<string>('');
  const [pageInkVersions, setPageInkVersions] = useState<Record<string, number>>({});

  // Direct DOM refs for zero-React-render status, Timer Pen countdown & diagnostics during writing
  const headerStatusRef = useRef<HTMLSpanElement | null>(null);
  const timerCountdownRef = useRef<HTMLSpanElement | null>(null);
  const timerCountdownTextRef = useRef<string>('');
  const diagStrokesRef = useRef<HTMLSpanElement | null>(null);
  const diagPointsRef = useRef<HTMLSpanElement | null>(null);
  const diagStatusRef = useRef<HTMLSpanElement | null>(null);
  const diagInputRef = useRef<HTMLSpanElement | null>(null);
  const diagResolutionRef = useRef<HTMLSpanElement | null>(null);

  // Multi-Document Tabs (single source of truth for pages, thumbnails, zoom, store, & loaded PDF)
  const [tabs, setTabs] = useState<DocumentTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string>('');
  const tabsRef = useRef<DocumentTab[]>(tabs);
  tabsRef.current = tabs;
  const closedTabIdsRef = useRef<Set<string>>(new Set());

  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1100 : false
  );
  const [isLoadingPdf, setIsLoadingPdf] = useState(true);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  // GoodNotes View Mode (Editor vs Home Library) + Profile/Settings + Cloud Storage Modal
  const [viewMode, setViewMode] = useState<'editor' | 'home'>('editor');
  const [quickHomeOpen, setQuickHomeOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [cloudModalOpen, setCloudModalOpen] = useState(false);
  const cloud = useCloudSync();
  const [prefs, setPrefs] = useState<UserPreferences>(() => loadUserPreferences());
  const [library, setLibrary] = useState<LibraryState>(() => loadLibraryState());
  const libraryRef = useRef<LibraryState>(library);
  libraryRef.current = library;
  const [gestureToast, setGestureToast] = useState<string | null>(null);
  const gestureToastTimerRef = useRef<number | null>(null);
  const [timerChipVisible, setTimerChipVisible] = useState(false);

  // Tool, ruler, reading mode & history state
  const [settings, setSettings] = useState<ToolSettings>(() => {
    const initialPrefs = loadUserPreferences();
    return {
      ...DEFAULT_TOOL_SETTINGS,
      timerPenDurationSec: initialPrefs.defaultTimerPenSec,
      timerPenMode: initialPrefs.defaultTimerPenMode,
    };
  });
  const [ruler, setRuler] = useState<RulerState>(DEFAULT_RULER_STATE);
  const [readOnly, setReadOnly] = useState(false);
  const [viewportWidth, setViewportWidth] = useState(900);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [hasAnnotations, setHasAnnotations] = useState(false);
  const [tapeTotal, setTapeTotal] = useState(0);
  const [tapeRevealed, setTapeRevealed] = useState(0);
  const [lassoSelection, setLassoSelection] = useState<LassoSelectionState | null>(null);
  const [texts, setTexts] = useState<TextAnnotation[]>([]);
  const [elements, setElements] = useState<ElementAnnotation[]>([]);
  const [editingTextId, setEditingTextId] = useState<number | null>(null);
  const showDiagnostics = prefs.showDiagnostics;

  // GoodNotes Zoom Window state
  const [zoomWindowOpen, setZoomWindowOpen] = useState(false);
  const zoomWindowOpenRef = useRef(zoomWindowOpen);
  zoomWindowOpenRef.current = zoomWindowOpen;
  const [zoomWindowMag, setZoomWindowMag] = useState(2.4);
  const [zoomTargetRect, setZoomTargetRect] = useState<PageRect>({
    x: 42,
    y: 260,
    width: 255,
    height: 92,
  });
  const [zoomRenderVersion, setZoomRenderVersion] = useState(0);
  const [zoomCommitSeq, setZoomCommitSeq] = useState(0);
  const scrollSettleTimerRef = useRef<number | null>(null);
  const viewportPadTopRef = useRef<number>(12);
  const openPdfReqIdRef = useRef<number>(0);
  const annotatedPageIdsRef = useRef<Set<string>>(new Set());

  // PDF Search state
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMatches, setSearchMatches] = useState<PdfSearchMatch[]>([]);
  const [searchCursor, setSearchCursor] = useState(0);
  const [isSearching, setIsSearching] = useState(false);

  const showToast = useCallback((msg: string) => {
    setGestureToast(msg);
    if (gestureToastTimerRef.current !== null) {
      window.clearTimeout(gestureToastTimerRef.current);
    }
    gestureToastTimerRef.current = window.setTimeout(() => {
      gestureToastTimerRef.current = null;
      setGestureToast(null);
    }, 1700);
  }, []);

  const handleUpdatePrefs = useCallback((patch: Partial<UserPreferences>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveUserPreferences(next);
      return next;
    });
    if (patch.defaultTimerPenSec !== undefined || patch.defaultTimerPenMode !== undefined) {
      setSettings((cur) => ({
        ...cur,
        ...(patch.defaultTimerPenSec !== undefined
          ? { timerPenDurationSec: patch.defaultTimerPenSec }
          : {}),
        ...(patch.defaultTimerPenMode !== undefined
          ? { timerPenMode: patch.defaultTimerPenMode }
          : {}),
      }));
    }
  }, []);

  const updateLibrary = useCallback((updater: (prev: LibraryState) => LibraryState) => {
    setLibrary((prev) => {
      const next = updater(prev);
      saveLibraryState(next);
      return next;
    });
  }, []);

  // Derived active tab data
  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0] ?? null,
    [activeTabId, tabs]
  );
  const documentName = activeTab?.name ?? 'Physics_Calculus_Practice.pdf';
  const pages = activeTab?.pages ?? [];
  const activePageId = activeTab?.activePageId ?? '';
  const thumbnails = activeTab?.thumbnails ?? {};
  const zoom = activeTab?.zoom ?? 1;
  const activeStore = activeTab?.store ?? fallbackStoreRef.current!;
  const activeLoadedPdf = activeTab?.loadedPdf ?? null;

  const activeTabRef = useRef<DocumentTab | null>(activeTab);
  activeTabRef.current = activeTab;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  const activePage = pages.find((p) => p.id === activePageId) ?? pages[0] ?? null;
  const activePageIndex = activePage ? pages.findIndex((p) => p.id === activePage.id) : 0;

  const isVerticalContinuous = prefs.scrollDirection === 'vertical';
  const baseFitWidth = Math.max(260, Math.min(820, viewportWidth - (viewportWidth < 640 ? 20 : 56)));
  const baseFitWidthRef = useRef(baseFitWidth);
  baseFitWidthRef.current = baseFitWidth;

  const stackLayout: VerticalStackLayoutResult = useMemo(
    () => computeVerticalPageStackLayout(pages, baseFitWidth, zoom, GOODNOTES_PAGE_GAP_PX),
    [baseFitWidth, pages, zoom]
  );
  const stackLayoutRef = useRef<VerticalStackLayoutResult>(stackLayout);
  stackLayoutRef.current = stackLayout;

  const activePageLayout = stackLayout.items[activePageIndex] ?? stackLayout.items[0] ?? null;
  const effectivePageWidth = activePageLayout?.effectiveWidth ?? 612;
  const effectivePageHeight = activePageLayout?.effectiveHeight ?? 792;
  const displayWidth = activePageLayout?.displayWidth ?? Math.round(baseFitWidth * zoom);
  const displayHeight =
    activePageLayout?.displayHeight ?? Math.round(displayWidth * (792 / 612));
  const activeStageTop = isVerticalContinuous ? (activePageLayout?.top ?? 0) : 0;
  const activeStageLeft = isVerticalContinuous
    ? Math.round((Math.max(displayWidth, stackLayout.maxWidth) - displayWidth) * 0.5)
    : 0;

  const tabSummaries: DocumentTabSummary[] = useMemo(
    () =>
      tabs.map((t) => ({
        id: t.id,
        name: t.name,
        kind: t.kind,
        pageCount: t.pages.length,
      })),
    [tabs]
  );

  // Compute set of annotated pages in active tab for the sidebar "Notes" filter
  const annotatedPageIds = useMemo(() => {
    void zoomRenderVersion;
    const ids = new Set<string>();
    if (!activeTab) {
      annotatedPageIdsRef.current = ids;
      return ids;
    }
    for (const p of activeTab.pages) {
      if (activeTab.store.hasAnnotations(p.id)) {
        ids.add(p.id);
      }
    }
    annotatedPageIdsRef.current = ids;
    return ids;
  }, [activeTab, zoomRenderVersion]);

  const mutateActiveTab = useCallback(
    (updater: (tab: DocumentTab) => DocumentTab) => {
      const targetId = activeTabRef.current?.id;
      if (!targetId) return;
      setTabs((prev) => prev.map((t) => (t.id === targetId ? updater(t) : t)));
    },
    []
  );

  // Stop any active inertial glide, eased wheel glide, or programmatic jump immediately
  const stopMomentum = useCallback(() => {
    if (momentumRafRef.current !== null) {
      cancelAnimationFrame(momentumRafRef.current);
      momentumRafRef.current = null;
    }
    if (wheelEaseRafRef.current !== null) {
      cancelAnimationFrame(wheelEaseRafRef.current);
      wheelEaseRafRef.current = null;
    }
    if (jumpScrollRafRef.current !== null) {
      cancelAnimationFrame(jumpScrollRafRef.current);
      jumpScrollRafRef.current = null;
    }
    if (scrollSettleTimerRef.current !== null) {
      window.clearTimeout(scrollSettleTimerRef.current);
      scrollSettleTimerRef.current = null;
    }
    programmaticScrollTargetPageRef.current = null;
    programmaticScrollLockUntilMsRef.current = 0;
    momentumVelRef.current.vx = 0;
    momentumVelRef.current.vy = 0;
  }, []);

  // Clear live GPU zoom preview transform cleanly
  const clearPinchTransform = useCallback(() => {
    const stack = pageStackRef.current;
    if (stack) {
      stack.style.transform = '';
      stack.style.transformOrigin = '';
      stack.style.willChange = '';
    }
    pinchSessionRef.current.active = false;
    pinchSessionRef.current.lastScale = 1;
    pinchSessionRef.current.lastPanX = 0;
    pinchSessionRef.current.lastPanY = 0;
  }, []);

  // Smooth cubic ease-out jump to a target page inside the continuous vertical stack
  const scrollToPageEased = useCallback(
    (pageId: string, instant = false) => {
      const vp = viewportRef.current;
      if (!vp) return;
      const item = stackLayoutRef.current.items.find((it) => it.pageId === pageId);
      if (!item) return;

      stopMomentum();
      const maxScrollTop = Math.max(0, vp.scrollHeight - vp.clientHeight);
      const targetTop = Math.max(0, Math.min(maxScrollTop, item.top));

      if (instant || Math.abs(targetTop - vp.scrollTop) < 1.5) {
        programmaticScrollLockUntilMsRef.current = performance.now() + 350;
        vp.scrollTop = targetTop;
        controllerRef.current?.refreshRect();
        return;
      }

      const startTop = vp.scrollTop;
      const delta = targetTop - startTop;
      const durationMs = Math.max(240, Math.min(480, 210 + Math.abs(delta) * 0.2));
      const startTime = performance.now();
      programmaticScrollTargetPageRef.current = pageId;
      programmaticScrollLockUntilMsRef.current = startTime + durationMs + 350;

      const animate = (now: number) => {
        const curVp = viewportRef.current;
        if (!curVp) {
          jumpScrollRafRef.current = null;
          programmaticScrollTargetPageRef.current = null;
          return;
        }
        const t = Math.min(1, (now - startTime) / durationMs);
        const eased = easeOutCubic(t);
        curVp.scrollTop = startTop + delta * eased;

        if (t >= 1) {
          jumpScrollRafRef.current = null;
          programmaticScrollTargetPageRef.current = null;
          programmaticScrollLockUntilMsRef.current = performance.now() + 350;
          controllerRef.current?.refreshRect();
          return;
        }
        jumpScrollRafRef.current = requestAnimationFrame(animate);
      };

      jumpScrollRafRef.current = requestAnimationFrame(animate);
    },
    [stopMomentum]
  );

  // Frame-rate-independent eased smooth wheel scrolling for discrete mouse wheels
  const queueEasedWheelDelta = useCallback((dx: number, dy: number) => {
    const vp = viewportRef.current;
    if (!vp) return;

    if (momentumRafRef.current !== null) {
      cancelAnimationFrame(momentumRafRef.current);
      momentumRafRef.current = null;
    }
    if (jumpScrollRafRef.current !== null) {
      cancelAnimationFrame(jumpScrollRafRef.current);
      jumpScrollRafRef.current = null;
      programmaticScrollTargetPageRef.current = null;
    }
    programmaticScrollLockUntilMsRef.current = 0;

    const maxLeft = Math.max(0, vp.scrollWidth - vp.clientWidth);
    const maxTop = Math.max(0, vp.scrollHeight - vp.clientHeight);

    if (wheelEaseRafRef.current === null) {
      wheelTargetRef.current = {
        left: vp.scrollLeft,
        top: vp.scrollTop,
        lastTs: performance.now(),
      };
    }

    wheelTargetRef.current.left = Math.max(
      0,
      Math.min(maxLeft, wheelTargetRef.current.left + dx)
    );
    wheelTargetRef.current.top = Math.max(
      0,
      Math.min(maxTop, wheelTargetRef.current.top + dy)
    );

    if (wheelEaseRafRef.current !== null) return;

    const tick = (now: number) => {
      const curVp = viewportRef.current;
      if (!curVp) {
        wheelEaseRafRef.current = null;
        return;
      }
      const dt = Math.max(1, now - wheelTargetRef.current.lastTs);
      wheelTargetRef.current.lastTs = now;

      const stepX = stepEasedScroll(curVp.scrollLeft, wheelTargetRef.current.left, dt, 13.5, 0.35);
      const stepY = stepEasedScroll(curVp.scrollTop, wheelTargetRef.current.top, dt, 13.5, 0.35);
      curVp.scrollLeft = stepX.value;
      curVp.scrollTop = stepY.value;

      if (stepX.settled && stepY.settled) {
        wheelEaseRafRef.current = null;
        controllerRef.current?.refreshRect();
        return;
      }
      wheelEaseRafRef.current = requestAnimationFrame(tick);
    };

    wheelEaseRafRef.current = requestAnimationFrame(tick);
  }, []);

  // Apply a crisp zoom level while anchoring the focal viewport point in place (zero top-left jump!)
  const applyAnchoredZoom = useCallback(
    (targetZoom: number, focalClientX?: number, focalClientY?: number, panDx = 0, panDy = 0) => {
      const curTab = activeTabRef.current;
      const vp = viewportRef.current;
      if (!curTab) {
        clearPinchTransform();
        return;
      }

      const prevZoom = curTab.zoom;
      const clampedZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(targetZoom.toFixed(3))));
      if (Math.abs(clampedZoom - prevZoom) < 0.004) {
        clearPinchTransform();
        if (vp && (Math.abs(panDx) > 0.5 || Math.abs(panDy) > 0.5)) {
          vp.scrollLeft = Math.max(0, vp.scrollLeft - panDx);
          vp.scrollTop = Math.max(0, vp.scrollTop - panDy);
          controllerRef.current?.refreshRect();
        }
        return;
      }

      if (vp) {
        const vpRect = vp.getBoundingClientRect();
        const fx = focalClientX ?? vpRect.left + vpRect.width * 0.5;
        const fy = focalClientY ?? vpRect.top + vpRect.height * 0.5;
        const vpStyle = window.getComputedStyle(vp);
        const padLeft = parseFloat(vpStyle.paddingLeft) || 0;
        const padTop = parseFloat(vpStyle.paddingTop) || 0;

        if (prefsRef.current.scrollDirection === 'vertical' && curTab.pages.length > 0) {
          const prevItems = stackLayoutRef.current.items;
          const nextStack = computeVerticalPageStackLayout(
            curTab.pages,
            baseFitWidthRef.current,
            clampedZoom,
            GOODNOTES_PAGE_GAP_PX
          );
          pendingScrollAnchorRef.current = computeVerticalStackAnchoredScroll({
            prevItems,
            nextItems: nextStack.items,
            scrollLeft: vp.scrollLeft,
            scrollTop: vp.scrollTop,
            focalClientX: fx,
            focalClientY: fy,
            viewportLeft: vpRect.left,
            viewportTop: vpRect.top,
            viewportClientWidth: vp.clientWidth,
            padLeft,
            padTop,
            panDx,
            panDy,
          });
        } else {
          const sheet = pageSheetRef.current;
          if (sheet && sheet.offsetWidth > 0 && sheet.offsetHeight > 0) {
            const sheetRect = sheet.getBoundingClientRect();
            const scaleRatio = clampedZoom / Math.max(0.01, prevZoom);
            const previewScale = pinchSessionRef.current.active
              ? Math.max(0.1, pinchSessionRef.current.lastScale)
              : 1;
            const baseSheetW = sheetRect.width / previewScale;
            const baseSheetH = sheetRect.height / previewScale;
            const u = (fx - sheetRect.left) / Math.max(1, sheetRect.width);
            const v = (fy - sheetRect.top) / Math.max(1, sheetRect.height);

            const nextW = baseSheetW * scaleRatio;
            const nextH = baseSheetH * scaleRatio;
            const nextOffsetLeft = Math.max(padLeft, (vp.clientWidth - nextW) * 0.5);
            const relX = fx - vpRect.left;
            const relY = fy - vpRect.top;

            pendingScrollAnchorRef.current = {
              scrollLeft: Math.max(0, Math.round(nextOffsetLeft + u * nextW - relX - panDx)),
              scrollTop: Math.max(0, Math.round(padTop + v * nextH - relY - panDy)),
            };
          } else {
            const anchored = computeAnchoredScroll({
              scrollLeft: vp.scrollLeft,
              scrollTop: vp.scrollTop,
              focalClientX: fx,
              focalClientY: fy,
              viewportLeft: vpRect.left,
              viewportTop: vpRect.top,
              prevZoom,
              nextZoom: clampedZoom,
            });
            pendingScrollAnchorRef.current = {
              scrollLeft: Math.max(0, Math.round(anchored.scrollLeft - panDx)),
              scrollTop: Math.max(0, Math.round(anchored.scrollTop - panDy)),
            };
          }
        }
      }

      mutateActiveTab((t) => ({ ...t, zoom: clampedZoom }));
      // Always advance commit seq so useLayoutEffect guarantees clearPinchTransform even if pixel dimensions round equally!
      setZoomCommitSeq((s) => s + 1);
    },
    [clearPinchTransform, mutateActiveTab]
  );

  // Launch smooth frame-rate-independent inertial scroll glide after lifting finger/hand
  const startMomentum = useCallback(
    (vx: number, vy: number) => {
      stopMomentum();
      const speed = Math.hypot(vx, vy);
      if (speed < 0.08) return;

      // Clamp initial velocity to natural GoodNotes iPad touch feel (max 3.4 px/ms)
      const cap = 3.4;
      const scale = speed > cap ? cap / speed : 1;
      momentumVelRef.current = {
        vx: vx * scale,
        vy: vy * scale,
        lastTs: performance.now(),
      };

      const step = (ts: number) => {
        const vp = viewportRef.current;
        if (!vp) {
          momentumRafRef.current = null;
          return;
        }
        const dt = Math.max(1, ts - momentumVelRef.current.lastTs);
        momentumVelRef.current.lastTs = ts;

        const next = stepMomentumVelocity(
          momentumVelRef.current.vx,
          momentumVelRef.current.vy,
          dt,
          0.938,
          0.03
        );
        if (!next.active) {
          momentumRafRef.current = null;
          controllerRef.current?.refreshRect();
          return;
        }

        const prevLeft = vp.scrollLeft;
        const prevTop = vp.scrollTop;
        vp.scrollLeft -= next.dx;
        vp.scrollTop -= next.dy;

        // Kill velocity on any axis that hits its scroll edge cleanly
        const hitX = Math.abs(vp.scrollLeft - prevLeft) < 0.05 && Math.abs(next.dx) > 0.2;
        const hitY = Math.abs(vp.scrollTop - prevTop) < 0.05 && Math.abs(next.dy) > 0.2;
        momentumVelRef.current.vx = hitX ? 0 : next.vx;
        momentumVelRef.current.vy = hitY ? 0 : next.vy;

        if (Math.hypot(momentumVelRef.current.vx, momentumVelRef.current.vy) < 0.03) {
          momentumRafRef.current = null;
          controllerRef.current?.refreshRect();
          return;
        }

        momentumRafRef.current = requestAnimationFrame(step);
      };

      momentumRafRef.current = requestAnimationFrame(step);
    },
    [stopMomentum]
  );

  // Turn cleanly to adjacent page (smooth eased scroll in vertical mode; page flip in horizontal mode)
  const turnAdjacentPage = useCallback(
    (dir: 'prev' | 'next', landing: 'top' | 'bottom' = 'top') => {
      const curTab = activeTabRef.current;
      if (!curTab || curTab.pages.length <= 1) return false;
      const idx = curTab.pages.findIndex((p) => p.id === curTab.activePageId);
      const nextIdx = dir === 'next' ? idx + 1 : idx - 1;
      if (nextIdx < 0 || nextIdx >= curTab.pages.length) return false;

      stopMomentum();
      const nextPageId = curTab.pages[nextIdx].id;
      mutateActiveTab((t) => ({ ...t, activePageId: nextPageId }));
      if (prefsRef.current.scrollDirection === 'vertical') {
        scrollToPageEased(nextPageId);
      } else {
        pendingPageScrollRef.current = landing;
        showToast(`Page ${nextIdx + 1} / ${curTab.pages.length}`);
      }
      return true;
    },
    [mutateActiveTab, scrollToPageEased, showToast, stopMomentum]
  );

  const flushActiveTabSave = useCallback(() => {
    const tab = activeTabRef.current;
    if (!tab || !tab.storageKey || tab.pages.length === 0) return;

    const now = Date.now();
    const payload: PersistedNotebookPayload = {
      version: 1,
      savedAt: now,
      documentKey: tab.storageKey,
      pages: tab.pages,
      annotationsByPage: tab.store.exportSerialized(),
    };

    void cloudSyncManager
      .saveNotebookLocallyAndQueue({
        docKey: tab.storageKey,
        name: tab.name,
        kind: tab.kind,
        payload,
      })
      .then((saved) => {
        if (saved && headerStatusRef.current && headerStatusRef.current.dataset.status !== 'writing') {
          const snap = cloudSyncManager.getSnapshot();
          headerStatusRef.current.textContent = !snap.isOnline
            ? 'Saved offline'
            : snap.connectionStatus === 'connected'
              ? 'Saved · Drive'
              : 'Saved locally';
        }
      });

    updateLibrary((prev) => ({
      ...prev,
      items: prev.items.map((it) =>
        it.storageKey === tab.storageKey
          ? { ...it, updatedAt: now, pageCount: tab.pages.length }
          : it
      ),
    }));
  }, [updateLibrary]);

  // Idle-deferred auto-save to IndexedDB + background Google Drive sync (NEVER serializes mid-stroke!)
  const scheduleAutoSave = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      // If user started writing again before the timer fired, defer cleanly so we never cause a mid-stroke hitch!
      if (controllerRef.current?.isWriting()) {
        scheduleAutoSave();
        return;
      }
      const flushSave = () => {
        if (controllerRef.current?.isWriting()) {
          scheduleAutoSave();
          return;
        }
        flushActiveTabSave();
      };

      const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
      if (typeof ric === 'function') {
        ric(flushSave, { timeout: 1200 });
      } else {
        flushSave();
      }
    }, 1000);
  }, [flushActiveTabSave]);

  // Flush any pending unsaved edits immediately when Safari/browser backgrounds or hides the page
  useEffect(() => {
    const onHide = () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        flushActiveTabSave();
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        onHide();
      }
    };
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [flushActiveTabSave]);

  const syncOverlaysFromStore = useCallback((store: PageAnnotationStore | null, pageId: string) => {
    if (!store || !pageId) {
      setTexts([]);
      setElements([]);
      return;
    }
    const st = store.getPageState(pageId);
    setTexts(st.texts.map((t) => ({ ...t })));
    setElements(st.elements.map((el) => ({ ...el })));
  }, []);

  const updateStatusDom = useCallback((status: PadStatus) => {
    const label = status === 'writing' ? 'Writing' : 'Ready';
    if (headerStatusRef.current) {
      headerStatusRef.current.textContent = label;
      headerStatusRef.current.dataset.status = status;
      headerStatusRef.current.className =
        status === 'writing'
          ? 'hidden xl:inline px-1 text-[11px] font-medium text-neutral-900 whitespace-nowrap shrink-0'
          : 'hidden xl:inline px-1 text-[11px] text-neutral-500 whitespace-nowrap shrink-0';
    }
    if (diagStatusRef.current) {
      diagStatusRef.current.textContent = label;
    }
  }, []);

  const updateDiagnosticsDom = useCallback((metrics: PadMetrics) => {
    if (diagStrokesRef.current) {
      diagStrokesRef.current.textContent = String(metrics.strokeCount);
    }
    if (diagPointsRef.current) {
      diagPointsRef.current.textContent = String(metrics.pointCount);
    }
    if (diagStatusRef.current) {
      diagStatusRef.current.textContent = metrics.status === 'writing' ? 'Writing' : 'Ready';
    }
    if (diagInputRef.current) {
      diagInputRef.current.textContent = metrics.lastPointerType ?? '--';
    }
    if (diagResolutionRef.current) {
      const { cssWidth, cssHeight, pixelWidth, pixelHeight, dpr } = metrics.dimensions;
      const dprLabel = Number.isInteger(dpr) ? `${dpr}x` : `${dpr.toFixed(2)}x`;
      diagResolutionRef.current.textContent = `${cssWidth}×${cssHeight} (${pixelWidth}×${pixelHeight} @ ${dprLabel})`;
    }
  }, []);

  const openPdfBytes = useCallback(
    async (
      bytes: Uint8Array,
      name: string,
      mode: 'replace' | 'new-tab' = 'replace',
      opts?: {
        persistOriginalPdf?: boolean;
        skipCloudUpload?: boolean;
        addToLibrary?: boolean;
        driveMetaFileId?: string;
        storageKeyOverride?: string;
      }
    ) => {
      const reqId = ++openPdfReqIdRef.current;
      setIsLoadingPdf(true);
      setPdfError(null);
      try {
        const loaded = await loadPdfFromBytes(bytes);
        if (reqId !== openPdfReqIdRef.current) {
          loaded.destroy().catch(() => {});
          return false;
        }
        const newStore = new PageAnnotationStore();
        const docKey = opts?.storageKeyOverride || buildDocumentStorageKey(name, loaded.proxy.numPages);

        // Persist original untouched PDF binary in IndexedDB (+ queue Google Drive upload for imported PDFs)
        if (opts?.persistOriginalPdf !== false) {
          void cloudSyncManager.savePdfLocallyAndQueue({
            docKey,
            name,
            bytes: loaded.bytes,
            skipCloudUpload: opts?.skipCloudUpload,
          });
        }

        // Restore saved annotations, study tapes, elements, sticky notes, bookmarks & inserted pages
        // (IndexedDB primary cache + seamless legacy localStorage migration + Google Drive fallback)
        let resolvedPages = loaded.pages;
        const persisted =
          (await cloudSyncManager.loadNotebookWithCloudFallback(docKey, opts?.driveMetaFileId)) ??
          loadNotebookFromStorage(docKey);
        if (reqId !== openPdfReqIdRef.current) {
          loaded.destroy().catch(() => {});
          return false;
        }
        if (persisted && persisted.pages.length > 0) {
          const validPdfPages = persisted.pages.filter(
            (p) =>
              p.pdfPageIndex === null ||
              (p.pdfPageIndex >= 1 && p.pdfPageIndex <= loaded.proxy.numPages)
          );
          if (validPdfPages.length > 0) {
            resolvedPages = validPdfPages;
            newStore.importSerialized(persisted.annotationsByPage);
          }
        }

        const firstId = resolvedPages[0]?.id ?? '';
        if (firstId) {
          newStore.setActivePage(firstId);
        }

        const tabId = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const newTab: DocumentTab = {
          id: tabId,
          name,
          kind: 'pdf',
          storageKey: docKey,
          pages: resolvedPages,
          activePageId: firstId,
          thumbnails: {},
          loadedPdf: loaded,
          store: newStore,
          zoom: 1,
        };

        setTabs((prev) => {
          if (mode === 'replace' && prev.length > 0) {
            const currentId = activeTabRef.current?.id ?? prev[0].id;
            const replaced = prev.find((t) => t.id === currentId);
            if (replaced) {
              closedTabIdsRef.current.add(replaced.id);
              replaced.loadedPdf?.destroy().catch(() => {});
              replaced.store.dispose();
            }
            return prev.map((t) => (t.id === currentId ? newTab : t));
          }
          return [...prev, newTab];
        });
        setActiveTabId(tabId);
        setLassoSelection(null);
        setEditingTextId(null);
        setSearchMatches([]);
        setSearchQuery('');
        syncOverlaysFromStore(newStore, firstId);

        if (opts?.addToLibrary) {
          updateLibrary((prev) => {
            const existing = prev.items.find((it) => it.storageKey === docKey);
            if (existing) {
              return {
                ...prev,
                items: prev.items.map((it) =>
                  it.storageKey === docKey
                    ? {
                        ...it,
                        pageCount: resolvedPages.length,
                        byteLength: loaded.bytes.byteLength,
                        hasLocalPdf: true,
                        updatedAt: Date.now(),
                        trashed: false,
                      }
                    : it
                ),
              };
            }
            const item: LibraryItem = {
              id: `lib-pdf-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
              name,
              kind: 'pdf',
              template: 'blank',
              coverColor: COVER_PALETTE[prev.items.length % COVER_PALETTE.length].hex,
              pageCount: resolvedPages.length,
              folderId: null,
              favorite: false,
              trashed: false,
              updatedAt: Date.now(),
              storageKey: docKey,
              byteLength: loaded.bytes.byteLength,
              hasLocalPdf: true,
              syncStatus: 'pending',
            };
            return { ...prev, items: [item, ...prev.items] };
          });
        }

        // Render thumbnails progressively in small batches after Page 1 paints (zero startup contention)
        void (async () => {
          await new Promise((resolve) => window.setTimeout(resolve, 90));
          const renderedByPdfIdx = new Map<number, string>();
          let pendingBatch: Record<string, string> = {};
          let batchCount = 0;

          const flushBatch = () => {
            if (batchCount === 0 || closedTabIdsRef.current.has(tabId)) return;
            const snapshot = pendingBatch;
            pendingBatch = {};
            batchCount = 0;
            setTabs((prev) =>
              prev.map((t) =>
                t.id === tabId ? { ...t, thumbnails: { ...t.thumbnails, ...snapshot } } : t
              )
            );
          };

          for (const p of resolvedPages) {
            if (p.pdfPageIndex === null) continue;
            if (closedTabIdsRef.current.has(tabId)) return;
            try {
              let url = renderedByPdfIdx.get(p.pdfPageIndex);
              if (!url) {
                url = await renderPdfThumbnailDataUrl(loaded.proxy, p.pdfPageIndex, 136);
                renderedByPdfIdx.set(p.pdfPageIndex, url);
              }
              if (closedTabIdsRef.current.has(tabId)) return;
              pendingBatch[p.id] = url;
              batchCount += 1;
              if (batchCount >= 3) {
                flushBatch();
                await new Promise((resolve) => window.setTimeout(resolve, 16));
              }
            } catch {
              // Skip individual thumbnail error without interrupting main view.
            }
          }
          flushBatch();
        })();
        return true;
      } catch (err) {
        if (reqId === openPdfReqIdRef.current) {
          setPdfError(err instanceof Error ? err.message : 'Unable to open PDF file.');
        }
        return false;
      } finally {
        if (reqId === openPdfReqIdRef.current) {
          setIsLoadingPdf(false);
        }
      }
    },
    [syncOverlaysFromStore, updateLibrary]
  );

  // Initialize CloudSyncManager (IndexedDB + Google Drive) & wire catalog / remote-reload / conflict-copy listeners
  useEffect(() => {
    void cloudSyncManager.initialize();

    const unsubCatalog = cloudSyncManager.onCatalogUpdate(
      ({ catalog, localPdfKeys, pendingDocKeys, conflictDocKeys }) => {
        updateLibrary((prev) =>
          mergeRemoteCatalogIntoLibrary(
            prev,
            catalog,
            localPdfKeys,
            pendingDocKeys,
            conflictDocKeys
          )
        );
      }
    );

    const unsubReload = cloudSyncManager.onRemoteReload((docKey, payload) => {
      const targetTab = tabsRef.current.find((t) => t.storageKey === docKey);
      if (!targetTab) return;
      const validPages =
        targetTab.kind === 'pdf' && targetTab.loadedPdf
          ? payload.pages.filter(
              (p) =>
                p.pdfPageIndex === null ||
                (p.pdfPageIndex >= 1 && p.pdfPageIndex <= targetTab.loadedPdf!.proxy.numPages)
            )
          : payload.pages;
      if (validPages.length === 0) return;

      targetTab.store.importSerialized(payload.annotationsByPage);
      const nextActiveId = validPages.some((p) => p.id === targetTab.activePageId)
        ? targetTab.activePageId
        : validPages[0].id;
      targetTab.store.setActivePage(nextActiveId);

      setTabs((prev) =>
        prev.map((t) =>
          t.id === targetTab.id
            ? { ...t, pages: validPages, activePageId: nextActiveId }
            : t
        )
      );
      if (activeTabRef.current?.id === targetTab.id) {
        syncOverlaysFromStore(targetTab.store, nextActiveId);
        controllerRef.current?.notifyExternalMutation(false);
      }
      setPageInkVersions((prev) => ({
        ...prev,
        [nextActiveId]: (prev[nextActiveId] ?? 0) + 1,
      }));
      showToast(`Updated "${targetTab.name}" from Google Drive`);
    });

    const unsubCopy = cloudSyncManager.onCopyCreated((copy) => {
      updateLibrary((prev) => {
        if (prev.items.some((i) => i.storageKey === copy.docKey)) return prev;
        const item: LibraryItem = {
          id: `lib-copy-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          name: copy.name,
          kind: copy.kind,
          template: copy.template,
          coverColor: copy.coverColor,
          pageCount: copy.pageCount,
          folderId: null,
          favorite: false,
          trashed: false,
          updatedAt: Date.now(),
          storageKey: copy.docKey,
          hasLocalPdf: copy.kind === 'pdf',
          syncStatus: 'pending',
        };
        return { ...prev, items: [item, ...prev.items] };
      });
    });

    return () => {
      unsubCatalog();
      unsubReload();
      unsubCopy();
    };
  }, [showToast, syncOverlaysFromStore, updateLibrary]);

  // Remember last opened document in IndexedDB so reopening the app restores it (including imported PDFs & unsynced edits!)
  const activeFirstTemplate = activeTab?.pages[0]?.template ?? 'blank';
  useEffect(() => {
    if (!activeTab?.storageKey) return;
    void putLocalMeta(LAST_OPEN_DOC_META_KEY, {
      docKey: activeTab.storageKey,
      name: activeTab.name,
      kind: activeTab.kind,
      template: activeFirstTemplate,
    });
  }, [activeTab?.storageKey, activeTab?.name, activeTab?.kind, activeFirstTemplate]);

  // Startup restore: reopen last cached PDF/notebook from IndexedDB if available, else load built-in 3-page sample PDF
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const lastDoc = await getLocalMeta<{
          docKey: string;
          name: string;
          kind: 'pdf' | 'notebook';
          template?: PaperTemplate;
        }>(LAST_OPEN_DOC_META_KEY);

        if (!cancelled && lastDoc?.docKey) {
          if (lastDoc.kind === 'pdf') {
            const cachedBytes = await cloudSyncManager.loadPdfBytesWithCloudFallback(lastDoc.docKey);
            if (!cancelled && cachedBytes) {
              await openPdfBytes(cachedBytes, lastDoc.name, 'new-tab', {
                persistOriginalPdf: false,
                storageKeyOverride: lastDoc.docKey,
              });
              return;
            }
          } else if (lastDoc.kind === 'notebook') {
            const persisted = await cloudSyncManager.loadNotebookWithCloudFallback(lastDoc.docKey);
            if (!cancelled && persisted && persisted.pages.length > 0) {
              const store = new PageAnnotationStore();
              store.importSerialized(persisted.annotationsByPage);
              const firstId = persisted.pages[0].id;
              store.setActivePage(firstId);
              const tabId = `nb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
              setTabs([
                {
                  id: tabId,
                  name: lastDoc.name,
                  kind: 'notebook',
                  storageKey: lastDoc.docKey,
                  pages: persisted.pages,
                  activePageId: firstId,
                  thumbnails: {},
                  loadedPdf: null,
                  store,
                  zoom: 1,
                },
              ]);
              setActiveTabId(tabId);
              syncOverlaysFromStore(store, firstId);
              setIsLoadingPdf(false);
              return;
            }
          }
        }

        const { createSampleExamPdf } = await import('../pdf/samplePdf');
        const sampleBytes = await createSampleExamPdf();
        if (!cancelled) {
          await openPdfBytes(sampleBytes, 'Physics_Calculus_Practice.pdf', 'new-tab', {
            persistOriginalPdf: true,
            skipCloudUpload: true,
          });
        }
      } catch (err) {
        if (!cancelled) {
          setPdfError(err instanceof Error ? err.message : 'Failed to initialize document.');
          setIsLoadingPdf(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      if (gestureToastTimerRef.current !== null) {
        window.clearTimeout(gestureToastTimerRef.current);
      }
      if (wheelZoomTimerRef.current !== null) {
        window.clearTimeout(wheelZoomTimerRef.current);
      }
      if (momentumRafRef.current !== null) {
        cancelAnimationFrame(momentumRafRef.current);
      }
      if (wheelEaseRafRef.current !== null) {
        cancelAnimationFrame(wheelEaseRafRef.current);
      }
      if (jumpScrollRafRef.current !== null) {
        cancelAnimationFrame(jumpScrollRafRef.current);
      }
      if (scrollRectRafRef.current !== null) {
        cancelAnimationFrame(scrollRectRafRef.current);
      }
      if (scrollSettleTimerRef.current !== null) {
        window.clearTimeout(scrollSettleTimerRef.current);
      }
      for (const tab of tabsRef.current) {
        closedTabIdsRef.current.add(tab.id);
        tab.loadedPdf?.destroy().catch(() => {});
        tab.store.dispose();
      }
      fallbackStoreRef.current?.dispose();
    };
  }, [openPdfBytes, syncOverlaysFromStore]);

  // Measure available viewport width & cache top padding for zero-reflow scroll tracking
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const sync = () => {
      const w = el.clientWidth;
      if (w > 0) setViewportWidth(w);
      viewportPadTopRef.current = parseFloat(window.getComputedStyle(el).paddingTop) || 0;
      controllerRef.current?.markRectDirty();
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);

    const onWindowResize = () => {
      controllerRef.current?.markRectDirty();
      if (window.innerWidth < 1024) {
        setSidebarOpen(false);
      }
    };
    window.addEventListener('resize', onWindowResize);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', onWindowResize);
    };
  }, []);

  // Mount imperative AnnotationController once
  useEffect(() => {
    const inkCanvas = inkCanvasRef.current;
    const overlayCanvas = overlayCanvasRef.current;
    const initialStore = activeTabRef.current?.store ?? fallbackStoreRef.current;
    if (!inkCanvas || !overlayCanvas || !initialStore) return;

    const controller = new AnnotationController(inkCanvas, overlayCanvas, initialStore, {
      onStatusChange: updateStatusDom,
      onMetricsChange: updateDiagnosticsDom,
      onHistoryStateChange: ({
        hasAnnotations: has,
        canUndo: u,
        canRedo: r,
        tapeTotal: tTotal,
        tapeRevealed: tRev,
        syncOverlays,
      }) => {
        setHasAnnotations(has);
        setCanUndo(u);
        setCanRedo(r);
        setTapeTotal(tTotal);
        setTapeRevealed(tRev);
        if (syncOverlays) {
          const curTab = activeTabRef.current;
          if (curTab) {
            syncOverlaysFromStore(curTab.store, curTab.activePageId);
          }
        }
      },
      onAnnotationsMutated: () => {
        const curTab = activeTabRef.current;
        const pageId = curTab?.activePageId;
        if (pageId) {
          dirtyPagesRef.current.add(pageId);
        }
        const pageAnnotatedNow = curTab && pageId ? curTab.store.hasAnnotations(pageId) : false;
        const wasAnnotated = pageId ? annotatedPageIdsRef.current.has(pageId) : false;
        // Skip React re-render on every pen stroke lift unless Zoom Window is open or page annotation badge flipped!
        if (zoomWindowOpenRef.current || pageAnnotatedNow !== wasAnnotated) {
          setZoomRenderVersion((v) => v + 1);
        }
        scheduleAutoSave();
      },
      onLassoSelectionChange: setLassoSelection,
      onTextPlaceRequest: (pageX, pageY) => {
        const curTab = activeTabRef.current;
        if (!curTab) return;
        const cur = settingsRef.current;
        const created = curTab.store.addText(
          pageX,
          pageY,
          '',
          cur.textColor,
          cur.textSize,
          cur.textVariant,
          cur.stickyBgColor
        );
        syncOverlaysFromStore(curTab.store, curTab.activePageId);
        setEditingTextId(created.id);
        controller.notifyExternalMutation();
      },
      onElementPlaceRequest: (pageX, pageY) => {
        const curTab = activeTabRef.current;
        if (!curTab) return;
        const cur = settingsRef.current;
        const { width, height } = getDefaultElementSize(cur.elementKind);
        curTab.store.addElement(
          cur.elementKind,
          Math.max(4, pageX - width * 0.5),
          Math.max(4, pageY - height * 0.5),
          width,
          height,
          cur.penColor
        );
        syncOverlaysFromStore(curTab.store, curTab.activePageId);
        controller.notifyExternalMutation();
      },
      onAutoDeselectEraser: () => {
        const prev = lastDrawingToolRef.current || 'pen';
        setSettings((cur) => (cur.tool === 'eraser' ? { ...cur, tool: prev } : cur));
      },
      onPinchStart: (centerX, centerY) => {
        stopMomentum();
        if (wheelZoomTimerRef.current !== null) {
          window.clearTimeout(wheelZoomTimerRef.current);
          wheelZoomTimerRef.current = null;
        }
        const stack = pageStackRef.current;
        const curZoom = activeTabRef.current?.zoom ?? 1;
        if (stack) {
          const rect = stack.getBoundingClientRect();
          const ox = Math.max(0, Math.min(rect.width, centerX - rect.left));
          const oy = Math.max(0, Math.min(rect.height, centerY - rect.top));
          pinchSessionRef.current = {
            active: true,
            baseZoom: curZoom,
            originX: ox,
            originY: oy,
            lastScale: 1,
            lastPanX: 0,
            lastPanY: 0,
          };
          stack.style.willChange = 'transform';
          stack.style.transformOrigin = `${ox}px ${oy}px`;
        }
      },
      onPinchPreview: (liveScale, _anchorX, _anchorY, _panDx, _panDy) => {
        const stack = pageStackRef.current;
        const session = pinchSessionRef.current;
        if (!stack || !session.active) return;
        const minScale = MIN_ZOOM / Math.max(0.1, session.baseZoom);
        const maxScale = MAX_ZOOM / Math.max(0.1, session.baseZoom);
        const clampedScale = Math.max(minScale, Math.min(maxScale, liveScale));
        session.lastScale = clampedScale;
        session.lastPanX = 0;
        session.lastPanY = 0;
        // Pure focal GPU zoom around pinch origin — ZERO simultaneous scrolling!
        stack.style.transform = `scale(${clampedScale.toFixed(4)})`;
      },
      onPinchCommit: (_finalScale, focalX, focalY) => {
        const session = pinchSessionRef.current;
        if (!session.active) {
          clearPinchTransform();
          return;
        }
        const targetZoom = session.baseZoom * session.lastScale;
        applyAnchoredZoom(targetZoom, focalX, focalY, 0, 0);
      },
      onPanStart: () => {
        stopMomentum();
      },
      onPanDelta: (dx, dy) => {
        const vp = viewportRef.current;
        if (vp) {
          vp.scrollLeft -= dx;
          vp.scrollTop -= dy;
        }
      },
      onPanEnd: (vx, vy, totalDx, totalDy) => {
        const vp = viewportRef.current;
        const curZoom = activeTabRef.current?.zoom ?? 1;
        const curScrollDir = prefsRef.current.scrollDirection;

        if (vp && curScrollDir === 'horizontal') {
          const maxScrollLeft = Math.max(0, vp.scrollWidth - vp.clientWidth);
          const atLeftEdge = vp.scrollLeft <= 3;
          const atRightEdge = maxScrollLeft <= 3 || vp.scrollLeft >= maxScrollLeft - 3;
          const edgeTurn = shouldTriggerEdgePageTurn({
            scrollDirection: curScrollDir,
            swipeDx: totalDx,
            swipeDy: totalDy,
            zoom: curZoom,
            atLeftEdge,
            atRightEdge,
          });
          if (edgeTurn) {
            if (turnAdjacentPage(edgeTurn, 'top')) {
              return;
            }
          }
        }

        // Smooth inertial glide when user flicks page (either 2-finger touch or Hand/Read-Only pan)
        startMomentum(vx, vy);
      },
      onPageSwipe: (dir) => {
        turnAdjacentPage(dir, 'top');
      },
      onGestureFeedback: (msg) => {
        showToast(msg);
      },
      onTimerPenStateChange: (snapshot: TimerPenStatusSnapshot) => {
        const shouldShow = snapshot.activeCount > 0;
        const label =
          snapshot.isWriting && settingsRef.current.timerPenMode === 'group'
            ? 'Writing…'
            : `Auto-erase in ${(snapshot.remainingMs / 1000).toFixed(1)}s`;
        timerCountdownTextRef.current = label;
        // Direct DOM mutation -> ZERO React re-renders during Timer Pen writing or countdown ticks!
        if (timerCountdownRef.current) {
          timerCountdownRef.current.textContent = label;
        }
        setTimerChipVisible((prev) => (prev === shouldShow ? prev : shouldShow));
      },
    });

    controllerRef.current = controller;
    controller.setViewportElement(viewportRef.current);
    controller.updateSettings(settingsRef.current);
    controller.setPreferences(loadUserPreferences());

    return () => {
      controller.destroy();
      controllerRef.current = null;
    };
  }, [
    applyAnchoredZoom,
    clearPinchTransform,
    scheduleAutoSave,
    showToast,
    startMomentum,
    stopMomentum,
    syncOverlaysFromStore,
    turnAdjacentPage,
    updateDiagnosticsDom,
    updateStatusDom,
  ]);

  // Swap controller backing store seamlessly when switching Multi-Document Tabs!
  useEffect(() => {
    if (!activeTab) return;
    stopMomentum();
    pendingScrollToPageIdRef.current = null;
    controllerRef.current?.setStore(activeTab.store);
    setLassoSelection(null);
    setEditingTextId(null);
    setSearchMatches([]);
    setSearchQuery('');
    syncOverlaysFromStore(activeTab.store, activeTab.activePageId);
    if (prefsRef.current.scrollDirection === 'vertical' && activeTab.activePageId) {
      scrollToPageEased(activeTab.activePageId, true);
    } else if (viewportRef.current) {
      viewportRef.current.scrollTop = 0;
      viewportRef.current.scrollLeft = 0;
    }
  }, [activeTab?.id, activeTab?.store, scrollToPageEased, stopMomentum, syncOverlaysFromStore]);

  // Keep controller settings, user prefs, ruler, read-only, & diagnostics toggle synced
  useEffect(() => {
    controllerRef.current?.updateSettings(settings);
  }, [settings]);

  useEffect(() => {
    controllerRef.current?.setPreferences(prefs);
  }, [prefs]);

  useEffect(() => {
    stopMomentum();
    pendingScrollToPageIdRef.current = null;
    const curTab = activeTabRef.current;
    if (prefs.scrollDirection === 'vertical' && curTab?.activePageId) {
      scrollToPageEased(curTab.activePageId, true);
    } else if (viewportRef.current) {
      viewportRef.current.scrollTop = 0;
      viewportRef.current.scrollLeft = 0;
    }
  }, [prefs.scrollDirection, scrollToPageEased, stopMomentum]);

  useEffect(() => {
    controllerRef.current?.setRulerState(ruler);
  }, [ruler]);

  useEffect(() => {
    controllerRef.current?.setReadOnly(readOnly);
  }, [readOnly]);

  useEffect(() => {
    if (viewMode === 'editor') {
      requestAnimationFrame(() => controllerRef.current?.refreshRect());
    }
  }, [viewMode]);

  useEffect(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    ctrl.setDiagnosticsEnabled(showDiagnostics);
    if (showDiagnostics) {
      updateDiagnosticsDom(ctrl.getMetrics());
    }
  }, [showDiagnostics, updateDiagnosticsDom]);

  // Keep Zoom Window target frame synced onto main page overlay
  useEffect(() => {
    if (!zoomWindowOpen) {
      controllerRef.current?.setZoomTargetRect(null);
    } else {
      controllerRef.current?.setZoomTargetRect(zoomTargetRect);
    }
  }, [zoomTargetRect, zoomWindowOpen]);

  // Register each page tile's PDF canvas & keep pdfCanvasRef pointed at the active page
  const handleRegisterPdfCanvas = useCallback(
    (pageId: string, canvas: HTMLCanvasElement | null) => {
      if (canvas) {
        pdfCanvasMapRef.current.set(pageId, canvas);
      } else {
        pdfCanvasMapRef.current.delete(pageId);
      }
      if (pageId === activeTabRef.current?.activePageId) {
        pdfCanvasRef.current = canvas;
      }
    },
    []
  );

  const handlePdfTileRendered = useCallback((pageId: string) => {
    if (zoomWindowOpenRef.current && pageId === activeTabRef.current?.activePageId) {
      setZoomRenderVersion((v) => v + 1);
    }
  }, []);

  // Proactively activate a page when mouse/stylus hovers or single-finger taps another visible page
  const handleActivatePageFromTile = useCallback(
    (pageId: string, fromHover: boolean) => {
      if (fromHover) {
        if (controllerRef.current?.isTouchInteracting()) return;
        if (programmaticScrollTargetPageRef.current) return;
      } else {
        if (controllerRef.current && !controllerRef.current.canActivatePageOnTap()) return;
      }
      if (activeTabRef.current?.activePageId === pageId) return;
      mutateActiveTab((t) => (t.activePageId === pageId ? t : { ...t, activePageId: pageId }));
    },
    [mutateActiveTab]
  );

  // Sync AnnotationController geometry, active PDF canvas ref, and passive ink flush when active page changes
  useEffect(() => {
    if (!activePage || !activeTab) return;

    const prevId = prevActivePageIdRef.current;
    if (prevId && prevId !== activePage.id && dirtyPagesRef.current.has(prevId)) {
      dirtyPagesRef.current.delete(prevId);
      setPageInkVersions((prev) => ({ ...prev, [prevId]: (prev[prevId] ?? 0) + 1 }));
    }
    prevActivePageIdRef.current = activePage.id;

    pdfCanvasRef.current = pdfCanvasMapRef.current.get(activePage.id) ?? null;

    const ctrl = controllerRef.current;
    if (ctrl) {
      ctrl.setStore(activeTab.store);
      ctrl.setPageGeometry(
        activePage.id,
        effectivePageWidth,
        effectivePageHeight,
        displayWidth,
        displayHeight
      );
      ctrl.markRectDirty();
    }
    syncOverlaysFromStore(activeTab.store, activePage.id);
  }, [
    activePage?.id,
    activeTab?.store,
    displayHeight,
    displayWidth,
    effectivePageHeight,
    effectivePageWidth,
    syncOverlaysFromStore,
  ]);

  // Synchronously clear live GPU pinch transform & snap anchored scroll before browser paint (ZERO flash!)
  useLayoutEffect(() => {
    clearPinchTransform();
    const anchor = pendingScrollAnchorRef.current;
    const vp = viewportRef.current;
    if (anchor && vp) {
      pendingScrollAnchorRef.current = null;
      vp.scrollLeft = anchor.scrollLeft;
      vp.scrollTop = anchor.scrollTop;
      controllerRef.current?.refreshRect();
    }
  }, [clearPinchTransform, displayHeight, displayWidth, stackLayout.totalHeight, zoomCommitSeq]);

  // Position scroll cleanly after page turn (horizontal mode) or newly inserted/duplicated page (vertical mode)
  useLayoutEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;

    const pendingTarget = pendingScrollToPageIdRef.current;
    if (pendingTarget) {
      pendingScrollToPageIdRef.current = null;
      scrollToPageEased(pendingTarget.pageId, pendingTarget.instant);
      return;
    }

    const landing = pendingPageScrollRef.current;
    if (!landing) return;
    pendingPageScrollRef.current = null;
    if (landing === 'bottom') {
      vp.scrollTop = Math.max(0, vp.scrollHeight - vp.clientHeight);
    } else {
      vp.scrollTop = 0;
    }
    controllerRef.current?.refreshRect();
  }, [activePageId, displayHeight, scrollToPageEased, stackLayout.totalHeight]);

  // Unified non-passive Wheel Arbitrator + RAF-throttled continuous vertical active-page tracking:
  // Strictly separates Pinch/Ctrl+Wheel Zoom from Eased Smooth Scrolling (ZERO zoom-vs-scroll fight!)
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;

    const syncDominantPageIfIdle = () => {
      if (
        prefsRef.current.scrollDirection !== 'vertical' ||
        controllerRef.current?.isTouchInteracting() ||
        momentumRafRef.current !== null ||
        programmaticScrollTargetPageRef.current ||
        performance.now() < programmaticScrollLockUntilMsRef.current ||
        pinchSessionRef.current.active
      ) {
        return;
      }
      const curTab = activeTabRef.current;
      const items = stackLayoutRef.current.items;
      if (!curTab || items.length <= 1) return;
      const dominantId = findDominantVisiblePageId({
        items,
        scrollTop: vp.scrollTop,
        viewportHeight: vp.clientHeight,
        topPadding: viewportPadTopRef.current,
        currentActivePageId: curTab.activePageId,
      });
      if (dominantId && dominantId !== curTab.activePageId) {
        mutateActiveTab((t) =>
          t.activePageId === dominantId ? t : { ...t, activePageId: dominantId }
        );
      }
    };

    const onScroll = () => {
      controllerRef.current?.markRectDirty();
      // Schedule a post-scroll settle sync so lifting fingers after 2-finger scroll cleanly activates the landed page!
      if (scrollSettleTimerRef.current !== null) {
        window.clearTimeout(scrollSettleTimerRef.current);
      }
      scrollSettleTimerRef.current = window.setTimeout(() => {
        scrollSettleTimerRef.current = null;
        controllerRef.current?.refreshRect();
        syncDominantPageIfIdle();
      }, 150);

      if (scrollRectRafRef.current !== null) return;
      scrollRectRafRef.current = requestAnimationFrame(() => {
        scrollRectRafRef.current = null;
        controllerRef.current?.refreshRect();
        syncDominantPageIfIdle();
      });
    };

    const onWheel = (e: WheelEvent) => {
      const now = performance.now();

      // 1) Trackpad Pinch-to-Zoom or Ctrl/Cmd+Wheel -> Smooth GPU Preview + Focal Anchored Commit
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        stopMomentum();
        edgeWheelStateRef.current = createEdgeWheelTurnState();

        const stack = pageStackRef.current;
        const curZoom = activeTabRef.current?.zoom ?? 1;
        if (!pinchSessionRef.current.active && stack) {
          const rect = stack.getBoundingClientRect();
          const ox = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
          const oy = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
          pinchSessionRef.current = {
            active: true,
            baseZoom: curZoom,
            originX: ox,
            originY: oy,
            lastScale: 1,
            lastPanX: 0,
            lastPanY: 0,
          };
          stack.style.willChange = 'transform';
          stack.style.transformOrigin = `${ox}px ${oy}px`;
        }

        // Normalize line/page wheel modes to smooth CSS pixel delta
        const unitScale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1;
        const clampedDy = Math.max(-45, Math.min(45, e.deltaY * unitScale));
        const factor = Math.exp(-clampedDy * 0.0038);
        const session = pinchSessionRef.current;
        const minScale = MIN_ZOOM / Math.max(0.1, session.baseZoom);
        const maxScale = MAX_ZOOM / Math.max(0.1, session.baseZoom);
        session.lastScale = Math.max(minScale, Math.min(maxScale, session.lastScale * factor));

        if (stack) {
          stack.style.transform = `scale(${session.lastScale.toFixed(4)})`;
        }

        lastWheelZoomEndMsRef.current = now;
        const focalX = e.clientX;
        const focalY = e.clientY;

        if (wheelZoomTimerRef.current !== null) {
          window.clearTimeout(wheelZoomTimerRef.current);
        }
        wheelZoomTimerRef.current = window.setTimeout(() => {
          wheelZoomTimerRef.current = null;
          lastWheelZoomEndMsRef.current = performance.now();
          const finalZoom = pinchSessionRef.current.baseZoom * pinchSessionRef.current.lastScale;
          applyAnchoredZoom(finalZoom, focalX, focalY);
        }, 140);
        return;
      }

      // 2) Absorb tiny residual lift-off ticks right after finishing a trackpad pinch
      if (pinchSessionRef.current.active || now - lastWheelZoomEndMsRef.current < 130) {
        e.preventDefault();
        return;
      }

      // 3) Smooth Eased Continuous Vertical Scroll / Horizontal Book Scroll
      const unitScale = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? vp.clientHeight : 1;
      const dx = e.deltaX * unitScale;
      const dy = e.deltaY * unitScale;
      const scrollDir = prefsRef.current.scrollDirection;

      if (scrollDir === 'vertical') {
        programmaticScrollLockUntilMsRef.current = 0;
        // Discrete notched mouse wheel -> silky exponential ease-out scrolling across all stacked pages!
        // Fine continuous trackpad stream -> native 120Hz browser compositor momentum (zero added latency).
        if (isDiscreteWheelEvent(e.deltaMode, e.deltaX, e.deltaY)) {
          e.preventDefault();
          queueEasedWheelDelta(dx, dy);
        } else {
          stopMomentum();
        }
      } else {
        // Horizontal mode: horizontal trackpad swipe or Shift+Wheel flips pages cleanly at edge
        const primaryDelta = e.shiftKey && Math.abs(dy) > Math.abs(dx) ? dy : dx;
        if (Math.abs(primaryDelta) > Math.abs(dy) * 1.1 || e.shiftKey) {
          stopMomentum();
          const maxScrollLeft = Math.max(0, vp.scrollWidth - vp.clientWidth);
          const atLeft = vp.scrollLeft <= 2;
          const atRight = maxScrollLeft <= 2 || vp.scrollLeft >= maxScrollLeft - 2;
          if ((primaryDelta > 0 && atRight) || (primaryDelta < 0 && atLeft)) {
            const res = evaluateEdgeWheelTurn({
              state: edgeWheelStateRef.current,
              delta: primaryDelta,
              atStartEdge: atLeft,
              atEndEdge: atRight,
              nowMs: now,
            });
            edgeWheelStateRef.current = res.nextState;
            if (res.turn) {
              turnAdjacentPage(res.turn, 'top');
            }
          }
        } else if (isDiscreteWheelEvent(e.deltaMode, e.deltaX, e.deltaY)) {
          e.preventDefault();
          queueEasedWheelDelta(dx, dy);
        } else {
          stopMomentum();
        }
      }
    };

    vp.addEventListener('scroll', onScroll, { passive: true });
    vp.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      vp.removeEventListener('scroll', onScroll);
      vp.removeEventListener('wheel', onWheel);
      if (scrollRectRafRef.current !== null) {
        cancelAnimationFrame(scrollRectRafRef.current);
        scrollRectRafRef.current = null;
      }
      if (scrollSettleTimerRef.current !== null) {
        window.clearTimeout(scrollSettleTimerRef.current);
        scrollSettleTimerRef.current = null;
      }
    };
  }, [applyAnchoredZoom, mutateActiveTab, queueEasedWheelDelta, stopMomentum, turnAdjacentPage]);

  // Keyboard shortcuts (Ctrl/Cmd+Z undo, Shift+Z redo, Ctrl+F Search PDF, Delete/Esc Lasso, Page Navigation)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (viewMode !== 'editor' || settingsOpen || quickHomeOpen) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setSearchOpen(true);
        setTimeout(() => searchInputRef.current?.focus(), 20);
        return;
      }
      if (e.key === 'Escape' && searchOpen) {
        setSearchOpen(false);
        return;
      }
      if (editingTextId !== null) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          controllerRef.current?.redo();
        } else {
          controllerRef.current?.undo();
        }
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && lassoSelection) {
        e.preventDefault();
        controllerRef.current?.deleteLassoSelection();
      } else if (e.key === 'Escape' && lassoSelection) {
        controllerRef.current?.clearLassoSelection();
      } else if (e.key === 'PageDown') {
        e.preventDefault();
        turnAdjacentPage('next', 'top');
      } else if (e.key === 'PageUp') {
        e.preventDefault();
        turnAdjacentPage('prev', 'top');
      } else if (prefsRef.current.scrollDirection === 'horizontal' && e.key === 'ArrowRight') {
        e.preventDefault();
        turnAdjacentPage('next', 'top');
      } else if (prefsRef.current.scrollDirection === 'horizontal' && e.key === 'ArrowLeft') {
        e.preventDefault();
        turnAdjacentPage('prev', 'top');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingTextId, lassoSelection, quickHomeOpen, searchOpen, settingsOpen, turnAdjacentPage, viewMode]);

  // Live PDF text search (active tab)
  useEffect(() => {
    if (!searchOpen) return;
    const trimmed = searchQuery.trim();
    if (!activeLoadedPdf || !trimmed) {
      setSearchMatches([]);
      setSearchCursor(0);
      return;
    }

    let cancelled = false;
    setIsSearching(true);
    void searchPdfText(activeLoadedPdf.proxy, trimmed)
      .then((results) => {
        if (cancelled) return;
        setSearchMatches(results);
        setSearchCursor(0);
        if (results.length > 0 && activeTabRef.current) {
          const target = activeTabRef.current.pages.find(
            (p) => p.pdfPageIndex === results[0].pdfPageIndex
          );
          if (target) {
            mutateActiveTab((t) => ({ ...t, activePageId: target.id }));
            if (prefsRef.current.scrollDirection === 'vertical') {
              scrollToPageEased(target.id);
            }
          }
        }
      })
      .finally(() => {
        if (!cancelled) setIsSearching(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeLoadedPdf, mutateActiveTab, scrollToPageEased, searchOpen, searchQuery]);

  const jumpToSearchMatch = useCallback(
    (delta: number) => {
      if (searchMatches.length === 0) return;
      const nextIdx = (searchCursor + delta + searchMatches.length) % searchMatches.length;
      setSearchCursor(nextIdx);
      const match = searchMatches[nextIdx];
      const page = pages.find((p) => p.pdfPageIndex === match.pdfPageIndex);
      if (page) {
        mutateActiveTab((t) => ({ ...t, activePageId: page.id }));
        if (prefsRef.current.scrollDirection === 'vertical') {
          scrollToPageEased(page.id);
        }
      }
    },
    [mutateActiveTab, pages, scrollToPageEased, searchCursor, searchMatches]
  );

  const handleUpdateSettings = useCallback((patch: Partial<ToolSettings>) => {
    setSettings((prev) => {
      if (
        patch.tool &&
        patch.tool !== 'eraser' &&
        (patch.tool === 'pen' ||
          patch.tool === 'timer-pen' ||
          patch.tool === 'highlighter' ||
          patch.tool === 'shape' ||
          patch.tool === 'tape')
      ) {
        lastDrawingToolRef.current = patch.tool;
      }
      return { ...prev, ...patch };
    });
    if (patch.tool && patch.tool !== 'text') {
      setEditingTextId(null);
    }
  }, []);

  const openNotebookInTab = useCallback(
    (opts: {
      title: string;
      template: PaperTemplate;
      storageKey?: string;
      coverColor?: string;
      folderId?: string | null;
      addToLibrary?: boolean;
    }) => {
      const storageKey =
        opts.storageKey ??
        buildDocumentStorageKey(`${opts.title}_${Date.now()}`, 1);

      const existing = tabsRef.current.find((t) => t.storageKey === storageKey);
      if (existing) {
        setActiveTabId(existing.id);
        setViewMode('editor');
        setReadOnly(false);
        return;
      }

      const tabId = `nb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const store = new PageAnnotationStore();
      let resolvedPages: DocumentPage[] = [
        {
          id: `nb-pg-${Date.now()}`,
          pdfPageIndex: null,
          width: 612,
          height: 792,
          template: opts.template,
          bookmarked: false,
          rotation: 0,
        },
      ];

      const persisted = loadNotebookFromStorage(storageKey);
      if (persisted && persisted.pages.length > 0) {
        resolvedPages = persisted.pages;
        store.importSerialized(persisted.annotationsByPage);
      }

      const firstId = resolvedPages[0].id;
      store.setActivePage(firstId);

      const newTab: DocumentTab = {
        id: tabId,
        name: opts.title,
        kind: 'notebook',
        storageKey,
        pages: resolvedPages,
        activePageId: firstId,
        thumbnails: {},
        loadedPdf: null,
        store,
        zoom: 1,
      };
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(tabId);
      setReadOnly(false);
      setViewMode('editor');

      // Hydrate full IndexedDB / Google Drive notebook payload (including attachments & large stroke history)
      void cloudSyncManager.loadNotebookWithCloudFallback(storageKey).then((full) => {
        if (!full || full.pages.length === 0 || closedTabIdsRef.current.has(tabId)) return;
        store.importSerialized(full.annotationsByPage);
        const restoredFirst = full.pages[0].id;
        store.setActivePage(restoredFirst);
        setTabs((prev) =>
          prev.map((t) =>
            t.id === tabId ? { ...t, pages: full.pages, activePageId: restoredFirst } : t
          )
        );
        if (activeTabRef.current?.id === tabId) {
          syncOverlaysFromStore(store, restoredFirst);
          controllerRef.current?.notifyExternalMutation(false);
        }
      });

      if (opts.addToLibrary) {
        updateLibrary((prev) => {
          if (prev.items.some((it) => it.storageKey === storageKey)) return prev;
          const item: LibraryItem = {
            id: `lib-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            name: opts.title,
            kind: 'notebook',
            template: opts.template,
            coverColor: opts.coverColor ?? COVER_PALETTE[0].hex,
            pageCount: resolvedPages.length,
            folderId: opts.folderId ?? null,
            favorite: false,
            trashed: false,
            updatedAt: Date.now(),
            storageKey,
          };
          return { ...prev, items: [item, ...prev.items] };
        });
      }
    },
    [syncOverlaysFromStore, updateLibrary]
  );

  const handleCreateNotebookTab = useCallback(
    (template: PaperTemplate, title: string) => {
      openNotebookInTab({
        title,
        template,
        coverColor:
          template === 'cornell'
            ? '#059669'
            : template === 'grid'
              ? '#6D28D9'
              : '#2563EB',
        addToLibrary: true,
      });
    },
    [openNotebookInTab]
  );

  const handleOpenLibraryItem = useCallback(
    (item: LibraryItem) => {
      const existing = tabsRef.current.find(
        (t) => t.storageKey === item.storageKey || t.name === item.name
      );
      if (existing) {
        setActiveTabId(existing.id);
        setViewMode('editor');
        return;
      }
      if (item.kind === 'pdf' && item.isSamplePdf) {
        setViewMode('editor');
        void import('../pdf/samplePdf').then(({ createSampleExamPdf }) =>
          createSampleExamPdf().then((bytes) =>
            openPdfBytes(bytes, item.name, 'new-tab', {
              persistOriginalPdf: true,
              skipCloudUpload: true,
              storageKeyOverride: item.storageKey,
            })
          )
        );
        return;
      }
      if (item.kind === 'pdf') {
        setViewMode('editor');
        setIsLoadingPdf(true);
        void cloudSyncManager
          .loadPdfBytesWithCloudFallback(item.storageKey, item.drivePdfFileId, item.name)
          .then((bytes) => {
            if (bytes) {
              return openPdfBytes(bytes, item.name, 'new-tab', {
                persistOriginalPdf: false,
                driveMetaFileId: item.driveMetaFileId,
                storageKeyOverride: item.storageKey,
              });
            }
            setIsLoadingPdf(false);
            showToast('PDF not in offline cache — select file or reconnect Google Drive');
            importTargetRef.current = 'new-tab';
            fileInputRef.current?.click();
            return undefined;
          });
        return;
      }
      openNotebookInTab({
        title: item.name,
        template: item.template,
        storageKey: item.storageKey,
        addToLibrary: false,
      });
    },
    [openNotebookInTab, openPdfBytes, showToast]
  );

  const handleOpenCloudFile = useCallback(
    (file: CloudFileSummary) => {
      const existingLib = libraryRef.current.items.find((it) => it.storageKey === file.docKey);
      if (existingLib) {
        handleOpenLibraryItem(existingLib);
        return;
      }
      if (file.kind === 'pdf') {
        setViewMode('editor');
        setIsLoadingPdf(true);
        void cloudSyncManager
          .loadPdfBytesWithCloudFallback(file.docKey, file.drivePdfFileId, file.name)
          .then((bytes) => {
            if (bytes) {
              return openPdfBytes(bytes, file.name, 'new-tab', {
                persistOriginalPdf: false,
                addToLibrary: true,
                driveMetaFileId: file.driveMetaFileId,
                storageKeyOverride: file.docKey,
              });
            }
            setIsLoadingPdf(false);
            showToast('Unable to load PDF — reconnect Google Drive');
            return undefined;
          });
      } else {
        openNotebookInTab({
          title: file.name,
          template: 'blank',
          storageKey: file.docKey,
          addToLibrary: true,
        });
      }
    },
    [handleOpenLibraryItem, openNotebookInTab, openPdfBytes, showToast]
  );

  const handleCloseTab = useCallback((id: string) => {
    setTabs((prev) => {
      if (prev.length <= 1) return prev;
      const idx = prev.findIndex((t) => t.id === id);
      if (idx < 0) return prev;
      const closing = prev[idx];
      closedTabIdsRef.current.add(closing.id);
      closing.loadedPdf?.destroy().catch(() => {});
      closing.store.dispose();
      const nextTabs = prev.filter((t) => t.id !== id);
      if (id === activeTabRef.current?.id) {
        const fallback = nextTabs[Math.min(idx, nextTabs.length - 1)];
        setActiveTabId(fallback.id);
      }
      return nextTabs;
    });
  }, []);

  const handleImportFileChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const buf = await file.arrayBuffer();
        const ok = await openPdfBytes(new Uint8Array(buf), file.name, importTargetRef.current, {
          persistOriginalPdf: true,
          addToLibrary: true,
        });
        if (ok) {
          showToast(`Imported "${file.name}" to offline cache`);
        }
      } catch (err) {
        setPdfError(err instanceof Error ? err.message : 'Unable to read selected PDF file.');
      } finally {
        importTargetRef.current = 'replace';
      }
    },
    [openPdfBytes, showToast]
  );

  const handleInsertImageChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      const tab = activeTabRef.current;
      if (!file || !tab) return;

      const reader = new FileReader();
      reader.onload = () => {
        const rawUrl = typeof reader.result === 'string' ? reader.result : '';
        if (!rawUrl) return;
        const img = new Image();
        img.onload = () => {
          // Downscale huge smartphone photos cleanly so PDF export & localStorage stay snappy
          const maxDim = 960;
          let drawW = img.naturalWidth || 300;
          let drawH = img.naturalHeight || 220;
          if (drawW > maxDim || drawH > maxDim) {
            const ratio = Math.min(maxDim / drawW, maxDim / drawH);
            drawW = Math.round(drawW * ratio);
            drawH = Math.round(drawH * ratio);
          }
          let finalDataUrl = rawUrl;
          try {
            const c = document.createElement('canvas');
            c.width = drawW;
            c.height = drawH;
            const ctx = c.getContext('2d');
            if (ctx) {
              ctx.drawImage(img, 0, 0, drawW, drawH);
              finalDataUrl = c.toDataURL('image/png');
            }
            c.width = 0;
            c.height = 0;
          } catch {
            // Fall back to original data URL
          }

          const targetW = Math.min(240, effectivePageWidth * 0.45);
          const targetH = Math.max(48, Math.round((targetW * drawH) / Math.max(1, drawW)));
          const cx = Math.max(20, (effectivePageWidth - targetW) * 0.5);
          const cy = Math.max(40, (effectivePageHeight - targetH) * 0.35);

          tab.store.addElement('image', cx, cy, targetW, targetH, '#111111', finalDataUrl);
          syncOverlaysFromStore(tab.store, tab.activePageId);
          controllerRef.current?.notifyExternalMutation();
        };
        img.src = rawUrl;
      };
      reader.readAsDataURL(file);
    },
    [effectivePageHeight, effectivePageWidth, syncOverlaysFromStore]
  );

  const handleExportPdf = useCallback(async () => {
    if (!activeTab || activeTab.pages.length === 0 || isExporting) return;
    setIsExporting(true);
    try {
      const { exportAnnotatedPdfBytes } = await import('../pdf/pdfExport');
      const outBytes = await exportAnnotatedPdfBytes(
        activeTab.loadedPdf?.bytes ?? null,
        activeTab.pages,
        activeTab.store
      );
      const copy = new Uint8Array(outBytes.byteLength);
      copy.set(outBytes);
      const blob = new Blob([copy.buffer], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const base = activeTab.name.replace(/\.pdf$/i, '');
      a.download = `${base}_annotated.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      showToast('Exported annotated PDF');
    } catch (err) {
      showToast(err instanceof Error ? `Export failed: ${err.message}` : 'Unable to export PDF.');
    } finally {
      setIsExporting(false);
    }
  }, [activeTab, isExporting, showToast]);

  const handleExportPng = useCallback(async () => {
    const pdfCanvas = pdfCanvasRef.current;
    const inkCanvas = inkCanvasRef.current;
    const overlayCanvas = overlayCanvasRef.current;
    if (!pdfCanvas || !inkCanvas || !overlayCanvas || !activeTab) return;

    const out = document.createElement('canvas');
    try {
      out.width = pdfCanvas.width;
      out.height = pdfCanvas.height;
      const ctx = out.getContext('2d');
      if (!ctx) return;

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.drawImage(pdfCanvas, 0, 0, out.width, out.height);
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.drawImage(inkCanvas, 0, 0, out.width, out.height);
      ctx.restore();
      ctx.drawImage(overlayCanvas, 0, 0, out.width, out.height);

      // Composite Elements (stamps, math diagrams, & inserted photos) onto PNG
      const pageEls = activeTab.store.getPageState(activeTab.activePageId).elements;
      if (pageEls.length > 0) {
        const sx = out.width / Math.max(1, effectivePageWidth);
        const sy = out.height / Math.max(1, effectivePageHeight);
        ctx.save();
        ctx.setTransform(sx, 0, 0, sy, 0, 0);
        for (const el of pageEls) {
          if (el.kind === 'image' && el.imageDataUrl) {
            await new Promise<void>((resolve) => {
              const img = new Image();
              img.onload = () => {
                ctx.drawImage(img, el.x, el.y, el.width, el.height);
                resolve();
              };
              img.onerror = () => resolve();
              img.src = el.imageDataUrl!;
            });
          } else if (el.kind !== 'image') {
            drawElementVector(ctx, el);
          }
        }
        ctx.restore();
      }

      const base = documentName.replace(/\.pdf$/i, '');
      const filename = `${base}_page${activePageIndex + 1}.png`;
      const blob = await new Promise<Blob | null>((resolve) =>
        out.toBlob((b) => resolve(b), 'image/png')
      );
      if (blob) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      } else {
        const url = out.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
    } catch {
      showToast('Unable to export page PNG');
    } finally {
      out.width = 0;
      out.height = 0;
    }
  }, [activePageIndex, activeTab, documentName, effectivePageHeight, effectivePageWidth, showToast]);

  const handleInsertPage = useCallback(
    (template: PaperTemplate) => {
      const width = activePage?.width ?? 612;
      const height = activePage?.height ?? 792;
      const newPage: DocumentPage = {
        id: `pad-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        pdfPageIndex: null,
        width,
        height,
        template,
        bookmarked: false,
        rotation: 0,
      };
      mutateActiveTab((t) => {
        const idx = t.pages.findIndex((p) => p.id === t.activePageId);
        const insertAt = idx >= 0 ? idx + 1 : t.pages.length;
        const copy = [...t.pages];
        copy.splice(insertAt, 0, newPage);
        return { ...t, pages: copy, activePageId: newPage.id };
      });
      if (prefsRef.current.scrollDirection === 'vertical') {
        pendingScrollToPageIdRef.current = { pageId: newPage.id, instant: false };
      }
      scheduleAutoSave();
    },
    [activePage, mutateActiveTab, scheduleAutoSave]
  );

  const handleDuplicatePage = useCallback(
    (pageId: string) => {
      let clonedId: string | null = null;
      mutateActiveTab((t) => {
        const idx = t.pages.findIndex((p) => p.id === pageId);
        if (idx < 0) return t;
        const src = t.pages[idx];
        const clone: DocumentPage = {
          ...src,
          id: `dup-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        };
        clonedId = clone.id;
        t.store.duplicatePageAnnotations(src.id, clone.id);
        const copy = [...t.pages];
        copy.splice(idx + 1, 0, clone);
        const nextThumbs = t.thumbnails[src.id]
          ? { ...t.thumbnails, [clone.id]: t.thumbnails[src.id] }
          : t.thumbnails;
        return { ...t, pages: copy, thumbnails: nextThumbs, activePageId: clone.id };
      });
      if (clonedId && prefsRef.current.scrollDirection === 'vertical') {
        pendingScrollToPageIdRef.current = { pageId: clonedId, instant: false };
      }
      scheduleAutoSave();
    },
    [mutateActiveTab, scheduleAutoSave]
  );

  const handleDeletePage = useCallback(
    (pageId: string) => {
      mutateActiveTab((t) => {
        if (t.pages.length <= 1) return t;
        const idx = t.pages.findIndex((p) => p.id === pageId);
        if (idx < 0) return t;
        const nextPages = t.pages.filter((p) => p.id !== pageId);
        t.store.deletePage(pageId);
        const nextActive =
          pageId === t.activePageId
            ? nextPages[Math.min(idx, nextPages.length - 1)].id
            : t.activePageId;
        return { ...t, pages: nextPages, activePageId: nextActive };
      });
      scheduleAutoSave();
    },
    [mutateActiveTab, scheduleAutoSave]
  );

  const handleMovePage = useCallback(
    (pageId: string, direction: 'up' | 'down') => {
      mutateActiveTab((t) => {
        const idx = t.pages.findIndex((p) => p.id === pageId);
        const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
        if (idx < 0 || targetIdx < 0 || targetIdx >= t.pages.length) return t;
        const copy = [...t.pages];
        const [item] = copy.splice(idx, 1);
        copy.splice(targetIdx, 0, item);
        return { ...t, pages: copy };
      });
      scheduleAutoSave();
    },
    [mutateActiveTab, scheduleAutoSave]
  );

  const handleChangeScratchpadTemplate = useCallback(
    (pageId: string, template: PaperTemplate) => {
      mutateActiveTab((t) => ({
        ...t,
        pages: t.pages.map((p) =>
          p.id === pageId && p.pdfPageIndex === null ? { ...p, template } : p
        ),
      }));
      scheduleAutoSave();
    },
    [mutateActiveTab, scheduleAutoSave]
  );

  const handleRotateActivePage = useCallback(() => {
    if (!activePageId) return;
    mutateActiveTab((t) => ({
      ...t,
      pages: t.pages.map((p) => {
        if (p.id !== t.activePageId) return p;
        const nextRot = (((p.rotation ?? 0) + 90) % 360) as 0 | 90 | 180 | 270;
        return { ...p, rotation: nextRot };
      }),
    }));
    scheduleAutoSave();
  }, [activePageId, mutateActiveTab, scheduleAutoSave]);

  const handleToggleBookmark = useCallback(
    (pageId: string) => {
      mutateActiveTab((t) => ({
        ...t,
        pages: t.pages.map((p) => (p.id === pageId ? { ...p, bookmarked: !p.bookmarked } : p)),
      }));
      scheduleAutoSave();
    },
    [mutateActiveTab, scheduleAutoSave]
  );

  const handleSelectPage = useCallback(
    (pageId: string) => {
      setEditingTextId(null);
      mutateActiveTab((t) => ({ ...t, activePageId: pageId }));
      if (prefsRef.current.scrollDirection === 'vertical') {
        scrollToPageEased(pageId);
      } else {
        pendingPageScrollRef.current = 'top';
      }
      if (typeof window !== 'undefined' && window.innerWidth < 1024) {
        setSidebarOpen(false);
      }
    },
    [mutateActiveTab, scrollToPageEased]
  );

  const handlePrevPage = useCallback(() => {
    if (activePageIndex > 0) {
      handleSelectPage(pages[activePageIndex - 1].id);
    }
  }, [activePageIndex, handleSelectPage, pages]);

  const handleNextPage = useCallback(() => {
    if (activePageIndex < pages.length - 1) {
      handleSelectPage(pages[activePageIndex + 1].id);
    }
  }, [activePageIndex, handleSelectPage, pages]);

  const handleUpdateText = useCallback(
    (id: number, patch: Partial<Omit<TextAnnotation, 'id'>>) => {
      const tab = activeTabRef.current;
      if (!tab) return;
      tab.store.updateText(id, patch);
      syncOverlaysFromStore(tab.store, tab.activePageId);
      controllerRef.current?.notifyExternalMutation();
    },
    [syncOverlaysFromStore]
  );

  const handleDeleteText = useCallback(
    (id: number) => {
      const tab = activeTabRef.current;
      if (!tab) return;
      tab.store.deleteText(id);
      syncOverlaysFromStore(tab.store, tab.activePageId);
      controllerRef.current?.notifyExternalMutation();
    },
    [syncOverlaysFromStore]
  );

  const handleUpdateElement = useCallback(
    (id: number, patch: Partial<Omit<ElementAnnotation, 'id' | 'kind'>>) => {
      const tab = activeTabRef.current;
      if (!tab) return;
      tab.store.updateElement(id, patch);
      syncOverlaysFromStore(tab.store, tab.activePageId);
      controllerRef.current?.notifyExternalMutation();
    },
    [syncOverlaysFromStore]
  );

  const handleDeleteElement = useCallback(
    (id: number) => {
      const tab = activeTabRef.current;
      if (!tab) return;
      tab.store.deleteElement(id);
      syncOverlaysFromStore(tab.store, tab.activePageId);
      controllerRef.current?.notifyExternalMutation();
    },
    [syncOverlaysFromStore]
  );

  const handleToggleZoomWindow = useCallback(() => {
    setZoomWindowOpen((prev) => {
      const next = !prev;
      if (next) {
        const w = Math.round(effectivePageWidth / zoomWindowMag);
        const h = Math.round(w * 0.36);
        setZoomTargetRect((cur) =>
          clampPageRect({ ...cur, width: w, height: h }, effectivePageWidth, effectivePageHeight)
        );
      }
      return next;
    });
  }, [effectivePageHeight, effectivePageWidth, zoomWindowMag]);

  const handleChangeZoomWindowMag = useCallback(
    (mag: number) => {
      setZoomWindowMag(mag);
      const w = Math.round(effectivePageWidth / mag);
      const h = Math.round(w * 0.36);
      setZoomTargetRect((cur) =>
        clampPageRect({ ...cur, width: w, height: h }, effectivePageWidth, effectivePageHeight)
      );
    },
    [effectivePageHeight, effectivePageWidth]
  );

  const handleAdvanceZoomWindow = useCallback(
    (direction: 'prev' | 'next' | 'newline') => {
      setZoomTargetRect((cur) =>
        advanceZoomWindowRect(cur, effectivePageWidth, effectivePageHeight, direction)
      );
    },
    [effectivePageHeight, effectivePageWidth]
  );

  // Paper Eye-Comfort Theme styling
  const pageThemeFilterClass =
    settings.pageTheme === 'sepia'
      ? 'sepia-[0.28] brightness-[0.98] contrast-[0.98]'
      : settings.pageTheme === 'dark'
        ? 'invert-[0.89] hue-rotate-180'
        : '';

  const deskBgClass =
    settings.pageTheme === 'dark'
      ? 'bg-[#1D222B]'
      : settings.pageTheme === 'sepia'
        ? 'bg-[#E7E1D3]'
        : 'bg-[#EAECEF]';

  // Stable callbacks so React.memo(GoodNotesToolbar) and React.memo(PageSidebar) skip redundant renders
  const handleImportPdfNewTabClick = useCallback(() => {
    importTargetRef.current = 'new-tab';
    fileInputRef.current?.click();
  }, []);

  const handleImportPdfReplaceClick = useCallback(() => {
    importTargetRef.current = 'replace';
    fileInputRef.current?.click();
  }, []);

  const handleOpenFilesPopup = useCallback(() => setQuickHomeOpen(true), []);
  const handleGoHome = useCallback(() => setViewMode('home'), []);
  const handleOpenSettings = useCallback(() => setSettingsOpen(true), []);
  const handleOpenCloudStorage = useCallback(() => setCloudModalOpen(true), []);
  const handleToggleSidebar = useCallback(() => setSidebarOpen((v) => !v), []);
  const handleCloseSidebar = useCallback(() => setSidebarOpen(false), []);
  const handleUndo = useCallback(() => controllerRef.current?.undo(), []);
  const handleRedo = useCallback(() => controllerRef.current?.redo(), []);
  const handleClearPage = useCallback(() => controllerRef.current?.clearPage(), []);
  const handleToggleAllTapes = useCallback(
    (reveal: boolean) => controllerRef.current?.setAllTapesRevealed(reveal),
    []
  );
  const handleToggleActiveBookmark = useCallback(() => {
    const id = activeTabRef.current?.activePageId;
    if (id) handleToggleBookmark(id);
  }, [handleToggleBookmark]);
  const handleZoomIn = useCallback(() => {
    const curZoom = activeTabRef.current?.zoom ?? 1;
    applyAnchoredZoom(Math.min(MAX_ZOOM, Number((curZoom + 0.25).toFixed(2))));
  }, [applyAnchoredZoom]);
  const handleZoomOut = useCallback(() => {
    const curZoom = activeTabRef.current?.zoom ?? 1;
    applyAnchoredZoom(Math.max(MIN_ZOOM, Number((curZoom - 0.25).toFixed(2))));
  }, [applyAnchoredZoom]);
  const handleFitWidth = useCallback(() => applyAnchoredZoom(1), [applyAnchoredZoom]);
  const handleToggleRuler = useCallback(() => {
    setRuler((prev) => ({
      ...prev,
      visible: !prev.visible,
      x: effectivePageWidth * 0.5,
      y: Math.min(effectivePageHeight * 0.48, Math.max(120, prev.y)),
    }));
  }, [effectivePageHeight, effectivePageWidth]);
  const handleToggleReadOnly = useCallback(() => {
    setReadOnly((v) => !v);
    setEditingTextId(null);
  }, []);
  const handleInsertImageClick = useCallback(() => imageInputRef.current?.click(), []);
  const handleToggleSearch = useCallback(() => {
    setSearchOpen((v) => !v);
  }, []);

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#EAECEF] text-neutral-900">
      {/* Hidden PDF File Picker (shared by Home & Editor) */}
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        onChange={(e) => {
          setViewMode('editor');
          void handleImportFileChange(e);
        }}
        className="hidden"
        aria-label="Choose PDF file"
      />

      {/* Hidden Image Picker for GoodNotes Elements Photo Insertion */}
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={handleInsertImageChange}
        className="hidden"
        aria-label="Choose image to insert"
      />

      {/* GoodNotes Home Library View (lazy-loaded on demand) */}
      {viewMode === 'home' && (
        <Suspense fallback={null}>
          <GoodNotesHome
            library={library}
            openTabs={tabSummaries}
            prefs={prefs}
            onOpenItem={handleOpenLibraryItem}
            onOpenExistingTab={(tabId) => {
              setActiveTabId(tabId);
              setViewMode('editor');
            }}
            onCreateNotebook={({ title, template, coverColor, folderId }) =>
              openNotebookInTab({
                title,
                template,
                coverColor,
                folderId,
                addToLibrary: true,
              })
            }
            onImportPdf={handleImportPdfNewTabClick}
            onCreateFolder={(name) =>
              updateLibrary((prev) => ({
                ...prev,
                folders: [
                  ...prev.folders,
                  {
                    id: `folder-${Date.now()}`,
                    name,
                    color: COVER_PALETTE[prev.folders.length % COVER_PALETTE.length].hex,
                    createdAt: Date.now(),
                  },
                ],
              }))
            }
            onToggleFavorite={(itemId) =>
              updateLibrary((prev) => toggleFavoriteInLibrary(prev, itemId))
            }
            onMoveToTrash={(itemId) =>
              updateLibrary((prev) => moveItemToTrashInLibrary(prev, itemId))
            }
            onRestoreFromTrash={(itemId) =>
              updateLibrary((prev) => restoreItemFromTrashInLibrary(prev, itemId))
            }
            onEmptyTrash={() => updateLibrary((prev) => emptyTrashInLibrary(prev))}
            onOpenSettings={handleOpenSettings}
            cloud={cloud}
            onOpenCloudStorage={handleOpenCloudStorage}
          />
        </Suspense>
      )}

      {/* Active Document Editor View (stays mounted while browsing Home so zero strokes/GPU state lost!) */}
      <div
        className={`${viewMode === 'home' ? 'hidden' : 'flex'} h-full w-full flex-col bg-[#EAECEF] text-neutral-900 overflow-hidden`}
      >
        {/* Strictly 2-Row Unified GoodNotes Header */}
        <GoodNotesToolbar
          tabs={tabSummaries}
          activeTabId={activeTab?.id ?? ''}
          onSelectTab={setActiveTabId}
          onCloseTab={handleCloseTab}
          onCreateNotebookTab={handleCreateNotebookTab}
          onImportPdfInNewTab={handleImportPdfNewTabClick}
          onOpenFilesPopup={handleOpenFilesPopup}
          onGoHome={handleGoHome}
          prefs={prefs}
          onOpenSettings={handleOpenSettings}
          headerStatusRef={headerStatusRef}
          sidebarOpen={sidebarOpen}
          onToggleSidebar={handleToggleSidebar}
          settings={settings}
          onUpdateSettings={handleUpdateSettings}
          canUndo={canUndo}
          canRedo={canRedo}
          hasAnnotations={hasAnnotations}
          tapeTotal={tapeTotal}
          tapeRevealed={tapeRevealed}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onClearPage={handleClearPage}
          onToggleAllTapes={handleToggleAllTapes}
          isBookmarked={Boolean(activePage?.bookmarked)}
          onToggleBookmark={handleToggleActiveBookmark}
          onRotatePage={handleRotateActivePage}
          zoom={zoom}
          onZoomIn={handleZoomIn}
          onZoomOut={handleZoomOut}
          onFitWidth={handleFitWidth}
          zoomWindowOpen={zoomWindowOpen}
          onToggleZoomWindow={handleToggleZoomWindow}
          rulerVisible={ruler.visible}
          onToggleRuler={handleToggleRuler}
          readOnly={readOnly}
          onToggleReadOnly={handleToggleReadOnly}
          onInsertImageClick={handleInsertImageClick}
          searchOpen={searchOpen}
          onToggleSearch={handleToggleSearch}
          onImportPdfClick={handleImportPdfReplaceClick}
          onExportPdf={handleExportPdf}
          onExportPng={handleExportPng}
          isExporting={isExporting}
          cloud={cloud}
          onOpenCloudStorage={handleOpenCloudStorage}
        />

        {/* Main Split Workspace: Collapsible Thumbnails Rail + PDF Canvas Stage */}
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          <PageSidebar
            open={sidebarOpen}
            onClose={handleCloseSidebar}
            pages={pages}
            activePageId={activePageId}
            thumbnails={thumbnails}
            annotatedPageIds={annotatedPageIds}
            onSelectPage={handleSelectPage}
            onInsertPage={handleInsertPage}
            onDuplicatePage={handleDuplicatePage}
            onDeletePage={handleDeletePage}
            onMovePage={handleMovePage}
            onChangeScratchpadTemplate={handleChangeScratchpadTemplate}
            onToggleBookmark={handleToggleBookmark}
          />

          {/* Scrollable / Pannable Desk Viewport + Optional Docked Zoom Window */}
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            {/* Timer Pen Live Auto-Erase Countdown Chip (direct DOM text ref = ZERO React renders while ticking!) */}
            {timerChipVisible && (
              <div
                data-testid="timer-pen-status"
                className="absolute left-1/2 top-2.5 z-30 flex -translate-x-1/2 items-center gap-2 rounded-full border border-violet-200 bg-white/95 px-3 py-1 text-xs font-medium text-violet-900 shadow-md backdrop-blur-xs"
              >
                <Hourglass className="h-3.5 w-3.5 text-violet-600 shrink-0" aria-hidden="true" />
                <span
                  ref={timerCountdownRef}
                  className="font-mono tabular-nums whitespace-nowrap"
                >
                  {timerCountdownTextRef.current || 'Writing…'}
                </span>
                <button
                  type="button"
                  data-testid="timer-pen-keep-btn"
                  onClick={() => {
                    const saved = controllerRef.current?.keepTimerStrokes() ?? 0;
                    if (saved > 0) showToast(`Saved ${saved} stroke${saved > 1 ? 's' : ''} as permanent ink`);
                  }}
                  className="inline-flex items-center gap-1 rounded-full bg-violet-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-violet-700 transition-colors"
                >
                  <Check className="h-3 w-3" aria-hidden="true" />
                  <span>Keep</span>
                </button>
                <button
                  type="button"
                  data-testid="timer-pen-clear-btn"
                  onClick={() => controllerRef.current?.clearTimerStrokes()}
                  aria-label="Erase timer ink now"
                  className="inline-flex h-5 w-5 items-center justify-center rounded-full text-violet-500 hover:bg-violet-100 hover:text-violet-900"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
            )}

            {/* Brief Non-Blocking Gesture Feedback Toast (Double-Tap Undo / Two-Finger Undo / Keep Ink) */}
            {gestureToast && (
              <div
                role="status"
                aria-live="polite"
                data-testid="gesture-toast"
                className="pointer-events-none absolute left-1/2 top-12 z-30 -translate-x-1/2 rounded-full bg-neutral-900/90 px-3.5 py-1 text-xs font-medium text-white shadow-md backdrop-blur-xs"
              >
                {gestureToast}
              </div>
            )}

            {/* Horizontal Book-Flip Margin Arrows (shown when Horizontal Scroll is chosen in Profile Settings) */}
            {prefs.scrollDirection === 'horizontal' && pages.length > 1 && (
              <>
                <button
                  type="button"
                  data-testid="horizontal-prev-btn"
                  onClick={handlePrevPage}
                  disabled={activePageIndex <= 0}
                  aria-label="Previous page (horizontal)"
                  className="absolute left-1.5 sm:left-3 top-1/2 z-20 -translate-y-1/2 inline-flex h-9 w-9 sm:h-11 sm:w-11 items-center justify-center rounded-full border border-neutral-200/90 bg-white/88 text-neutral-700 shadow-md backdrop-blur-xs hover:bg-white hover:text-neutral-950 disabled:opacity-25 transition-all"
                >
                  <ChevronLeft className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  data-testid="horizontal-next-btn"
                  onClick={handleNextPage}
                  disabled={activePageIndex >= pages.length - 1}
                  aria-label="Next page (horizontal)"
                  className="absolute right-1.5 sm:right-3 top-1/2 z-20 -translate-y-1/2 inline-flex h-9 w-9 sm:h-11 sm:w-11 items-center justify-center rounded-full border border-neutral-200/90 bg-white/88 text-neutral-700 shadow-md backdrop-blur-xs hover:bg-white hover:text-neutral-950 disabled:opacity-25 transition-all"
                >
                  <ChevronRight className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
                </button>
              </>
            )}

          {/* Non-blocking Floating PDF Text Search Bar (lazy-loaded on demand) */}
          {searchOpen && (
            <Suspense fallback={null}>
              <PdfSearchBar
                searchInputRef={searchInputRef}
                searchQuery={searchQuery}
                onChangeQuery={setSearchQuery}
                isSearching={isSearching}
                matchCount={searchMatches.length}
                searchCursor={searchCursor}
                onJumpMatch={jumpToSearchMatch}
                onClose={() => setSearchOpen(false)}
              />
            </Suspense>
          )}

          <main
            ref={viewportRef}
            data-testid="desk-viewport"
            data-scroll-direction={prefs.scrollDirection}
            data-zoom={zoom.toFixed(2)}
            className={`relative flex-1 overflow-auto overscroll-contain touch-none px-2.5 py-2.5 sm:px-6 sm:py-3 transition-colors duration-200 ${deskBgClass}`}
          >
            {pdfError && (
              <div
                role="alert"
                className="mx-auto mb-3 max-w-lg rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700"
              >
                {pdfError}
              </div>
            )}

            {/* Centered Continuous GoodNotes Document Stack (w-max min-w-full guarantees zero left-edge clipping when zoomed!) */}
            <div className="flex min-h-full w-max min-w-full items-start justify-center pb-16">
              <div
                ref={pageStackRef}
                data-testid="continuous-page-stack"
                data-page-gap={GOODNOTES_PAGE_GAP_PX}
                data-page-theme={settings.pageTheme}
                className={`relative isolate flex flex-col items-center transition-[filter] duration-200 ${pageThemeFilterClass}`}
                style={{
                  gap: isVerticalContinuous ? `${GOODNOTES_PAGE_GAP_PX}px` : undefined,
                  width: `${Math.max(displayWidth, isVerticalContinuous ? stackLayout.maxWidth : displayWidth)}px`,
                  minHeight: `${isVerticalContinuous ? Math.max(displayHeight, stackLayout.totalHeight) : displayHeight}px`,
                }}
              >
                {/* Background Page Sheets: All pages stacked vertically (10px GoodNotes gap), or active sheet in horizontal mode */}
                {(isVerticalContinuous
                  ? stackLayout.items
                  : activePageLayout
                    ? [activePageLayout]
                    : []
                ).map((item) => {
                  const pageObj = pages[item.index];
                  if (!pageObj) return null;
                  return (
                    <ContinuousPageTile
                      key={pageObj.id}
                      page={pageObj}
                      pageIndex={item.index}
                      isActive={pageObj.id === activePage?.id}
                      isNearActive={Math.abs(item.index - activePageIndex) <= 2}
                      effectiveWidth={item.effectiveWidth}
                      effectiveHeight={item.effectiveHeight}
                      displayWidth={item.displayWidth}
                      displayHeight={item.displayHeight}
                      loadedPdf={activeLoadedPdf}
                      store={activeStore}
                      inkVersion={pageInkVersions[pageObj.id] ?? 0}
                      onRegisterPdfCanvas={handleRegisterPdfCanvas}
                      onActivatePage={handleActivatePageFromTile}
                      onPdfRendered={handlePdfTileRendered}
                    />
                  );
                })}

                {/* Persistent Interactive Annotation Stage (NEVER unmounts across page transitions = zero writing lag!) */}
                <div
                  ref={pageSheetRef}
                  data-testid="page-sheet"
                  data-page-theme={settings.pageTheme}
                  className={`absolute z-10 ${pages.length === 0 ? 'bg-white shadow-[0_1px_10px_rgba(15,23,42,0.08)] ring-1 ring-black/8' : 'bg-transparent'}`}
                  style={{
                    top: `${activeStageTop}px`,
                    left: `${activeStageLeft}px`,
                    width: `${displayWidth}px`,
                    height: `${displayHeight}px`,
                  }}
                >
                  {/* Layer 2: Committed Ink & Highlighter Layer (multiply blends cleanly with active PDF tile underneath!) */}
                  <canvas
                    ref={inkCanvasRef}
                    data-testid="ink-canvas"
                    className="pointer-events-none absolute inset-0 block h-full w-full mix-blend-multiply"
                  />

                  {/* Layer 3: Interactive Pointer Capture, Study Tape Cover & Transient Overlay Canvas */}
                  <canvas
                    ref={overlayCanvasRef}
                    data-testid="writing-canvas"
                    aria-label="PDF annotation writing canvas"
                    tabIndex={0}
                    className="writing-surface absolute inset-0 block h-full w-full outline-none"
                  />

                  {/* Layer 4: Draggable & Resizable GoodNotes Elements (Stamps, Diagrams & Photos) */}
                  {activePage && (
                  <ElementOverlayLayer
                    elements={elements}
                    pageWidth={effectivePageWidth}
                    pageHeight={effectivePageHeight}
                    displayWidth={displayWidth}
                    displayHeight={displayHeight}
                    interactive={!readOnly && (settings.tool === 'element' || settings.tool === 'lasso')}
                    onUpdate={handleUpdateElement}
                    onDelete={handleDeleteElement}
                  />
                )}

                {/* Layer 5: Editable Text Box & Collapsible Sticky Note Annotations */}
                {activePage && (
                  <TextOverlayLayer
                    texts={texts}
                    activeTool={readOnly ? 'pan' : settings.tool}
                    editingTextId={readOnly ? null : editingTextId}
                    pageWidth={effectivePageWidth}
                    pageHeight={effectivePageHeight}
                    displayWidth={displayWidth}
                    displayHeight={displayHeight}
                    onStartEdit={setEditingTextId}
                    onUpdateText={handleUpdateText}
                    onDeleteText={handleDeleteText}
                  />
                )}

                {/* Layer 6: Interactive Rotatable Drafting Ruler (lazy-loaded only when toggled on) */}
                {activePage && ruler.visible && (
                  <Suspense fallback={null}>
                    <RulerOverlay
                      ruler={ruler}
                      pageWidth={effectivePageWidth}
                      pageHeight={effectivePageHeight}
                      displayWidth={displayWidth}
                      displayHeight={displayHeight}
                      readOnly={readOnly}
                      onChange={setRuler}
                      onClose={() => setRuler((prev) => ({ ...prev, visible: false }))}
                    />
                  </Suspense>
                )}

                {/* Floating Lasso Action Bar (lazy-loaded only when a lasso selection exists) */}
                {lassoSelection && activePage && !readOnly && (
                  <Suspense fallback={null}>
                    <LassoActionBar
                      bounds={lassoSelection.bounds}
                      effectivePageWidth={effectivePageWidth}
                      effectivePageHeight={effectivePageHeight}
                      displayWidth={displayWidth}
                      displayHeight={displayHeight}
                      onRecolor={(hex) => controllerRef.current?.recolorLassoSelection(hex)}
                      onScale={(factor) => controllerRef.current?.scaleLassoSelection(factor)}
                      onDuplicate={() => controllerRef.current?.duplicateLassoSelection()}
                      onDelete={() => controllerRef.current?.deleteLassoSelection()}
                      onDeselect={() => controllerRef.current?.clearLassoSelection()}
                    />
                  </Suspense>
                )}

                {isLoadingPdf && (
                  <div className="absolute inset-0 flex items-center justify-center bg-white/80">
                    <span className="text-xs font-medium text-neutral-600">Loading PDF…</span>
                  </div>
                )}
              </div>
              </div>
            </div>
          </main>

          {/* GoodNotes Docked Magnified Zoom Writing Window (lazy-loaded on demand) */}
          {zoomWindowOpen && !readOnly && activePage && (
            <Suspense fallback={null}>
              <ZoomWindowPanel
                pdfCanvasRef={pdfCanvasRef}
                store={activeStore}
                pageWidth={effectivePageWidth}
                pageHeight={effectivePageHeight}
                zoomRect={zoomTargetRect}
                magnification={zoomWindowMag}
                settings={settings}
                renderVersion={zoomRenderVersion}
                onAdvance={handleAdvanceZoomWindow}
                onChangeMagnification={handleChangeZoomWindowMag}
                onAnnotationMutated={() => controllerRef.current?.notifyExternalMutation()}
                onClose={() => setZoomWindowOpen(false)}
              />
            </Suspense>
          )}
        </div>
      </div>

      {/* Collapsible Performance / Diagnostics Strip (lazy-loaded only when enabled in Settings) */}
      {showDiagnostics && (
        <Suspense fallback={null}>
          <DiagnosticsStrip
            diagStrokesRef={diagStrokesRef}
            diagPointsRef={diagPointsRef}
            diagStatusRef={diagStatusRef}
            diagInputRef={diagInputRef}
            diagResolutionRef={diagResolutionRef}
          />
        </Suspense>
      )}
      </div>

      {/* Compact "Small Home" Files Picker Popup (lazy-loaded on demand) */}
      {quickHomeOpen && (
        <Suspense fallback={null}>
          <QuickHomePopup
            open={quickHomeOpen}
            onClose={() => setQuickHomeOpen(false)}
            library={library}
            openTabs={tabSummaries}
            onOpenItem={(item) => {
              setQuickHomeOpen(false);
              void handleOpenLibraryItem(item);
            }}
            onImportPdf={() => {
              setQuickHomeOpen(false);
              importTargetRef.current = 'new-tab';
              fileInputRef.current?.click();
            }}
            onOpenFullHome={() => {
              setQuickHomeOpen(false);
              setViewMode('home');
            }}
          />
        </Suspense>
      )}

      {/* GoodNotes Profile & Settings Modal (lazy-loaded on demand) */}
      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsModal
            open={settingsOpen}
            onClose={() => setSettingsOpen(false)}
            prefs={prefs}
            onUpdatePrefs={handleUpdatePrefs}
            openTabCount={tabs.length}
            libraryCount={library.items.filter((i) => !i.trashed).length}
            cloud={cloud}
            onOpenCloudStorage={handleOpenCloudStorage}
          />
        </Suspense>
      )}

      {/* Google Drive Cloud Storage & Offline Sync Modal (lazy-loaded on demand) */}
      {cloudModalOpen && (
        <Suspense fallback={null}>
          <CloudStorageModal
            open={cloudModalOpen}
            onClose={() => setCloudModalOpen(false)}
            cloud={cloud}
            activeDocKey={activeTab?.storageKey}
            activeDocName={activeTab?.name}
            onOpenCloudFile={handleOpenCloudFile}
            onToast={showToast}
          />
        </Suspense>
      )}
    </div>
  );
}
