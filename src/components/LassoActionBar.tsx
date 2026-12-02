import { memo } from 'react';
import { Copy, Minus, Plus, Trash2, X } from 'lucide-react';
import { PEN_COLORS, type BoundingBox } from '../pad/types';

export interface LassoActionBarProps {
  bounds: BoundingBox;
  effectivePageWidth: number;
  effectivePageHeight: number;
  displayWidth: number;
  displayHeight: number;
  onRecolor: (hex: string) => void;
  onScale: (factor: number) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onDeselect: () => void;
}

export const LassoActionBar = memo(function LassoActionBar({
  bounds,
  effectivePageWidth,
  effectivePageHeight,
  displayWidth,
  displayHeight,
  onRecolor,
  onScale,
  onDuplicate,
  onDelete,
  onDeselect,
}: LassoActionBarProps) {
  return (
    <div
      data-testid="lasso-actions"
      style={{
        left: `${Math.max(
          8,
          Math.min(displayWidth - 280, (bounds.minX / effectivePageWidth) * displayWidth)
        )}px`,
        top: `${Math.max(8, (bounds.minY / effectivePageHeight) * displayHeight - 46)}px`,
      }}
      className="absolute z-20 flex items-center gap-1 rounded-lg border border-neutral-200 bg-white/95 px-2 py-1 shadow-md backdrop-blur-xs"
    >
      {PEN_COLORS.slice(0, 4).map((c) => (
        <button
          key={c.hex}
          type="button"
          aria-label={`Recolor selection ${c.name}`}
          onClick={() => onRecolor(c.hex)}
          className="inline-flex h-6 w-6 items-center justify-center rounded-full hover:scale-110 transition-transform"
        >
          <span
            className="h-4 w-4 rounded-full border border-black/15"
            style={{ backgroundColor: c.hex }}
          />
        </button>
      ))}
      <div className="mx-0.5 h-4 w-px bg-neutral-200" aria-hidden="true" />
      <button
        type="button"
        aria-label="Shrink selection"
        title="Scale down"
        onClick={() => onScale(0.85)}
        className="inline-flex h-7 w-7 items-center justify-center rounded text-neutral-700 hover:bg-neutral-100"
      >
        <Minus className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        aria-label="Enlarge selection"
        title="Scale up"
        onClick={() => onScale(1.18)}
        className="inline-flex h-7 w-7 items-center justify-center rounded text-neutral-700 hover:bg-neutral-100"
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        aria-label="Duplicate selection"
        onClick={onDuplicate}
        className="inline-flex h-7 w-7 items-center justify-center rounded text-neutral-700 hover:bg-neutral-100"
      >
        <Copy className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        aria-label="Delete selection"
        onClick={onDelete}
        className="inline-flex h-7 w-7 items-center justify-center rounded text-red-600 hover:bg-red-50"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        aria-label="Deselect lasso"
        onClick={onDeselect}
        className="inline-flex h-7 w-7 items-center justify-center rounded text-neutral-500 hover:bg-neutral-100"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
});
