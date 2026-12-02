import { memo, useEffect, useState } from 'react';
import { Pause, Play, RotateCcw, Timer, X } from 'lucide-react';

type TimerMode = 'stopwatch' | 'countdown';

const PRESET_MINUTES = [15, 30, 45, 60] as const;

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Compact, zero-clutter Exam Practice Study Timer (Stopwatch & Countdown)
 * tucked cleanly behind a single clock icon in the top document bar.
 */
export const StudyTimerPopover = memo(function StudyTimerPopover() {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<TimerMode>('stopwatch');
  const [running, setRunning] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [countdownTargetSec, setCountdownTargetSec] = useState(30 * 60);
  const [remainingSec, setRemainingSec] = useState(30 * 60);

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      if (mode === 'stopwatch') {
        setElapsedSec((prev) => prev + 1);
      } else {
        setRemainingSec((prev) => {
          if (prev <= 1) {
            setRunning(false);
            return 0;
          }
          return prev - 1;
        });
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [mode, running]);

  const displaySeconds = mode === 'stopwatch' ? elapsedSec : remainingSec;
  const isFinished = mode === 'countdown' && remainingSec === 0;

  const handleReset = () => {
    setRunning(false);
    if (mode === 'stopwatch') {
      setElapsedSec(0);
    } else {
      setRemainingSec(countdownTargetSec);
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Study timer"
        aria-expanded={open}
        title="Exam study timer"
        className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
          running || open
            ? 'bg-blue-50 text-blue-700'
            : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950'
        }`}
      >
        <Timer className="h-4 w-4" aria-hidden="true" />
        {(running || displaySeconds > 0 && mode === 'stopwatch') && (
          <span className="font-mono text-[11px] tabular-nums">
            {formatClock(displaySeconds)}
          </span>
        )}
      </button>

      {open && (
        <div
          data-testid="study-timer-popover"
          className="fixed right-4 top-24 z-50 w-60 rounded-xl border border-neutral-200 bg-white p-3 shadow-xl"
        >
          <div className="mb-2.5 flex items-center justify-between">
            <div className="flex items-center gap-1 rounded-md bg-neutral-100 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  setRunning(false);
                  setMode('stopwatch');
                }}
                className={`rounded px-2 py-1 font-medium transition-colors ${
                  mode === 'stopwatch' ? 'bg-white text-neutral-950 shadow-xs' : 'text-neutral-600'
                }`}
              >
                Stopwatch
              </button>
              <button
                type="button"
                onClick={() => {
                  setRunning(false);
                  setMode('countdown');
                }}
                className={`rounded px-2 py-1 font-medium transition-colors ${
                  mode === 'countdown' ? 'bg-white text-neutral-950 shadow-xs' : 'text-neutral-600'
                }`}
              >
                Countdown
              </button>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close timer"
              className="rounded p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div
            data-testid="study-timer-readout"
            className={`py-2 text-center font-mono text-2xl font-semibold tracking-tight tabular-nums ${
              isFinished ? 'text-red-600' : 'text-neutral-950'
            }`}
          >
            {formatClock(displaySeconds)}
          </div>

          {mode === 'countdown' && (
            <div className="mb-3 grid grid-cols-4 gap-1">
              {PRESET_MINUTES.map((mins) => {
                const secs = mins * 60;
                const active = countdownTargetSec === secs;
                return (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => {
                      setRunning(false);
                      setCountdownTargetSec(secs);
                      setRemainingSec(secs);
                    }}
                    className={`rounded border py-1 font-mono text-[11px] font-medium transition-colors ${
                      active
                        ? 'border-blue-500 bg-blue-50 text-blue-700'
                        : 'border-neutral-200 bg-neutral-50 text-neutral-700 hover:bg-neutral-100'
                    }`}
                  >
                    {mins}m
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setRunning((r) => !r)}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-neutral-950 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 transition-colors"
            >
              {running ? (
                <>
                  <Pause className="h-3.5 w-3.5" />
                  <span>Pause</span>
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" />
                  <span>Start</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleReset}
              aria-label="Reset timer"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-neutral-200 text-neutral-600 hover:bg-neutral-100"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
});
