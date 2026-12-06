import { useEffect, useMemo, useRef, useState } from 'react';
import { verifyThemeContrast } from '../themes/contrast.js';
import { THEME_ORDER, THEMES } from '../themes/tokens.js';
import type { ThemeId, WorkerProgressPayload } from '../types/index.js';
import {
  REQUIRED_FONT_FAMILIES,
  waitForFontsReady,
  type FontsReadinessResult,
} from '../utils/fonts.js';
import { sfx } from '../utils/sfx.js';
import { resolveTimeZone } from '../utils/timezone.js';
import { aggregateGamesInWorker, type WorkerTaskHandle } from '../workers/workerClient.js';

export function Phase1Shell() {
  const [themeId, setThemeId] = useState<ThemeId>('neon');
  const [sfxEnabled, setSfxEnabled] = useState<boolean>(() => sfx.isEnabled());
  const [fontsState, setFontsState] = useState<FontsReadinessResult | null>(null);
  const [workerStatus, setWorkerStatus] = useState<string>('Idle');
  const [workerProgress, setWorkerProgress] = useState<WorkerProgressPayload | null>(null);
  const activeTaskRef = useRef<WorkerTaskHandle | null>(null);

  const theme = THEMES[themeId];
  const contrastReport = useMemo(() => verifyThemeContrast(theme), [theme]);
  const timeZone = useMemo(() => resolveTimeZone(), []);
  const workerSupported = typeof Worker !== 'undefined';

  useEffect(() => {
    let active = true;
    void waitForFontsReady().then((res) => {
      if (active) {
        setFontsState(res);
      }
    });
    return () => {
      active = false;
      activeTaskRef.current?.cancel();
      activeTaskRef.current = null;
    };
  }, []);

  const handleSelectTheme = (nextId: ThemeId) => {
    setThemeId(nextId);
    sfx.playPieceSnap();
  };

  const handleToggleSfx = () => {
    const next = sfx.toggle();
    setSfxEnabled(next);
    if (next) {
      sfx.playPieceSnap();
    }
  };

  const handleRunEngineCheck = () => {
    activeTaskRef.current?.cancel();
    setWorkerStatus('Running...');
    const now = Date.now();
    const handle = aggregateGamesInWorker(
      {
        chessComHandle: 'phase1_check',
        year: new Date(now).getUTCFullYear(),
        timeZone,
        games: [
          {
            id: 'phase1-smoke-1',
            platform: 'chesscom',
            timestamp: now,
            startTimestamp: now - 120_000,
            timeClass: 'blitz',
            rated: true,
            variant: 'chess',
            myColor: 'white',
            myRating: 1520,
            oppRating: 1500,
            oppName: 'SmokeOpponent',
            outcome: 'win',
            termination: 'checkmated',
            isTimeout: false,
            isFlagWin: false,
            moves: 28,
            sanMoves: ['e4', 'e5', 'Nf3', 'Nc6'],
            opening: 'Italian Game',
            rawOpening: 'Italian Game',
            url: 'https://www.chess.com',
          },
        ],
      },
      (progress) => {
        setWorkerProgress(progress);
      },
    );
    activeTaskRef.current = handle;

    void handle.promise
      .then((res) => {
        if (activeTaskRef.current === handle) {
          setWorkerStatus(`Ready (${res.stats.totalGames} game • ${res.stats.archetype.name})`);
          activeTaskRef.current = null;
        }
      })
      .catch((err: unknown) => {
        if (activeTaskRef.current === handle) {
          const message = err instanceof Error ? err.message : 'Smoke check failed';
          setWorkerStatus(`Error: ${message}`);
          activeTaskRef.current = null;
        }
      });
  };

  const minRatio = useMemo(
    () => Math.min(...contrastReport.pairs.map((pair) => pair.ratio)),
    [contrastReport],
  );

  return (
    <div
      data-testid="phase1-shell"
      data-theme={theme.id}
      style={{
        backgroundColor: theme.bg,
        color: theme.text,
        minHeight: '100vh',
      }}
      className="p-6 md:p-10 transition-colors"
    >
      <div
        style={{
          backgroundColor: theme.surface,
          borderColor: theme.outerBorder,
          boxShadow: `6px 6px 0 ${theme.outerBorder}`,
        }}
        className="mx-auto max-w-4xl border-2 p-6 md:p-8 space-y-6"
      >
        <header
          style={{ borderColor: theme.border }}
          className="flex flex-col gap-3 border-b-2 pb-5 md:flex-row md:items-center md:justify-between"
        >
          <div>
            <p
              style={{ color: theme.muted }}
              className="font-mono text-xs uppercase tracking-widest"
            >
              Chess Wrapped // Phase 1 Foundation
            </p>
            <h1 className="font-display text-3xl font-extrabold tracking-tight md:text-4xl">
              {theme.name}
            </h1>
          </div>

          <div
            data-testid="contrast-badge"
            style={{
              backgroundColor: theme.bannerBg,
              color: theme.bannerText,
              borderColor: theme.border,
            }}
            className="border-2 px-3 py-2 font-mono text-xs font-bold uppercase"
          >
            WCAG AA: {contrastReport.passesAll ? 'PASS' : 'FAIL'} (min {minRatio.toFixed(2)}:1)
          </div>
        </header>

        <section aria-label="Theme Switcher" className="space-y-3">
          <h2
            style={{ color: theme.muted }}
            className="font-mono text-xs font-bold uppercase tracking-wider"
          >
            Theme Presets
          </h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {THEME_ORDER.map((id) => {
              const item = THEMES[id];
              const isSelected = id === themeId;
              return (
                <button
                  key={id}
                  type="button"
                  data-testid={`theme-btn-${id}`}
                  aria-pressed={isSelected}
                  onClick={() => handleSelectTheme(id)}
                  style={{
                    backgroundColor: isSelected ? theme.limeBg : theme.bg,
                    color: isSelected ? theme.limeText : theme.text,
                    borderColor: isSelected ? theme.outerBorder : theme.border,
                  }}
                  className="border-2 px-3 py-2 text-left font-mono text-xs font-bold uppercase transition-transform active:translate-y-0.5"
                >
                  <div>{item.id}</div>
                  <div className="mt-0.5 text-[11px] opacity-80">{item.name}</div>
                </button>
              );
            })}
          </div>
        </section>

        <section className="grid gap-4 md:grid-cols-2">
          <div
            style={{ backgroundColor: theme.bg, borderColor: theme.border }}
            className="border-2 p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-mono text-xs font-bold uppercase tracking-wider">
                Web Audio SFX
              </h2>
              <button
                type="button"
                data-testid="sfx-toggle"
                aria-pressed={sfxEnabled}
                onClick={handleToggleSfx}
                style={{
                  backgroundColor: sfxEnabled ? theme.limeBg : theme.redBg,
                  color: sfxEnabled ? theme.limeText : theme.redText,
                  borderColor: theme.border,
                }}
                className="border-2 px-3 py-1 font-mono text-xs font-bold uppercase"
              >
                {sfxEnabled ? 'SFX: ON' : 'SFX: MUTED'}
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                data-testid="sfx-piece-snap"
                onClick={() => sfx.playPieceSnap()}
                style={{
                  backgroundColor: theme.surface,
                  color: theme.text,
                  borderColor: theme.border,
                }}
                className="border px-2.5 py-1 font-mono text-xs"
              >
                Piece Snap
              </button>
              <button
                type="button"
                data-testid="sfx-low-time"
                onClick={() => sfx.playLowTimeWarning()}
                style={{
                  backgroundColor: theme.amberBg,
                  color: theme.amberText,
                  borderColor: theme.border,
                }}
                className="border px-2.5 py-1 font-mono text-xs font-bold"
              >
                Low-Time Alert
              </button>
              <button
                type="button"
                data-testid="sfx-reveal"
                onClick={() => sfx.playRevealCadence()}
                style={{
                  backgroundColor: theme.lavBg,
                  color: theme.lavText,
                  borderColor: theme.border,
                }}
                className="border px-2.5 py-1 font-mono text-xs font-bold"
              >
                Reveal Cadence
              </button>
            </div>
          </div>

          <div
            style={{ backgroundColor: theme.bg, borderColor: theme.border }}
            className="border-2 p-4 space-y-2"
          >
            <h2 className="font-mono text-xs font-bold uppercase tracking-wider">
              Typography &amp; Engine Status
            </h2>
            <p data-testid="fonts-status" className="font-mono text-xs">
              Fonts:{' '}
              {fontsState === null
                ? 'Checking...'
                : fontsState.ready
                  ? `Ready (${fontsState.loadedFamilies.length || REQUIRED_FONT_FAMILIES.length} families)`
                  : fontsState.timedOut
                    ? 'Timed out (fallback active)'
                    : 'Unavailable'}
            </p>
            <p className="font-mono text-xs" style={{ color: theme.muted }}>
              Required: {REQUIRED_FONT_FAMILIES.join(' • ')}
            </p>
            <p data-testid="worker-status" className="font-mono text-xs">
              Forensics Runtime: {workerSupported ? 'Web Worker' : 'Main-Thread Fallback'} •{' '}
              {workerStatus}
              {workerProgress ? ` (${workerProgress.pct}%)` : ''}
            </p>
            <p className="font-mono text-xs" style={{ color: theme.muted }}>
              Local Time Zone: {timeZone}
            </p>
            <button
              type="button"
              data-testid="worker-smoke-btn"
              onClick={handleRunEngineCheck}
              style={{
                backgroundColor: theme.cobaltBg,
                color: theme.cobaltText,
                borderColor: theme.border,
              }}
              className="mt-1 border-2 px-3 py-1 font-mono text-xs font-bold uppercase"
            >
              Verify Engine Pipeline
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
