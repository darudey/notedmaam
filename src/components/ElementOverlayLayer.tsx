import React, { memo, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { ElementAnnotation, ElementKind } from '../pad/types';

interface ElementOverlayLayerProps {
  elements: readonly ElementAnnotation[];
  pageWidth: number;
  pageHeight: number;
  displayWidth: number;
  displayHeight: number;
  interactive: boolean;
  onUpdate: (id: number, patch: Partial<Omit<ElementAnnotation, 'id' | 'kind'>>) => void;
  onDelete: (id: number) => void;
}

export function renderElementSvg(kind: Exclude<ElementKind, 'image'>, color: string): React.ReactNode {
  switch (kind) {
    case 'stamp-check':
      return (
        <svg viewBox="0 0 100 100" className="h-full w-full overflow-visible">
          <circle cx="50" cy="50" r="44" fill={color} fillOpacity="0.12" stroke={color} strokeWidth="5" />
          <path
            d="M31 51 L45 65 L71 36"
            fill="none"
            stroke={color}
            strokeWidth="6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'stamp-star':
      return (
        <svg viewBox="0 0 100 100" className="h-full w-full overflow-visible">
          <polygon
            points="50,8 62,36 93,38 69,57 77,88 50,71 23,88 31,57 7,38 38,36"
            fill={color}
            fillOpacity="0.2"
            stroke={color}
            strokeWidth="4.5"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'stamp-alert':
      return (
        <svg viewBox="0 0 100 100" className="h-full w-full overflow-visible">
          <polygon
            points="50,10 90,88 10,88"
            fill={color}
            fillOpacity="0.14"
            stroke={color}
            strokeWidth="5"
            strokeLinejoin="round"
          />
          <line x1="50" y1="36" x2="50" y2="63" stroke={color} strokeWidth="6" strokeLinecap="round" />
          <circle cx="50" cy="76" r="4" fill={color} />
        </svg>
      );
    case 'stamp-question':
      return (
        <svg viewBox="0 0 100 100" className="h-full w-full overflow-visible">
          <circle cx="50" cy="50" r="44" fill={color} fillOpacity="0.12" stroke={color} strokeWidth="5" />
          <text
            x="50"
            y="66"
            textAnchor="middle"
            fill={color}
            fontSize="54"
            fontWeight="700"
            fontFamily="system-ui, sans-serif"
          >
            ?
          </text>
        </svg>
      );
    case 'diagram-axes':
      return (
        <svg viewBox="0 0 180 180" className="h-full w-full overflow-visible">
          <line x1="12" y1="90" x2="168" y2="90" stroke={color} strokeWidth="2.4" strokeLinecap="round" />
          <path d="M160 85 L168 90 L160 95" fill="none" stroke={color} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          <line x1="90" y1="168" x2="90" y2="12" stroke={color} strokeWidth="2.4" strokeLinecap="round" />
          <path d="M85 20 L90 12 L95 20" fill="none" stroke={color} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          {[35, 62, 118, 145].map((pos) => (
            <React.Fragment key={pos}>
              <line x1={pos} y1="86" x2={pos} y2="94" stroke={color} strokeWidth="1.5" />
              <line x1="86" y1={pos} x2="94" y2={pos} stroke={color} strokeWidth="1.5" />
            </React.Fragment>
          ))}
          <text x="160" y="79" fill={color} fontSize="14" fontWeight="700">x</text>
          <text x="100" y="24" fill={color} fontSize="14" fontWeight="700">y</text>
        </svg>
      );
    case 'diagram-triangle':
      return (
        <svg viewBox="0 0 160 130" className="h-full w-full overflow-visible">
          <polygon
            points="22,20 22,110 138,110"
            fill={color}
            fillOpacity="0.06"
            stroke={color}
            strokeWidth="2.6"
            strokeLinejoin="round"
          />
          <polyline points="22,94 38,94 38,110" fill="none" stroke={color} strokeWidth="1.8" />
          <text x="74" y="125" fill={color} fontSize="12" fontWeight="600">b</text>
          <text x="8" y="70" fill={color} fontSize="12" fontWeight="600">a</text>
          <text x="86" y="58" fill={color} fontSize="12" fontWeight="600">c</text>
        </svg>
      );
    case 'diagram-numberline':
      return (
        <svg viewBox="0 0 240 60" className="h-full w-full overflow-visible">
          <line x1="12" y1="28" x2="228" y2="28" stroke={color} strokeWidth="2.4" strokeLinecap="round" />
          <path d="M20 23 L12 28 L20 33" fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M220 23 L228 28 L220 33" fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          {[-3, -2, -1, 0, 1, 2, 3].map((val, idx) => {
            const tx = 30 + (idx * 180) / 6;
            return (
              <React.Fragment key={val}>
                <line x1={tx} y1="22" x2={tx} y2="34" stroke={color} strokeWidth="1.8" />
                <text x={tx} y="50" textAnchor="middle" fill={color} fontSize="12" fontWeight="600">
                  {val}
                </text>
              </React.Fragment>
            );
          })}
        </svg>
      );
  }
}

