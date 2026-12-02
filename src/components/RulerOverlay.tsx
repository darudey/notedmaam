import React, { useRef } from 'react';
import { RotateCw, X } from 'lucide-react';
import type { RulerState } from '../pad/types';

interface RulerOverlayProps {
  ruler: RulerState;
  pageWidth: number;
  pageHeight: number;
  displayWidth: number;
  displayHeight: number;
  readOnly: boolean;
  onChange: (next: RulerState) => void;
  onClose: () => void;
}

const SNAP_ANGLES = [0, 30, 45, 90] as const;

export const RulerOverlay: React.FC<RulerOverlayProps> = ({
  ruler,
  pageWidth,
  pageHeight,
  displayWidth,
  displayHeight,
  readOnly,
  onChange,
  onClose,
}) => {
  const dragModeRef = useRef<'move' | 'rotate' | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const startClientRef = useRef({ x: 0, y: 0 });
  const startRulerRef = useRef<RulerState>(ruler);
  const centerClientRef = useRef({ x: 0, y: 0 });
  const startAngleRef = useRef(0);
  const rulerElRef = useRef<HTMLDivElement | null>(null);

  if (!ruler.visible || readOnly) {
    return null;
  }

  const scaleX = displayWidth / Math.max(1, pageWidth);
  const scaleY = displayHeight / Math.max(1, pageHeight);
  const scale = (scaleX + scaleY) * 0.5;

  const pxLength = ruler.length * scale;
  const pxThickness = ruler.thickness * scale;
  const pxCenterX = ruler.x * scaleX;
  const pxCenterY = ruler.y * scaleY;

  const handleMoveDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    if (dragModeRef.current !== null) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    dragModeRef.current = 'move';
    activePointerIdRef.current = e.pointerId;
    startClientRef.current = { x: e.clientX, y: e.clientY };
    startRulerRef.current = ruler;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events
    }
  };

  const handleRotateDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (dragModeRef.current !== null) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const el = rulerElRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    centerClientRef.current = { x: cx, y: cy };
    startAngleRef.current = (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI;
    startRulerRef.current = ruler;
    dragModeRef.current = 'rotate';
    activePointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events
    }
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const mode = dragModeRef.current;
    if (!mode || e.pointerId !== activePointerIdRef.current) return;
    e.stopPropagation();
    e.preventDefault();

    if (mode === 'move') {
      const dxPage = (e.clientX - startClientRef.current.x) / Math.max(0.05, scaleX);
      const dyPage = (e.clientY - startClientRef.current.y) / Math.max(0.05, scaleY);
      const nextX = Math.max(20, Math.min(pageWidth - 20, startRulerRef.current.x + dxPage));
      const nextY = Math.max(20, Math.min(pageHeight - 20, startRulerRef.current.y + dyPage));
      onChange({ ...startRulerRef.current, x: nextX, y: nextY });
    } else if (mode === 'rotate') {
      const { x: cx, y: cy } = centerClientRef.current;
      const currAngle = (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI;
      let rawDeg = startRulerRef.current.angleDeg + (currAngle - startAngleRef.current);
      // Normalize to [-180, 180]
      while (rawDeg > 180) rawDeg -= 360;
      while (rawDeg < -180) rawDeg += 360;
      // Gentle magnetic detent at common 15° angles
      const nearest15 = Math.round(rawDeg / 15) * 15;
      const snappedDeg = Math.abs(rawDeg - nearest15) < 2.5 ? nearest15 : Math.round(rawDeg);
      onChange({ ...startRulerRef.current, angleDeg: snappedDeg });
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (!dragModeRef.current || e.pointerId !== activePointerIdRef.current) return;
    e.stopPropagation();
    dragModeRef.current = null;
    activePointerIdRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
  };

  // Generate tick marks along the top straightedge
  const tickCount = Math.floor(ruler.length / 8);
  const normalizedDisplayAngle = ((Math.round(ruler.angleDeg) % 360) + 360) % 360;
  const displayDeg = normalizedDisplayAngle > 180 ? normalizedDisplayAngle - 360 : normalizedDisplayAngle;

  return (
    <div
      ref={rulerElRef}
      data-testid="ruler-overlay"
      onPointerDown={handleMoveDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onLostPointerCapture={handlePointerUp}
      style={{
        left: `${pxCenterX}px`,
        top: `${pxCenterY}px`,
        width: `${pxLength}px`,
        height: `${pxThickness}px`,
        transform: `translate(-50%, -50%) rotate(${ruler.angleDeg}deg)`,
        touchAction: 'none',
      }}
      className="absolute z-25 select-none rounded-md border border-slate-900/20 bg-amber-50/85 shadow-[0_6px_18px_rgba(15,23,42,0.16)] backdrop-blur-[2px] cursor-grab active:cursor-grabbing"
    >
      {/* Magnetic top straightedge highlight */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[2.5px] rounded-t-md bg-blue-600/80" />

      {/* Precision millimeter/centimeter ticks along the top edge */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-3.5 overflow-hidden">
        {Array.from({ length: tickCount + 1 }, (_, i) => {
          const isMajor = i % 5 === 0;
          const leftPct = (i / Math.max(1, tickCount)) * 100;
          return (
            <span
              key={i}
              style={{ left: `${leftPct}%` }}
              className={`absolute top-0 w-px ${isMajor ? 'h-3 bg-slate-700/75' : 'h-1.5 bg-slate-500/50'}`}
            />
          );
        })}
      </div>

      {/* Controls bar inside lower portion of ruler */}
      <div className="absolute inset-x-1.5 bottom-1 flex items-center justify-between gap-1 text-[10px] font-semibold text-slate-700">
        <button
          type="button"
          onPointerDown={handleRotateDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onLostPointerCapture={handlePointerUp}
          title="Drag to rotate ruler"
          data-testid="ruler-rotate-handle"
          className="flex h-5 w-5 items-center justify-center rounded-full bg-white/90 text-slate-700 shadow-xs ring-1 ring-black/10 hover:bg-blue-50 hover:text-blue-700 cursor-ew-resize"
        >
          <RotateCw className="h-3 w-3" />
        </button>

        <div className="flex items-center gap-0.5">
          <span
            data-testid="ruler-angle-readout"
            className="mr-1 rounded bg-slate-900/85 px-1.5 py-0.5 font-mono text-[10px] text-white"
          >
            {displayDeg}°
          </span>
          {SNAP_ANGLES.map((deg) => (
            <button
              key={deg}
              type="button"
              data-testid={`ruler-snap-${deg}`}
              onClick={(e) => {
                e.stopPropagation();
                onChange({ ...ruler, angleDeg: deg });
              }}
              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                Math.abs(displayDeg) === deg
                  ? 'bg-blue-600 text-white'
                  : 'bg-white/80 text-slate-700 hover:bg-white'
              }`}
            >
              {deg}°
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          title="Hide Ruler"
          aria-label="Hide Ruler"
          className="flex h-5 w-5 items-center justify-center rounded-full bg-white/90 text-slate-600 ring-1 ring-black/10 hover:bg-red-50 hover:text-red-600"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
};
