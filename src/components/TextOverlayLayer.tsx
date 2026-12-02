import { memo, useEffect, useRef, useState } from 'react';
import { GripVertical, Minimize2, StickyNote, X } from 'lucide-react';
import type { TextAnnotation, ToolType } from '../pad/types';

interface TextOverlayLayerProps {
  texts: readonly TextAnnotation[];
  activeTool: ToolType;
  editingTextId: number | null;
  pageWidth: number;
  pageHeight: number;
  displayWidth: number;
  displayHeight: number;
  onStartEdit: (id: number | null) => void;
  onUpdateText: (id: number, patch: Partial<Omit<TextAnnotation, 'id'>>) => void;
  onDeleteText: (id: number) => void;
}

export const TextOverlayLayer = memo(function TextOverlayLayer({
  texts,
  activeTool,
  editingTextId,
  pageWidth,
  pageHeight,
  displayWidth,
  displayHeight,
  onStartEdit,
  onUpdateText,
  onDeleteText,
}: TextOverlayLayerProps) {
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const dragOriginRef = useRef<{
    id: number;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (editingTextId !== null) {
      textareaRef.current?.focus();
    }
  }, [editingTextId]);

  if (texts.length === 0) {
    return null;
  }

  const scaleX = displayWidth / Math.max(1, pageWidth);
  const scaleY = displayHeight / Math.max(1, pageHeight);

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {texts.map((item) => {
        const isEditing = editingTextId === item.id;
        const isSticky = item.variant === 'sticky';
        const leftPx = item.x * scaleX;
        const topPx = item.y * scaleY;
        const fontPx = Math.max(10, item.fontSize * scaleX);
        const canInteract = activeTool === 'text' || isEditing || isSticky;

        // Minimized sticky note pin icon on the PDF margin (keeps PDF text completely visible!)
        if (isSticky && item.collapsed && !isEditing) {
          return (
            <button
              key={item.id}
              type="button"
              data-testid={`sticky-pin-${item.id}`}
              aria-label="Expand sticky note"
              title={item.text || 'Sticky note'}
              onClick={(e) => {
                e.stopPropagation();
                onUpdateText(item.id, { collapsed: false });
              }}
              style={{
                left: `${leftPx}px`,
                top: `${topPx}px`,
                backgroundColor: item.bgColor ?? '#FEF3C7',
              }}
              className="pointer-events-auto absolute inline-flex h-8 w-8 items-center justify-center rounded-lg border border-black/15 text-neutral-800 shadow-sm hover:scale-105 transition-transform"
            >
              <StickyNote className="h-4 w-4" aria-hidden="true" />
            </button>
          );
        }

        return (
          <div
            key={item.id}
            data-interactive-overlay={canInteract ? 'true' : undefined}
            style={{
              left: `${leftPx}px`,
              top: `${topPx}px`,
              maxWidth: `${Math.max(140, displayWidth - leftPx - 8)}px`,
            }}
            className={`absolute ${canInteract ? 'pointer-events-auto' : 'pointer-events-none'}`}
          >
            {isEditing ? (
              <div
                style={isSticky ? { backgroundColor: item.bgColor ?? '#FEF3C7' } : undefined}
                className={`flex flex-col rounded-lg border shadow-md ${
                  isSticky
                    ? 'border-amber-300/90 min-w-[180px]'
                    : 'border-blue-500 bg-white/95'
                }`}
              >
                <div className="flex items-center justify-between gap-1 border-b border-black/8 px-1.5 py-1">
                  <button
                    type="button"
                    aria-label="Drag text note"
                    style={{ touchAction: 'none' }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                      try {
                        e.currentTarget.setPointerCapture(e.pointerId);
                      } catch {
                        // Ignore synthetic events
                      }
                      setDraggingId(item.id);
                      dragOriginRef.current = {
                        id: item.id,
                        startClientX: e.clientX,
                        startClientY: e.clientY,
                        origX: item.x,
                        origY: item.y,
                      };
                    }}
                    onPointerMove={(e) => {
                      const drag = dragOriginRef.current;
                      if (!drag || drag.id !== item.id) return;
                      e.stopPropagation();
                      e.preventDefault();
                      const dx = (e.clientX - drag.startClientX) / scaleX;
                      const dy = (e.clientY - drag.startClientY) / scaleY;
                      onUpdateText(item.id, {
                        x: Math.max(0, Math.min(pageWidth - 40, drag.origX + dx)),
                        y: Math.max(0, Math.min(pageHeight - 24, drag.origY + dy)),
                      });
                    }}
                    onPointerUp={(e) => {
                      e.stopPropagation();
                      try {
                        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                          e.currentTarget.releasePointerCapture(e.pointerId);
                        }
                      } catch {
                        // Ignore
                      }
                      setDraggingId(null);
                      dragOriginRef.current = null;
                    }}
                    onPointerCancel={() => {
                      setDraggingId(null);
                      dragOriginRef.current = null;
                    }}
                    onLostPointerCapture={() => {
                      setDraggingId(null);
                      dragOriginRef.current = null;
                    }}
                    className="inline-flex items-center gap-1 cursor-grab text-[10px] font-medium text-neutral-500 hover:text-neutral-800"
                  >
                    <GripVertical className="h-3.5 w-3.5" />
                    <span>{isSticky ? 'Sticky note' : 'Text'}</span>
                  </button>

                  <div className="flex items-center gap-0.5">
                    {isSticky && (
                      <button
                        type="button"
                        aria-label="Collapse sticky note"
                        title="Pin to margin"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          onUpdateText(item.id, { collapsed: true });
                          onStartEdit(null);
                        }}
                        className="rounded p-0.5 text-neutral-500 hover:bg-black/5 hover:text-neutral-900"
                      >
                        <Minimize2 className="h-3 w-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label="Delete text note"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        onDeleteText(item.id);
                        onStartEdit(null);
                      }}
                      className="rounded p-0.5 text-neutral-500 hover:bg-red-50 hover:text-red-600"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <textarea
                  ref={textareaRef}
                  data-testid="text-annotation-input"
                  aria-label="Text annotation"
                  value={item.text}
                  rows={isSticky ? 3 : 2}
                  onChange={(e) => onUpdateText(item.id, { text: e.target.value })}
                  onBlur={() => {
                    if (draggingId === null) {
                      if (!item.text.trim()) {
                        onDeleteText(item.id);
                      }
                      onStartEdit(null);
                    }
                  }}
                  style={{
                    color: item.color,
                    fontSize: `${fontPx}px`,
                    lineHeight: 1.28,
                  }}
                  placeholder={isSticky ? 'Write sticky note…' : 'Type note…'}
                  className="min-w-[160px] resize bg-transparent px-2 py-1.5 font-sans outline-none"
                />
              </div>
            ) : isSticky ? (
              <div
                data-testid={`sticky-card-${item.id}`}
                style={{
                  backgroundColor: item.bgColor ?? '#FEF3C7',
                  color: item.color,
                }}
                className="group min-w-[140px] max-w-[230px] rounded-lg border border-black/12 shadow-sm"
              >
                <div className="flex items-center justify-between border-b border-black/8 px-2 py-0.5">
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
                    Note
                  </span>
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      aria-label="Collapse sticky note"
                      title="Collapse to pin"
                      onClick={(e) => {
                        e.stopPropagation();
                        onUpdateText(item.id, { collapsed: true });
                      }}
                      className="rounded p-0.5 text-neutral-500 hover:bg-black/8 hover:text-neutral-900"
                    >
                      <Minimize2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
                <div
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onStartEdit(item.id);
                  }}
                  style={{ fontSize: `${fontPx}px`, lineHeight: 1.28 }}
                  className="cursor-pointer whitespace-pre-wrap px-2 py-1.5"
                >
                  {item.text}
                </div>
              </div>
            ) : (
              <div
                onPointerDown={(e) => {
                  if (activeTool === 'text') {
                    e.stopPropagation();
                  }
                }}
                onClick={(e) => {
                  if (activeTool === 'text') {
                    e.stopPropagation();
                    onStartEdit(item.id);
                  }
                }}
                style={{
                  color: item.color,
                  fontSize: `${fontPx}px`,
                  lineHeight: 1.25,
                }}
                className={`whitespace-pre-wrap rounded px-1 py-0.5 ${
                  activeTool === 'text'
                    ? 'cursor-pointer hover:ring-1 hover:ring-blue-400/70'
                    : ''
                }`}
              >
                {item.text}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
});