export const ElementOverlayLayer = memo<ElementOverlayLayerProps>(({
  elements,
  pageWidth,
  pageHeight,
  displayWidth,
  displayHeight,
  interactive,
  onUpdate,
  onDelete,
}) => {
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [liveDrag, setLiveDrag] = useState<{
    id: number;
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);

  const actionRef = useRef<{
    mode: 'move' | 'resize';
    id: number;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    orig: ElementAnnotation;
  } | null>(null);
  const liveDragRef = useRef<{
    id: number;
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);

  if (elements.length === 0) {
    return null;
  }

  const scaleX = displayWidth / Math.max(1, pageWidth);
  const scaleY = displayHeight / Math.max(1, pageHeight);

  const startDrag = (
    e: React.PointerEvent,
    el: ElementAnnotation,
    mode: 'move' | 'resize'
  ) => {
    if (!interactive || actionRef.current !== null) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    setSelectedId(el.id);
    actionRef.current = {
      mode,
      id: el.id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      orig: el,
    };
    const initial = { id: el.id, x: el.x, y: el.y, width: el.width, height: el.height };
    liveDragRef.current = initial;
    setLiveDrag(initial);
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events
    }
  };

  const handleMove = (e: React.PointerEvent) => {
    const act = actionRef.current;
    if (!act || e.pointerId !== act.pointerId) return;
    e.stopPropagation();
    e.preventDefault();
    const dx = (e.clientX - act.startClientX) / Math.max(0.05, scaleX);
    const dy = (e.clientY - act.startClientY) / Math.max(0.05, scaleY);

    if (act.mode === 'move') {
      const nextX = Math.max(0, Math.min(pageWidth - act.orig.width, act.orig.x + dx));
      const nextY = Math.max(0, Math.min(pageHeight - act.orig.height, act.orig.y + dy));
      const next = {
        id: act.id,
        x: nextX,
        y: nextY,
        width: act.orig.width,
        height: act.orig.height,
      };
      liveDragRef.current = next;
      setLiveDrag(next);
    } else {
      const nextW = Math.max(32, Math.min(pageWidth - act.orig.x, act.orig.width + dx));
      const nextH = Math.max(32, Math.min(pageHeight - act.orig.y, act.orig.height + dy));
      const next = {
        id: act.id,
        x: act.orig.x,
        y: act.orig.y,
        width: nextW,
        height: nextH,
      };
      liveDragRef.current = next;
      setLiveDrag(next);
    }
  };

  const handleUp = (e: React.PointerEvent) => {
    const act = actionRef.current;
    if (!act || e.pointerId !== act.pointerId) return;
    e.stopPropagation();
    actionRef.current = null;
    try {
      if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) {
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
    const latest = liveDragRef.current;
    liveDragRef.current = null;
    if (latest && latest.id === act.id) {
      onUpdate(act.id, {
        x: latest.x,
        y: latest.y,
        width: latest.width,
        height: latest.height,
      });
    }
    setLiveDrag(null);
  };

  return (
    <div className="pointer-events-none absolute inset-0 z-15">
      {elements.map((el) => {
        const frame = liveDrag && liveDrag.id === el.id ? liveDrag : el;
        const isSelected = interactive && selectedId === el.id;

        return (
          <div
            key={el.id}
            data-testid={`element-item-${el.id}`}
            data-element-kind={el.kind}
            data-interactive-overlay={interactive ? 'true' : undefined}
            onPointerDown={(e) => startDrag(e, el, 'move')}
            onPointerMove={handleMove}
            onPointerUp={handleUp}
            onPointerCancel={handleUp}
            onLostPointerCapture={handleUp}
            style={{
              left: `${frame.x * scaleX}px`,
              top: `${frame.y * scaleY}px`,
              width: `${frame.width * scaleX}px`,
              height: `${frame.height * scaleY}px`,
              touchAction: 'none',
            }}
            className={`absolute select-none ${
              interactive ? 'pointer-events-auto cursor-move' : 'pointer-events-none'
            } ${isSelected ? 'rounded border border-dashed border-blue-500 bg-blue-500/[0.04]' : ''}`}
          >
            {el.kind === 'image' && el.imageDataUrl ? (
              <img
                src={el.imageDataUrl}
                alt="Inserted figure"
                draggable={false}
                className="h-full w-full rounded object-contain pointer-events-none"
              />
            ) : el.kind !== 'image' ? (
              <div className="h-full w-full pointer-events-none">
                {renderElementSvg(el.kind, el.color)}
              </div>
            ) : null}

            {interactive && (
              <>
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onDelete(el.id);
                  }}
                  title="Delete element"
                  className={`absolute -right-2.5 -top-2.5 flex h-5 w-5 items-center justify-center rounded-full bg-white text-neutral-600 shadow-sm ring-1 ring-black/15 hover:bg-red-50 hover:text-red-600 transition-opacity ${
                    isSelected ? 'opacity-100' : 'opacity-0 hover:opacity-100'
                  }`}
                >
                  <Trash2 className="h-3 w-3" />
                </button>
                <div
                  data-interactive-overlay="true"
                  onPointerDown={(e) => startDrag(e, el, 'resize')}
                  onPointerMove={handleMove}
                  onPointerUp={handleUp}
                  onPointerCancel={handleUp}
                  onLostPointerCapture={handleUp}
                  style={{ touchAction: 'none' }}
                  title="Drag to resize"
                  className={`absolute -bottom-1.5 -right-1.5 h-3.5 w-3.5 rounded-full border-2 border-white bg-blue-600 shadow-xs cursor-nwse-resize transition-opacity ${
                    isSelected ? 'opacity-100' : 'opacity-0'
                  }`}
                />
              </>
            )}
          </div>
        );
      })}
    </div>
  );
});
