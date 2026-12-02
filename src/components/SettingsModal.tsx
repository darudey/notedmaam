import React, { useEffect } from 'react';
import {
  ArrowLeftRight,
  ArrowUpDown,
  Cloud,
  CloudOff,
  Hand,
  Hourglass,
  PenTool,
  RotateCcw,
  SlidersHorizontal,
  User,
  X,
} from 'lucide-react';
import type { CloudSyncSnapshot } from '../cloud/syncManager';
import type {
  Handedness,
  PalmRejectionMode,
  PalmSensitivity,
  ScrollDirection,
  UserPreferences,
} from '../pad/preferences';
import { TIMER_PEN_DURATION_PRESETS, type TimerPenMode } from '../pad/types';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  prefs: UserPreferences;
  onUpdatePrefs: (patch: Partial<UserPreferences>) => void;
  openTabCount: number;
  libraryCount: number;
  cloud: CloudSyncSnapshot;
  onOpenCloudStorage: () => void;
}

const AVATAR_COLORS = ['#2563EB', '#059669', '#6D28D9', '#C2410C', '#0F172A', '#BE185D'] as const;

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  prefs,
  onUpdatePrefs,
  openTabCount,
  libraryCount,
  cloud,
  onOpenCloudStorage,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const initials =
    prefs.profileName
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? '')
      .join('') || 'GN';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-6 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Profile and Settings"
      data-testid="settings-modal"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-neutral-100 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="h-4.5 w-4.5 text-blue-600" aria-hidden="true" />
            <h2 className="text-base font-semibold tracking-tight text-neutral-950">
              Profile &amp; Writing Settings
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            data-testid="settings-close-btn"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 transition-colors"
          >
            <X className="h-4.5 w-4.5" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
          {/* 1. Profile Section */}
          <section aria-labelledby="settings-profile-heading" className="space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-neutral-500">
              <User className="h-3.5 w-3.5" aria-hidden="true" />
              <h3 id="settings-profile-heading">Profile</h3>
            </div>

            <div className="flex flex-col gap-4 rounded-xl border border-neutral-200/80 bg-neutral-50/70 p-4 sm:flex-row sm:items-center">
              <div
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white shadow-xs"
                style={{ backgroundColor: prefs.profileAvatarColor }}
              >
                {initials}
              </div>

              <div className="min-w-0 flex-1 space-y-2">
                <div>
                  <label htmlFor="profile-name-input" className="sr-only">
                    Workspace profile name
                  </label>
                  <input
                    id="profile-name-input"
                    data-testid="profile-name-input"
                    type="text"
                    value={prefs.profileName}
                    onChange={(e) => onUpdatePrefs({ profileName: e.target.value })}
                    placeholder="Your study workspace name"
                    className="w-full rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-sm font-medium text-neutral-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-neutral-500 tabular-nums">
                    {libraryCount} library docs · {openTabCount} open tabs ·{' '}
                    {cloud.connectionStatus === 'connected' ? 'Google Drive synced' : 'IndexedDB cache'}
                  </span>
                  <div className="flex items-center gap-1.5" role="group" aria-label="Avatar color">
                    {AVATAR_COLORS.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => onUpdatePrefs({ profileAvatarColor: hex })}
                        aria-label={`Avatar color ${hex}`}
                        aria-pressed={prefs.profileAvatarColor === hex}
                        className={`h-5 w-5 rounded-full transition-transform ${
                          prefs.profileAvatarColor === hex
                            ? 'ring-2 ring-blue-600 ring-offset-1 scale-110'
                            : 'hover:scale-105'
                        }`}
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenCloudStorage();
              }}
              data-testid="settings-open-cloud-btn"
              className="flex w-full items-center justify-between gap-3 rounded-xl border border-neutral-200/80 bg-white px-4 py-3 text-left transition-colors hover:bg-neutral-50"
            >
              <div className="flex min-w-0 items-center gap-3">
                {cloud.connectionStatus === 'connected' ? (
                  <Cloud className="h-4.5 w-4.5 shrink-0 text-emerald-600" aria-hidden="true" />
                ) : (
                  <CloudOff className="h-4.5 w-4.5 shrink-0 text-neutral-500" aria-hidden="true" />
                )}
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-neutral-900">
                    Google Drive Cloud Storage
                  </div>
                  <div className="truncate text-[11px] text-neutral-500">
                    {cloud.connectionStatus === 'connected' && cloud.user
                      ? `Connected as ${cloud.user.email} · ${cloud.pendingCount} pending`
                      : cloud.connectionStatus === 'token-expired'
                        ? 'Session expired — tap to reconnect Google Drive'
                        : 'Connect Google Drive to sync PDFs, notebooks & annotations'}
                  </div>
                </div>
              </div>
              <span className="shrink-0 text-xs font-semibold text-blue-600">Manage</span>
            </button>
          </section>

          {/* 2. Palm Rejection & Stylus Ergonomics */}
          <section aria-labelledby="settings-palm-heading" className="space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-neutral-500">
              <Hand className="h-3.5 w-3.5" aria-hidden="true" />
              <h3 id="settings-palm-heading">Palm Rejection &amp; Stylus</h3>
            </div>

            <div className="space-y-3 rounded-xl border border-neutral-200/80 p-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-neutral-900">Palm rejection mode</span>
                  <span className="text-xs text-neutral-500">
                    {prefs.palmRejectionMode === 'stylus-only'
                      ? 'Apple Pencil / S-Pen only'
                      : prefs.palmRejectionMode === 'auto'
                        ? 'Smart palm detection'
                        : 'All touch allowed'}
                  </span>
                </div>
                <div
                  className="grid grid-cols-3 gap-1 rounded-lg bg-neutral-100 p-1"
                  role="group"
                  aria-label="Palm rejection mode"
                >
                  {(
                    [
                      { id: 'auto', label: 'Auto (Smart)' },
                      { id: 'stylus-only', label: 'Stylus Only' },
                      { id: 'off', label: 'Off' },
                    ] as Array<{ id: PalmRejectionMode; label: string }>
                  ).map((opt) => {
                    const active = prefs.palmRejectionMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        data-testid={`palm-mode-${opt.id}`}
                        aria-pressed={active}
                        onClick={() => onUpdatePrefs({ palmRejectionMode: opt.id })}
                        className={`h-9 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-white text-blue-700 shadow-xs'
                            : 'text-neutral-600 hover:text-neutral-950'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-neutral-500 leading-relaxed">
                  {prefs.palmRejectionMode === 'stylus-only'
                    ? 'Fingers smoothly pan and scroll the page without ever leaving accidental ink. Use your stylus or mouse to write.'
                    : prefs.palmRejectionMode === 'auto'
                      ? 'Rejects broad wrist/palm contacts and suppresses resting-hand touches right after stylus lifts.'
                      : 'Disables palm filtering so any finger or stylus touch writes immediately.'}
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 border-t border-neutral-100 pt-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-neutral-700">Writing hand posture</span>
                  <div className="grid grid-cols-2 gap-1 rounded-lg bg-neutral-100 p-1">
                    {(
                      [
                        { id: 'right', label: 'Right-Handed' },
                        { id: 'left', label: 'Left-Handed' },
                      ] as Array<{ id: Handedness; label: string }>
                    ).map((h) => {
                      const active = prefs.handedness === h.id;
                      return (
                        <button
                          key={h.id}
                          type="button"
                          data-testid={`handedness-${h.id}`}
                          aria-pressed={active}
                          onClick={() => onUpdatePrefs({ handedness: h.id })}
                          className={`h-8 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                            active
                              ? 'bg-white text-neutral-950 shadow-xs'
                              : 'text-neutral-600 hover:text-neutral-950'
                          }`}
                        >
                          {h.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-neutral-700">Palm sensitivity</span>
                  <div className="grid grid-cols-3 gap-1 rounded-lg bg-neutral-100 p-1">
                    {(['low', 'medium', 'high'] as PalmSensitivity[]).map((sens) => {
                      const active = prefs.palmSensitivity === sens;
                      return (
                        <button
                          key={sens}
                          type="button"
                          data-testid={`palm-sens-${sens}`}
                          disabled={prefs.palmRejectionMode !== 'auto'}
                          aria-pressed={active}
                          onClick={() => onUpdatePrefs({ palmSensitivity: sens })}
                          className={`h-8 rounded-md text-xs font-medium capitalize transition-colors disabled:opacity-40 ${
                            active
                              ? 'bg-white text-neutral-950 shadow-xs'
                              : 'text-neutral-600 hover:text-neutral-950'
                          }`}
                        >
                          {sens}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* 3. Page Scrolling Direction & Touch Gestures */}
          <section aria-labelledby="settings-scroll-heading" className="space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-neutral-500">
              <PenTool className="h-3.5 w-3.5" aria-hidden="true" />
              <h3 id="settings-scroll-heading">Scrolling &amp; Undo Gestures</h3>
            </div>

            <div className="divide-y divide-neutral-100 rounded-xl border border-neutral-200/80">
              {/* Vertical vs Horizontal Scrolling */}
              <div className="flex flex-col gap-2.5 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="text-sm font-medium text-neutral-900">Scrolling direction</div>
                  <div className="text-xs text-neutral-500">
                    Choose vertical continuous flow or horizontal book-style page flips
                  </div>
                </div>
                <div
                  className="grid grid-cols-2 gap-1 rounded-lg bg-neutral-100 p-1 shrink-0"
                  role="group"
                  aria-label="Scrolling direction"
                >
                  {(
                    [
                      { id: 'vertical', label: 'Vertical', icon: ArrowUpDown },
                      { id: 'horizontal', label: 'Horizontal', icon: ArrowLeftRight },
                    ] as Array<{ id: ScrollDirection; label: string; icon: typeof ArrowUpDown }>
                  ).map((dir) => {
                    const Icon = dir.icon;
                    const active = prefs.scrollDirection === dir.id;
                    return (
                      <button
                        key={dir.id}
                        type="button"
                        data-testid={`scroll-dir-${dir.id}`}
                        aria-pressed={active}
                        onClick={() => onUpdatePrefs({ scrollDirection: dir.id })}
                        className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-md px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-white text-blue-700 shadow-xs'
                            : 'text-neutral-600 hover:text-neutral-950'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{dir.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Double-Tap to Undo */}
              <div className="flex items-center justify-between gap-4 p-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-sm font-medium text-neutral-900">
                    <RotateCcw className="h-3.5 w-3.5 text-neutral-500" aria-hidden="true" />
                    <span>Double-tap to undo</span>
                  </div>
                  <div className="text-xs text-neutral-500">
                    Quickly double-tap the same spot on the canvas to undo your last stroke
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs.doubleTapToUndo}
                  aria-label="Double-tap to undo"
                  data-testid="toggle-double-tap-undo"
                  onClick={() => onUpdatePrefs({ doubleTapToUndo: !prefs.doubleTapToUndo })}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                    prefs.doubleTapToUndo ? 'bg-blue-600' : 'bg-neutral-300'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                      prefs.doubleTapToUndo ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Two-Finger Tap to Undo */}
              <div className="flex items-center justify-between gap-4 p-4">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-neutral-900">
                    Two-finger tap to undo
                  </div>
                  <div className="text-xs text-neutral-500">
                    Tap with two fingers anywhere on touchscreens (iOS Safari &amp; Android Chrome)
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs.twoFingerTapToUndo}
                  aria-label="Two-finger tap to undo"
                  data-testid="toggle-two-finger-undo"
                  onClick={() => onUpdatePrefs({ twoFingerTapToUndo: !prefs.twoFingerTapToUndo })}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                    prefs.twoFingerTapToUndo ? 'bg-blue-600' : 'bg-neutral-300'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                      prefs.twoFingerTapToUndo ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Diagnostics Strip Toggle */}
              <div className="flex items-center justify-between gap-4 p-4">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-neutral-900">
                    Show canvas performance bar
                  </div>
                  <div className="text-xs text-neutral-500">
                    Display live stroke counts, pointer type, and DPI resolution footer
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs.showDiagnostics}
                  aria-label="Show canvas performance bar"
                  data-testid="toggle-diagnostics-pref"
                  onClick={() => onUpdatePrefs({ showDiagnostics: !prefs.showDiagnostics })}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                    prefs.showDiagnostics ? 'bg-blue-600' : 'bg-neutral-300'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                      prefs.showDiagnostics ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>
          </section>

          {/* 4. Timer Pen Defaults */}
          <section aria-labelledby="settings-timer-pen-heading" className="space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-neutral-500">
              <Hourglass className="h-3.5 w-3.5" aria-hidden="true" />
              <h3 id="settings-timer-pen-heading">Timer Pen (Auto-Erase Ink)</h3>
            </div>

            <div className="space-y-3 rounded-xl border border-neutral-200/80 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-neutral-900">Auto-erase after</span>
                <div className="flex items-center gap-1 rounded-lg bg-neutral-100 p-1">
                  {TIMER_PEN_DURATION_PRESETS.map((sec) => {
                    const active = prefs.defaultTimerPenSec === sec;
                    return (
                      <button
                        key={sec}
                        type="button"
                        data-testid={`pref-timer-sec-${sec}`}
                        aria-pressed={active}
                        onClick={() => onUpdatePrefs({ defaultTimerPenSec: sec })}
                        className={`h-8 rounded-md px-2.5 font-mono text-xs font-semibold tabular-nums transition-colors ${
                          active
                            ? 'bg-white text-violet-700 shadow-xs'
                            : 'text-neutral-600 hover:text-neutral-950'
                        }`}
                      >
                        {sec}s
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-100 pt-3">
                <div>
                  <div className="text-xs font-medium text-neutral-800">Countdown behavior</div>
                  <div className="text-[11px] text-neutral-500">
                    {prefs.defaultTimerPenMode === 'group'
                      ? 'Timer resets while you keep writing, then fades the whole work together'
                      : 'Each individual stroke fades and erases on its own timer'}
                  </div>
                </div>
                <div className="flex items-center gap-1 rounded-lg bg-neutral-100 p-1">
                  {(
                    [
                      { id: 'group', label: 'Wait until pause' },
                      { id: 'per-stroke', label: 'Per stroke' },
                    ] as Array<{ id: TimerPenMode; label: string }>
                  ).map((m) => {
                    const active = prefs.defaultTimerPenMode === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onUpdatePrefs({ defaultTimerPenMode: m.id })}
                        className={`h-8 rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-white text-neutral-950 shadow-xs'
                            : 'text-neutral-600 hover:text-neutral-950'
                        }`}
                      >
                        {m.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end border-t border-neutral-100 bg-neutral-50/70 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-10 items-center justify-center rounded-lg bg-neutral-950 px-5 text-xs font-semibold text-white hover:bg-neutral-800 transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
