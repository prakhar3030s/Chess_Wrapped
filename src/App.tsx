import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BentoPreview } from './components/BentoPreview.js';
import { LandingView } from './components/LandingView.js';
import { LoadingOverlay } from './components/LoadingOverlay.js';
import { Navbar } from './components/Navbar.js';
import { StoryFlow } from './components/StoryFlow.js';
import { buildCacheKey, readCachedSummary, writeCachedSummary } from './data/cache.js';
import type { SampleLegendEntry } from './data/sampleLegends.js';
import type { ChessWrappedStats, ThemeId, WorkerProgressPayload } from './types/index.js';
import { sfx } from './utils/sfx.js';
import { resolveTimeZone } from './utils/timezone.js';
import { parseWrappedSearchParams, syncUrlSearchParams } from './utils/urlParams.js';
import { runWrappedInWorker, type WorkerTaskHandle } from './workers/workerClient.js';
import { WorkerTaskError } from './workers/workerHandlers.js';

type AppView = 'landing' | 'story' | 'bento';

interface ToastState {
  id: number;
  message: string;
  tone: 'lime' | 'red' | 'amber' | 'info';
}

function normalizeHandle(raw: string): string {
  return raw.trim().replace(/^@+/, '').trim();
}

function mapWorkerErrorMessage(err: unknown, year: number, timeZone: string): string {
  if (err instanceof WorkerTaskError) {
    switch (err.code) {
      case 'NOT_FOUND':
        return err.message || 'Player not found. Check the username spelling and try again.';
      case 'NO_GAMES':
        return (
          err.message ||
          `No ${year} games found in ${timeZone}. Try selecting 2025 or a Legend below!`
        );
      case 'RATE_LIMITED':
        return err.message || 'Public chess API rate limit reached. Wait a moment and retry.';
      case 'API_ERROR':
        return err.message || 'Upstream Chess.com or Lichess API error. Please try again.';
      case 'UNKNOWN':
      default:
        return err.message || 'Failed to fetch games. Please try again.';
    }
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return 'Failed to fetch games. Please try again.';
}

function scrollToTop(): void {
  try {
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  } catch {
    // Ignore non-browser / jsdom scroll restrictions
  }
}

export function App() {
  const initialUrlParams = useMemo(
    () => parseWrappedSearchParams(typeof window !== 'undefined' ? window.location.search : ''),
    [],
  );
  const timeZone = useMemo(() => resolveTimeZone(), []);

  const [view, setView] = useState<AppView>('landing');
  const [themeId, setThemeId] = useState<ThemeId>(initialUrlParams.theme);
  const [seasonYear, setSeasonYear] = useState<2025 | 2026>(initialUrlParams.y);
  const [chessComInput, setChessComInput] = useState<string>(initialUrlParams.cc);
  const [lichessInput, setLichessInput] = useState<string>(initialUrlParams.li);
  const [activeHandles, setActiveHandles] = useState<{ cc: string; li: string }>({
    cc: initialUrlParams.cc,
    li: initialUrlParams.li,
  });
  const [currentStats, setCurrentStats] = useState<ChessWrappedStats | null>(null);
  const [currentSlide, setCurrentSlide] = useState<number>(0);
  const [loadingProgress, setLoadingProgress] = useState<WorkerProgressPayload | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [sfxEnabled, setSfxEnabled] = useState<boolean>(() => sfx.isEnabled());

  const activeWorkerRef = useRef<WorkerTaskHandle | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastSeqRef = useRef<number>(0);
  const unmountedRef = useRef<boolean>(false);

  const showToast = useCallback((message: string, tone: ToastState['tone'] = 'info') => {
    if (unmountedRef.current) return;
    toastSeqRef.current += 1;
    const id = toastSeqRef.current;
    setToast({ id, message, tone });

    if (toastTimerRef.current !== null) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 3400);
  }, []);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      if (toastTimerRef.current !== null) {
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      activeWorkerRef.current?.cancel();
      activeWorkerRef.current = null;
    };
  }, []);

  // URL Deep-Link Hydration on Mount (React <StrictMode>-safe)
  useEffect(() => {
    if (!initialUrlParams.hasExplicitHandle) {
      return;
    }

    let cancelled = false;
    const { cc, li, y, theme } = initialUrlParams;
    const cacheKey = buildCacheKey({
      chessComUser: cc || undefined,
      lichessUser: li || undefined,
      year: y,
      timeZone,
    });

    const cached = readCachedSummary(cacheKey);
    if (cached && cached.stats.totalGames > 0) {
      setActiveHandles({ cc, li });
      setCurrentStats(cached.stats);
      setCurrentSlide(0);
      setErrorMessage(null);
      setView('story');
      showToast('Loaded from 24h local cache', 'lime');
      return;
    }

    setIsLoading(true);
    setLoadingProgress(null);
    setErrorMessage(null);
    setActiveHandles({ cc, li });
    syncUrlSearchParams({ cc, li, y, theme });

    const task = runWrappedInWorker(
      {
        chessComUser: cc || undefined,
        lichessUser: li || undefined,
        year: y,
        timeZone,
      },
      (progress) => {
        if (cancelled) return;
        setLoadingProgress(progress);
      },
    );
    activeWorkerRef.current = task;

    void task.promise
      .then((res) => {
        if (cancelled) return;
        if (activeWorkerRef.current === task) {
          activeWorkerRef.current = null;
        }
        setIsLoading(false);

        if (res.stats.totalGames === 0) {
          const zeroMsg = `No ${y} games found in ${timeZone}. Try selecting 2025 or a Legend below!`;
          setErrorMessage(zeroMsg);
          showToast(zeroMsg, 'red');
          return;
        }

        writeCachedSummary(cacheKey, res.stats, res.opponents);
        setCurrentStats(res.stats);
        setCurrentSlide(0);
        setView('story');
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (activeWorkerRef.current === task) {
          activeWorkerRef.current = null;
        }
        setIsLoading(false);

        if (err instanceof WorkerTaskError && err.code === 'ABORTED') {
          showToast('Fetch cancelled', 'info');
          return;
        }

        const msg = mapWorkerErrorMessage(err, y, timeZone);
        setErrorMessage(msg);
        showToast(msg, 'red');
      });

    return () => {
      cancelled = true;
      task.cancel();
      if (activeWorkerRef.current === task) {
        activeWorkerRef.current = null;
      }
    };
  }, [initialUrlParams, showToast, timeZone]);

  const handleLookupSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    sfx.playPieceSnap();

    const cc = normalizeHandle(chessComInput);
    const li = normalizeHandle(lichessInput);

    if (!cc && !li) {
      const validationMsg = 'Enter at least a Chess.com or Lichess username';
      setErrorMessage(validationMsg);
      showToast(validationMsg, 'red');
      return;
    }

    setActiveHandles({ cc, li });
    syncUrlSearchParams({ cc, li, y: seasonYear, theme: themeId });

    const cacheKey = buildCacheKey({
      chessComUser: cc || undefined,
      lichessUser: li || undefined,
      year: seasonYear,
      timeZone,
    });

    const cached = readCachedSummary(cacheKey);
    if (cached && cached.stats.totalGames > 0) {
      setErrorMessage(null);
      setCurrentStats(cached.stats);
      setCurrentSlide(0);
      setView('story');
      scrollToTop();
      showToast('Loaded from 24h local cache', 'lime');
      return;
    }

    activeWorkerRef.current?.cancel();
    setIsLoading(true);
    setLoadingProgress(null);
    setErrorMessage(null);

    const targetYear = seasonYear;
    const task = runWrappedInWorker(
      {
        chessComUser: cc || undefined,
        lichessUser: li || undefined,
        year: targetYear,
        timeZone,
      },
      (progress) => {
        if (unmountedRef.current || activeWorkerRef.current !== task) return;
        setLoadingProgress(progress);
      },
    );
    activeWorkerRef.current = task;

    void task.promise
      .then((res) => {
        if (unmountedRef.current || activeWorkerRef.current !== task) return;
        activeWorkerRef.current = null;
        setIsLoading(false);

        if (res.stats.totalGames === 0) {
          const zeroMsg = `No ${targetYear} games found in ${timeZone}. Try selecting 2025 or a Legend below!`;
          setErrorMessage(zeroMsg);
          showToast(zeroMsg, 'red');
          return;
        }

        writeCachedSummary(cacheKey, res.stats, res.opponents);
        setCurrentStats(res.stats);
        setCurrentSlide(0);
        setView('story');
        scrollToTop();
      })
      .catch((err: unknown) => {
        if (unmountedRef.current || activeWorkerRef.current !== task) return;
        activeWorkerRef.current = null;
        setIsLoading(false);

        if (err instanceof WorkerTaskError && err.code === 'ABORTED') {
          showToast('Fetch cancelled', 'info');
          return;
        }

        const msg = mapWorkerErrorMessage(err, targetYear, timeZone);
        setErrorMessage(msg);
        showToast(msg, 'red');
      });
  };

  const handleCancelLoading = () => {
    const current = activeWorkerRef.current;
    if (current) {
      current.cancel();
    } else {
      setIsLoading(false);
    }
  };

  const handleSelectLegend = (legend: SampleLegendEntry) => {
    activeWorkerRef.current?.cancel();
    activeWorkerRef.current = null;
    setIsLoading(false);
    setActiveHandles({ cc: '', li: '' });
    syncUrlSearchParams({ cc: '', li: '', y: legend.stats.year, theme: themeId });
    setCurrentStats(legend.stats);
    setCurrentSlide(0);
    setErrorMessage(null);
    setView('story');
    scrollToTop();
  };

  const handleToggleSfx = () => {
    const next = sfx.toggle();
    setSfxEnabled(next);
    if (next) {
      sfx.playPieceSnap();
      showToast('Tournament audio enabled', 'lime');
    }
  };

  const handleGoHome = () => {
    sfx.playClockTick();
    setErrorMessage(null);
    setView('landing');
    scrollToTop();
  };

  const handleRivalryClick = () => {
    sfx.playClockTick();
    showToast('2-Player Rivalry Mode — Coming in Phase 4', 'info');
  };

  const handleStoryComplete = () => {
    setView('bento');
    scrollToTop();
  };

  const handleReplayStory = () => {
    setCurrentSlide(0);
    setView('story');
    scrollToTop();
  };

  const displayYear = view === 'landing' ? seasonYear : (currentStats?.year ?? seasonYear);

  const toastToneClasses: Record<ToastState['tone'], string> = {
    lime: 'bg-limeclock text-pitch border-pitch',
    red: 'bg-flagred text-ivory border-ivory',
    amber: 'bg-blitzamber text-pitch border-pitch',
    info: 'bg-neutral-900 text-ivory border-ivory',
  };

  return (
    <div className="min-h-screen bg-pitch bg-chess-grid text-ivory selection:bg-limeclock selection:text-pitch flex flex-col">
      <Navbar
        year={displayYear}
        sfxEnabled={sfxEnabled}
        onToggleSfx={handleToggleSfx}
        onGoHome={handleGoHome}
        onRivalryClick={handleRivalryClick}
      />

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 max-w-sm pointer-events-none">
          <div
            key={toast.id}
            data-testid="app-toast"
            role="status"
            className={`pointer-events-auto px-4 py-3 border-2 shadow-[4px_4px_0px_#0A0A0A] font-mono text-xs font-bold uppercase tracking-wider rounded-sm animate-slide-in ${toastToneClasses[toast.tone]}`}
          >
            {toast.message}
          </div>
        </div>
      )}

      <LoadingOverlay
        isOpen={isLoading}
        year={seasonYear}
        timeZone={timeZone}
        progress={loadingProgress}
        onCancel={handleCancelLoading}
      />

      <main className="flex-1 w-full max-w-6xl mx-auto px-4 py-8 sm:py-12">
        {view === 'landing' && (
          <LandingView
            chessComInput={chessComInput}
            lichessInput={lichessInput}
            seasonYear={seasonYear}
            timeZone={timeZone}
            errorMessage={errorMessage}
            isLoading={isLoading}
            onChessComChange={setChessComInput}
            onLichessChange={setLichessInput}
            onSeasonYearChange={setSeasonYear}
            onSubmit={handleLookupSubmit}
            onSelectLegend={handleSelectLegend}
          />
        )}

        {view === 'story' && currentStats && (
          <StoryFlow
            stats={currentStats}
            currentSlide={currentSlide}
            onSlideChange={setCurrentSlide}
            onComplete={handleStoryComplete}
          />
        )}

        {view === 'bento' && currentStats && (
          <BentoPreview
            stats={currentStats}
            themeId={themeId}
            activeHandles={activeHandles}
            onSelectTheme={setThemeId}
            onReplayStory={handleReplayStory}
            onBackHome={handleGoHome}
            onShowToast={showToast}
            onCompareRivalry={() => showToast('2-Player Rivalry Mode — Coming in Phase 4', 'amber')}
          />
        )}
      </main>

      <footer className="border-t-2 border-neutral-900 mt-16 py-8 text-center font-mono text-xs text-neutral-500">
        <div className="max-w-6xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>CHESS WRAPPED // {displayYear} — GRANDMASTER BRUTALISM EDITION</span>
          <span>POWERED BY PUBLIC CHESS.COM &amp; LICHESS APIS • $0 BACKEND</span>
        </div>
      </footer>
    </div>
  );
}

export default App;
