import React, { useEffect } from 'react';
import { AlertTriangle, X } from 'lucide-react';

export interface DriveConfirmRequest {
  title: string;
  description: string;
  details?: string[];
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => void | Promise<void>;
}

interface DriveConfirmDialogProps {
  request: DriveConfirmRequest | null;
  busy?: boolean;
  onCancel: () => void;
}

/**
 * Explicit user confirmation dialog required before any mutating or destructive Google Drive operation.
 */
export const DriveConfirmDialog: React.FC<DriveConfirmDialogProps> = ({
  request,
  busy = false,
  onCancel,
}) => {
  useEffect(() => {
    if (!request) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [request, busy, onCancel]);

  if (!request) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="drive-confirm-title"
      aria-describedby="drive-confirm-desc"
      data-testid="drive-confirm-dialog"
      onClick={() => !busy && onCancel()}
    >
      <div
        className="w-full max-w-md overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-neutral-100 px-5 py-4">
          <div className="flex items-start gap-3">
            <span
              className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                request.destructive
                  ? 'bg-red-50 text-red-600'
                  : 'bg-amber-50 text-amber-600'
              }`}
            >
              <AlertTriangle className="h-4.5 w-4.5" aria-hidden="true" />
            </span>
            <div>
              <h3 id="drive-confirm-title" className="text-sm font-semibold text-neutral-950">
                {request.title}
              </h3>
              <p id="drive-confirm-desc" className="mt-1 text-xs leading-relaxed text-neutral-600">
                {request.description}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label="Cancel action"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 disabled:opacity-40"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {request.details && request.details.length > 0 && (
          <div className="border-b border-neutral-100 bg-neutral-50/80 px-5 py-3">
            <ul className="space-y-1 text-xs text-neutral-600">
              {request.details.map((line, i) => (
                <li key={i} className="truncate">
                  • {line}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 px-5 py-3.5">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            data-testid="drive-confirm-cancel"
            className="inline-flex h-9 items-center justify-center rounded-lg border border-neutral-200 bg-white px-3.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 disabled:opacity-45"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void request.onConfirm()}
            data-testid="drive-confirm-proceed"
            className={`inline-flex h-9 items-center justify-center rounded-lg px-4 text-xs font-semibold text-white transition-colors disabled:opacity-50 ${
              request.destructive
                ? 'bg-red-600 hover:bg-red-700'
                : 'bg-blue-600 hover:bg-blue-700'
            }`}
          >
            {busy ? 'Working…' : request.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
