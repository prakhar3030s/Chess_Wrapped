import { useEffect, useRef, useState } from 'react';
import type { WorkerProgressPayload } from '../types/index.js';

export interface LoadingOverlayProps {
  isOpen: boolean;
  year: number;
  timeZone: string;
  progress: WorkerProgressPayload | null;
  onCancel: () => void;
}

function formatElapsedClock(ms: number): string {
  const totalTenths = Math.max(0, Math.floor(ms / 100));
  const minutes = Math.floor(totalTenths / 600);
  const secsTenths = totalTenths % 600;
  const secs = (secsTenths / 10).toFixed(1).padStart(4, '0');
  return `${String(minutes).padStart(2, '0')}:${secs}`;
}

export function LoadingOverlay({
  isOpen,
  year,
  timeZone,
  progress,
  onCancel,
}: LoadingOverlayProps) {
  const [elapsedMs, setElapsedMs] = useState(0);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  useEffect(() => {
    if (!isOpen) {
      setElapsedMs(0);
      return;
    }

    const startTime = Date.now();
    setElapsedMs(0);

    const intervalId = window.setInterval(() => {
      setElapsedMs(Date.now() - startTime);
    }, 100);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const dialogEl = overlayRef.current;
    const savedSiblings: Array<{
      el: HTMLElement;
      prevAriaHidden: string | null;
      prevInert: boolean;
    }> = [];

    if (dialogEl?.parentElement) {
      for (const child of Array.from(dialogEl.parentElement.children)) {
        if (child !== dialogEl && child instanceof HTMLElement) {
          const inertEl = child as HTMLElement & { inert?: boolean };
          savedSiblings.push({
            el: child,
            prevAriaHidden: child.getAttribute('aria-hidden'),
            prevInert: Boolean(inertEl.inert),
          });
          child.setAttribute('aria-hidden', 'true');
          inertEl.inert = true;
        }
      }
    }

    if (cancelBtnRef.current) {
      cancelBtnRef.current.focus();
    } else {
      dialogEl?.focus();
    }

    const getFocusable = (): HTMLElement[] => {
      if (!dialogEl) return [];
      const nodes = dialogEl.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      return Array.from(nodes);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancelRef.current();
        return;
      }

      if (e.key === 'Tab') {
        const focusable = getFocusable();
        if (focusable.length === 0) {
          e.preventDefault();
          dialogEl?.focus();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement;

        if (e.shiftKey) {
          if (active === first || !dialogEl?.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (active === last || !dialogEl?.contains(active)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      for (const item of savedSiblings) {
        if (item.prevAriaHidden === null) {
          item.el.removeAttribute('aria-hidden');
        } else {
          item.el.setAttribute('aria-hidden', item.prevAriaHidden);
        }
        (item.el as HTMLElement & { inert?: boolean }).inert = item.prevInert;
      }
      if (previousFocus && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };
  }, [isOpen]);

  if (!isOpen) {
    return null;
  }

  const barPct = Math.max(8, Math.min(100, progress?.pct ?? 10));
  const statusMessage =
    progress?.message ?? 'Connecting to public Chess.com & Lichess endpoints...';
  const gamesParsed = progress?.gamesParsed ?? 0;

  return (
    <div
      ref={overlayRef}
      tabIndex={-1}
      data-testid="loading-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="loader-dialog-title"
      className="fixed inset-0 z-50 bg-pitch/95 backdrop-blur-md flex flex-col items-center justify-center p-6 focus:outline-none"
    >
      <div className="w-full max-w-md bg-neutral-950 border-2 border-limeclock shadow-[6px_6px_0px_#C8F92E] p-6 rounded-sm">
        <div className="flex items-center justify-between border-b-2 border-neutral-800 pb-3 mb-4">
          <span className="font-mono text-xs font-bold uppercase tracking-widest text-limeclock flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-limeclock animate-ping inline-block" />
            FETCHING GAMES
          </span>
          <span
            data-testid="loader-clock"
            className="font-mono text-sm font-bold text-blitzamber tabular-nums"
          >
            {formatElapsedClock(elapsedMs)}
          </span>
        </div>

        <h2
          id="loader-dialog-title"
          className="font-display font-extrabold text-2xl sm:text-3xl uppercase tracking-tight text-ivory mb-2"
        >
          FETCHING {year} ARCHIVES...
        </h2>
        <p aria-live="polite" className="font-mono text-xs text-neutral-300 mb-5 min-h-[2.5rem]">
          {statusMessage}
        </p>

        <div
          role="progressbar"
          aria-valuenow={barPct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Archive fetch progress"
          className="w-full h-4 bg-neutral-900 border-2 border-neutral-700 rounded-sm overflow-hidden mb-3"
        >
          <div
            className="h-full bg-limeclock transition-all duration-300"
            style={{ width: `${barPct}%` }}
          />
        </div>

        <div className="flex items-center justify-between font-mono text-[11px] text-neutral-400 uppercase mb-5">
          <span>{gamesParsed.toLocaleString('en-US')} GAMES PARSED</span>
          <span>{timeZone}</span>
        </div>

        <button
          ref={cancelBtnRef}
          type="button"
          data-testid="loader-cancel-btn"
          onClick={onCancel}
          className="w-full py-2.5 px-4 bg-neutral-900 border-2 border-neutral-700 hover:border-flagred hover:text-flagred text-neutral-300 font-mono text-xs font-bold uppercase tracking-wider rounded-sm transition-colors cursor-pointer"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
