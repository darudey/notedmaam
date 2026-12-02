import { memo, type RefObject } from 'react';

export interface DiagnosticsStripProps {
  diagStrokesRef: RefObject<HTMLSpanElement | null>;
  diagPointsRef: RefObject<HTMLSpanElement | null>;
  diagStatusRef: RefObject<HTMLSpanElement | null>;
  diagInputRef: RefObject<HTMLSpanElement | null>;
  diagResolutionRef: RefObject<HTMLSpanElement | null>;
}

export const DiagnosticsStrip = memo(function DiagnosticsStrip({
  diagStrokesRef,
  diagPointsRef,
  diagStatusRef,
  diagInputRef,
  diagResolutionRef,
}: DiagnosticsStripProps) {
  return (
    <section
      aria-label="Testing diagnostics"
      data-testid="testing-panel"
      className="shrink-0 border-t border-neutral-200 bg-neutral-50 px-4 py-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom))]"
    >
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-neutral-600">
        <div className="flex items-center gap-1.5 whitespace-nowrap">
          <span className="text-neutral-500">Strokes:</span>
          <span
            ref={diagStrokesRef}
            data-testid="metric-strokes"
            className="font-mono font-medium text-neutral-900 tabular-nums"
          >
            0
          </span>
        </div>
        <div className="flex items-center gap-1.5 whitespace-nowrap">
          <span className="text-neutral-500">Points:</span>
          <span
            ref={diagPointsRef}
            data-testid="metric-points"
            className="font-mono font-medium text-neutral-900 tabular-nums"
          >
            0
          </span>
        </div>
        <div className="flex items-center gap-1.5 whitespace-nowrap">
          <span className="text-neutral-500">Status:</span>
          <span
            ref={diagStatusRef}
            data-testid="metric-status"
            className="font-mono font-medium text-neutral-900"
          >
            Ready
          </span>
        </div>
        <div className="flex items-center gap-1.5 whitespace-nowrap">
          <span className="text-neutral-500">Input:</span>
          <span
            ref={diagInputRef}
            data-testid="metric-input"
            className="font-mono font-medium text-neutral-900"
          >
            --
          </span>
        </div>
        <div className="flex items-center gap-1.5 whitespace-nowrap">
          <span className="text-neutral-500">Canvas:</span>
          <span
            ref={diagResolutionRef}
            data-testid="metric-resolution"
            className="font-mono font-medium text-neutral-900 tabular-nums"
          >
            --
          </span>
        </div>
      </div>
    </section>
  );
});
