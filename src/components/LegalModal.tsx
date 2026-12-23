import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef, useState } from 'react';
import { SITE_DOMAIN } from '../config/site.js';

export type LegalTab = 'privacy' | 'terms';

export interface LegalModalProps {
  isOpen: boolean;
  activeTab: LegalTab;
  onTabChange: (tab: LegalTab) => void;
  onClose: () => void;
  onClearCache?: () => void;
}

function clearLocalCwStorageFallback(): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith('cw_')) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore restricted storage errors
  }
}

export function LegalModal({
  isOpen,
  activeTab,
  onTabChange,
  onClose,
  onClearCache,
}: LegalModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const privacyTabRef = useRef<HTMLButtonElement | null>(null);
  const termsTabRef = useRef<HTMLButtonElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [cacheCleared, setCacheCleared] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setCacheCleared(false);
      return;
    }

    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const dialogEl = dialogRef.current;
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

    if (closeBtnRef.current) {
      closeBtnRef.current.focus();
    } else {
      dialogEl?.focus();
    }

    const getFocusable = (): HTMLElement[] => {
      if (!dialogEl) return [];
      const nodes = dialogEl.querySelectorAll<HTMLElement>(
        'button:not([disabled]):not([tabindex="-1"]), [href]:not([tabindex="-1"]), input:not([disabled]):not([tabindex="-1"]), select:not([disabled]):not([tabindex="-1"]), textarea:not([disabled]):not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])',
      );
      return Array.from(nodes);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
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

  const handleTabKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      e.stopPropagation();
      const next: LegalTab = activeTab === 'privacy' ? 'terms' : 'privacy';
      onTabChange(next);
      if (next === 'privacy') {
        privacyTabRef.current?.focus();
      } else {
        termsTabRef.current?.focus();
      }
    } else if (e.key === 'Home') {
      e.preventDefault();
      e.stopPropagation();
      onTabChange('privacy');
      privacyTabRef.current?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      e.stopPropagation();
      onTabChange('terms');
      termsTabRef.current?.focus();
    }
  };

  const handleClearCacheClick = () => {
    if (onClearCache) {
      onClearCache();
    } else {
      clearLocalCwStorageFallback();
    }
    setCacheCleared(true);
  };

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      data-testid="legal-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="legal-modal-title"
      className="fixed inset-0 z-50 bg-pitch/90 backdrop-blur-md flex items-center justify-center p-4 sm:p-6 overflow-y-auto focus:outline-none"
    >
      <div className="relative w-full max-w-2xl max-h-[90vh] flex flex-col bg-neutral-950 border-2 border-ivory shadow-[6px_6px_0px_#C8F92E] rounded-sm overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-5 py-4 sm:px-6 border-b-2 border-neutral-800 bg-neutral-950">
          <div>
            <div className="font-mono text-[11px] font-bold uppercase tracking-widest text-limeclock mb-1">
              LEGAL // TRANSPARENCY &amp; DISCLAIMER
            </div>
            <h2
              id="legal-modal-title"
              className="font-display font-extrabold text-xl sm:text-2xl uppercase tracking-tight text-ivory leading-tight"
            >
              {activeTab === 'privacy' ? 'Privacy Policy' : 'Terms of Service & Non-Affiliation'}
            </h2>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            data-testid="legal-close-btn"
            aria-label="Close legal dialog"
            onClick={onClose}
            className="shrink-0 px-3 py-1.5 bg-neutral-900 border-2 border-neutral-700 hover:border-limeclock hover:text-limeclock text-ivory font-mono text-xs font-bold uppercase tracking-wider rounded-sm transition-colors cursor-pointer"
          >
            Close [ESC]
          </button>
        </div>

        {/* Tab Bar */}
        <div
          role="tablist"
          aria-label="Legal documents"
          tabIndex={-1}
          onKeyDown={handleTabKeyDown}
          className="grid grid-cols-2 border-b-2 border-neutral-800 bg-neutral-900/60"
        >
          <button
            ref={privacyTabRef}
            type="button"
            role="tab"
            id="legal-tab-privacy"
            data-testid="legal-tab-privacy"
            aria-selected={activeTab === 'privacy'}
            aria-controls="legal-panel-privacy"
            onClick={() => onTabChange('privacy')}
            className={`px-4 py-3 font-mono text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer border-r border-neutral-800 ${
              activeTab === 'privacy'
                ? 'bg-limeclock text-pitch'
                : 'text-neutral-300 hover:text-ivory hover:bg-neutral-900'
            }`}
          >
            Privacy Policy
          </button>
          <button
            ref={termsTabRef}
            type="button"
            role="tab"
            id="legal-tab-terms"
            data-testid="legal-tab-terms"
            aria-selected={activeTab === 'terms'}
            aria-controls="legal-panel-terms"
            onClick={() => onTabChange('terms')}
            className={`px-4 py-3 font-mono text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer ${
              activeTab === 'terms'
                ? 'bg-limeclock text-pitch'
                : 'text-neutral-300 hover:text-ivory hover:bg-neutral-900'
            }`}
          >
            Terms &amp; Non-Affiliation
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-5 font-sans text-sm text-neutral-300 leading-relaxed">
          {activeTab === 'privacy' ? (
            <div
              id="legal-panel-privacy"
              role="tabpanel"
              aria-labelledby="legal-tab-privacy"
              data-testid="legal-panel-privacy"
              className="space-y-5"
            >
              <section className="space-y-1.5">
                <h3 className="font-mono text-xs font-bold uppercase tracking-widest text-limeclock">
                  01 // Zero Login &amp; Public Chess APIs
                </h3>
                <p>
                  Chess Wrapped requires <strong className="text-ivory">zero login or OAuth</strong>{' '}
                  authentication. We never ask for passwords, emails, or private account tokens.
                  When you submit a handle, the app queries only{' '}
                  <strong className="text-ivory">public Chess.com and Lichess.org APIs</strong> for
                  the entered usernames to aggregate your public games inside your browser.
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="font-mono text-xs font-bold uppercase tracking-widest text-limeclock">
                  02 // Browser localStorage Caching &amp; Controls
                </h3>
                <p>
                  To make repeat visits instant and avoid hammering public chess APIs, Chess Wrapped
                  stores aggregated season summaries in your browser&apos;s{' '}
                  <code className="font-mono text-xs text-ivory bg-neutral-900 px-1.5 py-0.5 rounded-sm border border-neutral-800">
                    localStorage
                  </code>{' '}
                  for 24 hours under{' '}
                  <code className="font-mono text-xs text-ivory bg-neutral-900 px-1.5 py-0.5 rounded-sm border border-neutral-800">
                    cw_wrapped_*
                  </code>{' '}
                  / <code className="font-mono text-xs text-ivory">cw_summary_v1:*</code> keys, and
                  persists your optional audio mute preference under{' '}
                  <code className="font-mono text-xs text-ivory bg-neutral-900 px-1.5 py-0.5 rounded-sm border border-neutral-800">
                    cw_sfx_enabled
                  </code>{' '}
                  (muted by default).
                </p>
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    data-testid="legal-clear-cache-btn"
                    onClick={handleClearCacheClick}
                    className="px-3.5 py-2 bg-neutral-900 border-2 border-neutral-700 hover:border-limeclock hover:text-limeclock text-ivory font-mono text-xs font-bold uppercase tracking-wider rounded-sm transition-colors cursor-pointer"
                  >
                    Clear Cache
                  </button>
                  {cacheCleared ? (
                    <span
                      role="status"
                      data-testid="legal-cache-cleared-msg"
                      className="font-mono text-xs text-limeclock"
                    >
                      Local cw_* cache cleared.
                    </span>
                  ) : (
                    <span className="font-mono text-[11px] text-neutral-400">
                      Or clear site storage anytime via your browser settings.
                    </span>
                  )}
                </div>
              </section>

              <section className="space-y-1.5">
                <h3 className="font-mono text-xs font-bold uppercase tracking-widest text-limeclock">
                  03 // Optional Server Routes &amp; Edge Caching
                </h3>
                <p>
                  When optional server-side Edge/Serverless routes (
                  <code className="font-mono text-xs text-ivory">/api/wrapped</code>,{' '}
                  <code className="font-mono text-xs text-ivory">/api/og</code>,{' '}
                  <code className="font-mono text-xs text-ivory">/api/avatar</code>) are enabled,
                  they apply transient IP rate limiting to prevent abuse and, when Upstash Redis is
                  configured, cache public aggregated 24h season summaries to speed up Open Graph
                  previews and API lookups. Avatar requests only proxy allowlisted public Chess.com
                  and Lichess raster image hosts.
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="font-mono text-xs font-bold uppercase tracking-widest text-limeclock">
                  04 // Self-Hosted Fonts (Zero Third-Party Font Tracking)
                </h3>
                <p>
                  All display, UI, monospace, and serif fonts are self-hosted directly from this
                  site&apos;s bundle (
                  <code className="font-mono text-xs text-ivory">@fontsource</code>
                  ). Your browser makes zero requests to Google Fonts or third-party font CDNs,
                  eliminating third-party font tracking.
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="font-mono text-xs font-bold uppercase tracking-widest text-limeclock">
                  05 // Privacy-Friendly Analytics
                </h3>
                <p>
                  This site uses <strong className="text-ivory">Vercel Web Analytics</strong> to
                  measure aggregate traffic and page views. It does not set advertising cookies,
                  collect personal information, or track users across sites.
                </p>
              </section>
            </div>
          ) : (
            <div
              id="legal-panel-terms"
              role="tabpanel"
              aria-labelledby="legal-tab-terms"
              data-testid="legal-panel-terms"
              className="space-y-5"
            >
              <div
                data-testid="legal-non-affiliation"
                className="p-4 bg-neutral-900 border-2 border-limeclock rounded-sm space-y-2"
              >
                <div className="font-mono text-xs font-bold uppercase tracking-widest text-limeclock">
                  Non-Affiliation Disclaimer
                </div>
                <p className="text-ivory font-medium">
                  Chess Wrapped is an independent community project and is not affiliated with,
                  endorsed by, or sponsored by Chess.com or Lichess.org.
                </p>
                <p className="text-xs text-neutral-400">
                  Chess.com and Lichess.org names, logos, and public API data belong to their
                  respective owners.
                </p>
              </div>

              <section className="space-y-1.5">
                <h3 className="font-mono text-xs font-bold uppercase tracking-widest text-limeclock">
                  01 // Illustrative Demo Snapshots
                </h3>
                <p>
                  Featured grandmaster and creator cards (&ldquo;Pre-Wrapped Legends&rdquo; and
                  quick Rivalry demos) use{' '}
                  <strong className="text-ivory">offline demo examples</strong> (illustrative demo
                  snapshots) unless you explicitly trigger a live refresh from the home screen. Live
                  refreshes query public Chess.com and Lichess archives on demand.
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="font-mono text-xs font-bold uppercase tracking-widest text-limeclock">
                  02 // Acceptable Use &amp; Public Data
                </h3>
                <p>
                  By using {SITE_DOMAIN}, you agree to look up public handles responsibly without
                  automated scraping or bypassing rate limits on Chess Wrapped or upstream public
                  chess APIs.
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="font-mono text-xs font-bold uppercase tracking-widest text-limeclock">
                  03 // As-Is / No Warranty
                </h3>
                <p>
                  Chess Wrapped and all generated analytics, archetypes, and exported PNG cards are
                  provided <strong className="text-ivory">&ldquo;AS IS&rdquo;</strong> without
                  warranty of any kind, express or implied. We do not guarantee uninterrupted
                  uptime, upstream public API availability, or statistical completeness for
                  truncated high-volume archives.
                </p>
              </section>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 sm:px-6 border-t-2 border-neutral-800 bg-neutral-950 flex items-center justify-between gap-3">
          <span className="font-mono text-[11px] uppercase tracking-wider text-neutral-400">
            {SITE_DOMAIN} // INDEPENDENT COMMUNITY PROJECT
          </span>
          <button
            type="button"
            data-testid="legal-footer-close-btn"
            onClick={onClose}
            className="px-4 py-1.5 bg-limeclock text-pitch font-display font-extrabold text-xs uppercase tracking-wider rounded-sm brutal-btn cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
