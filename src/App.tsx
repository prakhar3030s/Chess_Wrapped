import {
  type FormEvent,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { LandingView } from './components/LandingView.js';
import { LegalModal, type LegalTab } from './components/LegalModal.js';
import { LoadingOverlay } from './components/LoadingOverlay.js';
import { Navbar } from './components/Navbar.js';

const StoryFlow = lazy(() =>
  import('./components/StoryFlow.js').then((mod) => ({ default: mod.StoryFlow })),
);
const BentoPreview = lazy(() =>
  import('./components/BentoPreview.js').then((mod) => ({ default: mod.BentoPreview })),
);
const RivalryView = lazy(() =>
  import('./components/RivalryView.js').then((mod) => ({ default: mod.RivalryView })),
);
const NotFoundView = lazy(() =>
  import('./components/NotFoundView.js').then((mod) => ({ default: mod.NotFoundView })),
);

function ViewSuspenseFallback() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="max-w-2xl mx-auto my-12 p-6 border-2 border-neutral-800 bg-neutral-950 font-mono text-xs uppercase tracking-widest text-neutral-400 text-center"
    >
      LOADING VIEW...
    </div>
  );
}
import { getDefaultSeasonYear, MIN_SEASON_YEAR, normalizeSeasonYear } from './config/season.js';
import { buildCacheKey, readCachedSummary, writeCachedSummary } from './data/cache.js';
import { isDemoStats, SAMPLE_LEGENDS, type SampleLegendEntry } from './data/sampleLegends.js';
import { computeRivalryComparison } from './engine/rivalry.js';
import type {
  ChessWrappedStats,
  LegendDataSource,
  LegendId,
  OpponentRecord,
  RivalryComparisonResult,
  RivalryPlayerData,
  SeasonYear,
  ThemeId,
  WorkerProgressPayload,
} from './types/index.js';
import { sfx } from './utils/sfx.js';
import { resolveTimeZone } from './utils/timezone.js';
import {
  buildRivalrySearchParams,
  buildWrappedSearchParams,
  parseRivalrySearchParams,
  parseWrappedSearchParams,
  syncRivalryUrlSearchParams,
  syncUrlSearchParams,
} from './utils/urlParams.js';
import { runWrappedInWorker, type WorkerTaskHandle } from './workers/workerClient.js';
import { WorkerTaskError } from './workers/workerHandlers.js';

type AppView = 'landing' | 'story' | 'bento' | 'rivalry';

interface AppHistoryState {
  cwView: AppView;
  legendId?: LegendId | null;
  cc?: string;
  li?: string;
  y?: SeasonYear;
  theme?: ThemeId;
  legalTab?: LegalTab | null;
}

function isRootPathname(pathname: string): boolean {
  return pathname === '/' || pathname === '' || pathname === '/index.html';
}

function parseLegalPathname(pathname: string): LegalTab | null {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  if (normalized === '/privacy') return 'privacy';
  if (normalized === '/terms') return 'terms';
  return null;
}

function pushHistoryView(nextUrl: string, state: AppHistoryState): void {
  if (typeof window === 'undefined') return;
  try {
    window.history.pushState(state, '', nextUrl);
  } catch {
    // Ignore history API restrictions in sandboxed/non-browser environments
  }
}

function getFallbackSeasonYear(year: number): number {
  return year > MIN_SEASON_YEAR ? year - 1 : MIN_SEASON_YEAR;
}

interface LegendLiveOverride {
  stats: ChessWrappedStats;
  opponents: OpponentRecord[];
  source: LegendDataSource;
  verifiedAt: string;
}

interface ToastState {
  id: number;
  message: string;
  tone: 'lime' | 'red' | 'amber' | 'info';
}

function normalizeHandle(raw: string): string {
  return raw.trim().replace(/^@+/, '').trim();
}

function handlesMatchPlayerData(
  data: RivalryPlayerData | null,
  cc: string,
  li: string,
  year: number,
): boolean {
  if (!data) return false;
  if (data.stats.year !== year) return false;
  return (
    normalizeHandle(data.stats.chessComHandle).toLowerCase() === cc.toLowerCase() &&
    normalizeHandle(data.stats.lichessHandle).toLowerCase() === li.toLowerCase()
  );
}

function mapWorkerErrorMessage(err: unknown, year: number, timeZone: string): string {
  if (err instanceof WorkerTaskError) {
    switch (err.code) {
      case 'NOT_FOUND':
        return err.message || 'Player not found. Check the username spelling and try again.';
      case 'NO_GAMES':
        return (
          err.message ||
          `No ${year} games found in ${timeZone}. Try selecting ${getFallbackSeasonYear(year)} or a Legend below!`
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
  const initialPathname = useMemo(
    () => (typeof window !== 'undefined' ? window.location.pathname : '/'),
    [],
  );
  const initialSearch = useMemo(
    () => (typeof window !== 'undefined' ? window.location.search : ''),
    [],
  );
  const initialRivalryParams = useMemo(
    () => parseRivalrySearchParams(initialSearch),
    [initialSearch],
  );
  const initialUrlParams = useMemo(() => parseWrappedSearchParams(initialSearch), [initialSearch]);
  const initialLegendEntry = useMemo(
    () =>
      !initialRivalryParams && initialUrlParams.legend
        ? (SAMPLE_LEGENDS.find((entry) => entry.id === initialUrlParams.legend) ?? null)
        : null,
    [initialRivalryParams, initialUrlParams.legend],
  );
  const timeZone = useMemo(() => resolveTimeZone(), []);
  const initialLegalTab = useMemo(() => parseLegalPathname(initialPathname), [initialPathname]);

  const [unknownPathname, setUnknownPathname] = useState<string | null>(() =>
    isRootPathname(initialPathname) || initialLegalTab !== null ? null : initialPathname,
  );
  const [legalTab, setLegalTab] = useState<LegalTab | null>(() => initialLegalTab);
  const legalReturnUrlRef = useRef<string>('/');
  const [view, setView] = useState<AppView>(() => {
    if (initialRivalryParams) return 'rivalry';
    if (initialLegendEntry) return 'story';
    return 'landing';
  });
  const [themeId, setThemeId] = useState<ThemeId>(
    initialRivalryParams ? initialRivalryParams.theme : initialUrlParams.theme,
  );
  const [seasonYear, setSeasonYear] = useState<SeasonYear>(
    initialLegendEntry ? initialLegendEntry.stats.year : initialUrlParams.y,
  );
  const [chessComInput, setChessComInput] = useState<string>(initialUrlParams.cc);
  const [lichessInput, setLichessInput] = useState<string>(initialUrlParams.li);
  const [activeHandles, setActiveHandles] = useState<{ cc: string; li: string }>({
    cc: initialLegendEntry ? '' : initialUrlParams.cc,
    li: initialLegendEntry ? '' : initialUrlParams.li,
  });
  const [activeLegendId, setActiveLegendId] = useState<LegendId | null>(
    initialLegendEntry ? initialLegendEntry.id : null,
  );
  const [currentStats, setCurrentStats] = useState<ChessWrappedStats | null>(
    initialLegendEntry ? initialLegendEntry.stats : null,
  );
  const [currentOpponents, setCurrentOpponents] = useState<OpponentRecord[]>(
    initialLegendEntry ? initialLegendEntry.opponents : [],
  );
  const [currentSlide, setCurrentSlide] = useState<number>(0);

  // Legends live refresh state
  const [legendOverrides, setLegendOverrides] = useState<
    Partial<Record<LegendId, LegendLiveOverride>>
  >({});
  const [refreshingLegendId, setRefreshingLegendId] = useState<LegendId | null>(null);

  // Rivalry state
  const [rivP1Chess, setRivP1Chess] = useState<string>(initialRivalryParams?.p1cc ?? '');
  const [rivP1Lichess, setRivP1Lichess] = useState<string>(initialRivalryParams?.p1li ?? '');
  const [rivP2Chess, setRivP2Chess] = useState<string>(initialRivalryParams?.p2cc ?? '');
  const [rivP2Lichess, setRivP2Lichess] = useState<string>(initialRivalryParams?.p2li ?? '');
  const [rivYear, setRivYear] = useState<SeasonYear>(
    initialRivalryParams?.year ?? getDefaultSeasonYear(),
  );
  const [rivP1Data, setRivP1Data] = useState<RivalryPlayerData | null>(null);
  const [rivP2Data, setRivP2Data] = useState<RivalryPlayerData | null>(null);
  const [rivComparison, setRivComparison] = useState<RivalryComparisonResult | null>(null);
  const [rivError, setRivError] = useState<string | null>(null);

  const [loadingProgress, setLoadingProgress] = useState<WorkerProgressPayload | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [sfxEnabled, setSfxEnabled] = useState<boolean>(() => sfx.isEnabled());

  const activeWorkerRef = useRef<WorkerTaskHandle | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastSeqRef = useRef<number>(0);
  const unmountedRef = useRef<boolean>(false);
  const rivalryCancelledRef = useRef<boolean>(false);
  const rivalryRequestIdRef = useRef<number>(0);
  const didHydrateInitialRef = useRef<boolean>(false);

  const legendEntries = useMemo<readonly SampleLegendEntry[]>(
    () =>
      SAMPLE_LEGENDS.map((entry) => {
        const override = legendOverrides[entry.id];
        if (!override) return entry;
        return {
          ...entry,
          source: 'live',
          verifiedAt: override.verifiedAt,
          stats: override.stats,
          opponents: override.opponents,
        };
      }),
    [legendOverrides],
  );

  const legendSources = useMemo<
    Partial<Record<LegendId, { source: LegendDataSource; verifiedAt?: string }>>
  >(() => {
    const map: Partial<Record<LegendId, { source: LegendDataSource; verifiedAt?: string }>> = {};
    for (const entry of SAMPLE_LEGENDS) {
      const override = legendOverrides[entry.id];
      map[entry.id] = override
        ? { source: override.source, verifiedAt: override.verifiedAt }
        : {
            source: entry.source === 'live' ? 'live' : 'sample',
            verifiedAt: entry.verifiedAt,
          };
    }
    return map;
  }, [legendOverrides]);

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
      rivalryCancelledRef.current = true;
      if (toastTimerRef.current !== null) {
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      activeWorkerRef.current?.cancel();
      activeWorkerRef.current = null;
    };
  }, []);

  const executeRivalryLookup = useCallback(
    async (params: {
      p1cc: string;
      p1li: string;
      p2cc: string;
      p2li: string;
      year: SeasonYear;
      preloadedP1: RivalryPlayerData | null;
      preloadedP2?: RivalryPlayerData | null;
      isCancelled?: () => boolean;
    }) => {
      const { p1cc, p1li, p2cc, p2li, year, preloadedP1, preloadedP2 = null, isCancelled } = params;
      const requestId = ++rivalryRequestIdRef.current;

      const isStale = () =>
        Boolean(
          unmountedRef.current || isCancelled?.() || rivalryRequestIdRef.current !== requestId,
        );

      const resolvePlayer = async (
        slotLabel: '[P1]' | '[P2]',
        cc: string,
        li: string,
        preloaded: RivalryPlayerData | null,
      ): Promise<RivalryPlayerData> => {
        if (handlesMatchPlayerData(preloaded, cc, li, year)) {
          return preloaded!;
        }

        const cacheKey = buildCacheKey({
          chessComUser: cc || undefined,
          lichessUser: li || undefined,
          year,
          timeZone,
        });

        const cached = readCachedSummary(cacheKey);
        if (cached && cached.stats.totalGames > 0) {
          return {
            stats: cached.stats,
            opponents: cached.opponents,
            source: 'cache',
          };
        }

        const task = runWrappedInWorker(
          {
            chessComUser: cc || undefined,
            lichessUser: li || undefined,
            year,
            timeZone,
          },
          (progress) => {
            if (isStale() || activeWorkerRef.current !== task) return;
            setLoadingProgress({
              ...progress,
              message: `${slotLabel} ${progress.message}`,
            });
          },
        );
        activeWorkerRef.current = task;

        const res = await task.promise;
        if (activeWorkerRef.current === task && rivalryRequestIdRef.current === requestId) {
          activeWorkerRef.current = null;
        }

        if (res.stats.totalGames === 0) {
          throw new WorkerTaskError(
            'NO_GAMES',
            `${slotLabel} No ${year} games found in ${timeZone}.`,
          );
        }

        // Persist immediately so if P2 fails later, P1 is already cached for retry
        writeCachedSummary(cacheKey, res.stats, res.opponents);
        return {
          stats: res.stats,
          opponents: res.opponents,
          source: 'live',
        };
      };

      const effectivePreloadedP1 = handlesMatchPlayerData(preloadedP1, p1cc, p1li, year)
        ? preloadedP1
        : null;
      const effectivePreloadedP2 = handlesMatchPlayerData(preloadedP2, p2cc, p2li, year)
        ? preloadedP2
        : null;

      rivalryCancelledRef.current = false;
      activeWorkerRef.current?.cancel();
      activeWorkerRef.current = null;
      setRefreshingLegendId(null);
      setRivComparison(null);
      setRivP1Data(effectivePreloadedP1);
      setRivP2Data(effectivePreloadedP2);
      setRivError(null);

      // Check if any fetch is needed before flashing LoadingOverlay
      const p1NeedsFetch =
        !effectivePreloadedP1 &&
        !readCachedSummary(
          buildCacheKey({
            chessComUser: p1cc || undefined,
            lichessUser: p1li || undefined,
            year,
            timeZone,
          }),
        );
      const p2NeedsFetch =
        !effectivePreloadedP2 &&
        !readCachedSummary(
          buildCacheKey({
            chessComUser: p2cc || undefined,
            lichessUser: p2li || undefined,
            year,
            timeZone,
          }),
        );

      if (p1NeedsFetch || p2NeedsFetch) {
        setIsLoading(true);
        setLoadingProgress({
          phase: 'fetching_chesscom',
          message: p1NeedsFetch
            ? '[P1] Preparing player archives...'
            : '[P2] Preparing player archives...',
          gamesParsed: 0,
          pct: 10,
        });
      }

      try {
        const p1Data = await resolvePlayer('[P1]', p1cc, p1li, effectivePreloadedP1);
        if (isStale() || rivalryCancelledRef.current) return;
        setRivP1Data(p1Data);

        const p2Data = await resolvePlayer('[P2]', p2cc, p2li, effectivePreloadedP2);
        if (isStale() || rivalryCancelledRef.current) return;
        setRivP2Data(p2Data);

        const comparison = computeRivalryComparison({
          year,
          p1: p1Data,
          p2: p2Data,
        });

        if (isStale()) return;
        setIsLoading(false);
        setRivError(null);
        setRivComparison(comparison);
      } catch (err) {
        if (isStale()) return;
        activeWorkerRef.current = null;
        setIsLoading(false);

        if (err instanceof WorkerTaskError && err.code === 'ABORTED') {
          showToast('Fetch cancelled', 'info');
          return;
        }

        const msg = mapWorkerErrorMessage(err, year, timeZone);
        setRivError(msg);
        showToast(msg, 'red');
      }
    },
    [showToast, timeZone],
  );

  const legendEntriesRef = useRef(legendEntries);
  legendEntriesRef.current = legendEntries;
  const currentStatsRef = useRef(currentStats);
  currentStatsRef.current = currentStats;
  const rivComparisonRef = useRef(rivComparison);
  rivComparisonRef.current = rivComparison;

  // Browser Back/Forward (popstate) Navigation
  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      if (typeof window === 'undefined') return;
      const pathname = window.location.pathname;
      const search = window.location.search;
      const historyState = (event.state ?? null) as Partial<AppHistoryState> | null;

      rivalryRequestIdRef.current += 1;
      activeWorkerRef.current?.cancel();
      activeWorkerRef.current = null;
      setRefreshingLegendId(null);
      setIsLoading(false);

      const nextLegalTab = parseLegalPathname(pathname);
      if (nextLegalTab !== null) {
        setUnknownPathname(null);
        setLegalTab(nextLegalTab);
        return;
      }
      setLegalTab(null);

      if (!isRootPathname(pathname)) {
        setUnknownPathname(pathname);
        return;
      }
      setUnknownPathname(null);

      const rivalryParams = parseRivalrySearchParams(search);
      if (rivalryParams) {
        setRivP1Chess(rivalryParams.p1cc);
        setRivP1Lichess(rivalryParams.p1li);
        setRivP2Chess(rivalryParams.p2cc);
        setRivP2Lichess(rivalryParams.p2li);
        setRivYear(rivalryParams.year);
        setThemeId(rivalryParams.theme);
        setRivError(null);
        setView('rivalry');

        if (rivalryParams.hasBothPlayers) {
          const existing = rivComparisonRef.current;
          const matchesExisting =
            existing &&
            existing.year === rivalryParams.year &&
            normalizeHandle(existing.p1.chessComHandle).toLowerCase() ===
              rivalryParams.p1cc.toLowerCase() &&
            normalizeHandle(existing.p1.lichessHandle).toLowerCase() ===
              rivalryParams.p1li.toLowerCase() &&
            normalizeHandle(existing.p2.chessComHandle).toLowerCase() ===
              rivalryParams.p2cc.toLowerCase() &&
            normalizeHandle(existing.p2.lichessHandle).toLowerCase() ===
              rivalryParams.p2li.toLowerCase();
          if (!matchesExisting) {
            void executeRivalryLookup({
              p1cc: rivalryParams.p1cc,
              p1li: rivalryParams.p1li,
              p2cc: rivalryParams.p2cc,
              p2li: rivalryParams.p2li,
              year: rivalryParams.year,
              preloadedP1: null,
            });
          }
        }
        return;
      }

      const wrappedParams = parseWrappedSearchParams(search);
      setThemeId(wrappedParams.theme);

      if (wrappedParams.legend) {
        const matched = legendEntriesRef.current.find((entry) => entry.id === wrappedParams.legend);
        if (matched) {
          setActiveLegendId(matched.id);
          setActiveHandles({ cc: '', li: '' });
          setSeasonYear(matched.stats.year);
          setCurrentStats(matched.stats);
          setCurrentOpponents(matched.opponents);
          setErrorMessage(null);
          if (historyState?.cwView === 'bento') {
            setView('bento');
          } else {
            setCurrentSlide(0);
            setView('story');
          }
          return;
        }
      }

      if (wrappedParams.hasExplicitHandle) {
        const { cc, li, y } = wrappedParams;
        const targetView: AppView = historyState?.cwView === 'bento' ? 'bento' : 'story';
        setActiveLegendId(null);
        setChessComInput(cc);
        setLichessInput(li);
        setActiveHandles({ cc, li });
        setSeasonYear(y);
        setErrorMessage(null);

        const existingStats = currentStatsRef.current;
        if (
          existingStats &&
          !existingStats.isLegend &&
          existingStats.year === y &&
          normalizeHandle(existingStats.chessComHandle).toLowerCase() === cc.toLowerCase() &&
          normalizeHandle(existingStats.lichessHandle).toLowerCase() === li.toLowerCase()
        ) {
          setView(targetView);
          return;
        }

        const cacheKey = buildCacheKey({
          chessComUser: cc || undefined,
          lichessUser: li || undefined,
          year: y,
          timeZone,
        });
        const cached = readCachedSummary(cacheKey);
        if (cached && cached.stats.totalGames > 0) {
          setCurrentStats(cached.stats);
          setCurrentOpponents(cached.opponents);
          if (targetView === 'story') setCurrentSlide(0);
          setView(targetView);
          return;
        }

        setIsLoading(true);
        setLoadingProgress(null);
        const task = runWrappedInWorker(
          {
            chessComUser: cc || undefined,
            lichessUser: li || undefined,
            year: y,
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
              const zeroMsg = `No ${y} games found in ${timeZone}. Try selecting ${getFallbackSeasonYear(y)} or a Legend below!`;
              setErrorMessage(zeroMsg);
              setView('landing');
              showToast(zeroMsg, 'red');
              return;
            }
            writeCachedSummary(cacheKey, res.stats, res.opponents);
            setCurrentStats(res.stats);
            setCurrentOpponents(res.opponents);
            if (targetView === 'story') setCurrentSlide(0);
            setView(targetView);
            if (res.warnings.length > 0) {
              showToast(res.warnings[0], 'amber');
            }
          })
          .catch((err: unknown) => {
            if (unmountedRef.current || activeWorkerRef.current !== task) return;
            activeWorkerRef.current = null;
            setIsLoading(false);
            if (err instanceof WorkerTaskError && err.code === 'ABORTED') return;
            const msg = mapWorkerErrorMessage(err, y, timeZone);
            setErrorMessage(msg);
            setView('landing');
            showToast(msg, 'red');
          });
        return;
      }

      setActiveLegendId(null);
      setErrorMessage(null);
      setView('landing');
    };

    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
    };
  }, [executeRivalryLookup, showToast, timeZone]);

  // URL Deep-Link Hydration on Mount (React <StrictMode>-safe)
  useEffect(() => {
    if (!isRootPathname(initialPathname)) {
      return;
    }
    if (initialRivalryParams) {
      if (!initialRivalryParams.hasBothPlayers) {
        return;
      }

      let cancelled = false;
      void executeRivalryLookup({
        p1cc: initialRivalryParams.p1cc,
        p1li: initialRivalryParams.p1li,
        p2cc: initialRivalryParams.p2cc,
        p2li: initialRivalryParams.p2li,
        year: initialRivalryParams.year,
        preloadedP1: null,
        isCancelled: () => cancelled,
      });

      return () => {
        cancelled = true;
        rivalryCancelledRef.current = true;
        rivalryRequestIdRef.current += 1;
        activeWorkerRef.current?.cancel();
        activeWorkerRef.current = null;
      };
    }

    if (initialLegendEntry) {
      if (!didHydrateInitialRef.current) {
        didHydrateInitialRef.current = true;
        syncUrlSearchParams({
          legend: initialLegendEntry.id,
          y: initialLegendEntry.stats.year,
          theme: initialUrlParams.theme,
        });
      }
      return;
    }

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
      setActiveLegendId(null);
      setActiveHandles({ cc, li });
      setCurrentStats(cached.stats);
      setCurrentOpponents(cached.opponents);
      setCurrentSlide(0);
      setErrorMessage(null);
      setView('story');
      showToast('Loaded from 24h local cache', 'lime');
      return;
    }

    setIsLoading(true);
    setLoadingProgress(null);
    setErrorMessage(null);
    setActiveLegendId(null);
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
          const zeroMsg = `No ${y} games found in ${timeZone}. Try selecting ${getFallbackSeasonYear(y)} or a Legend below!`;
          setErrorMessage(zeroMsg);
          showToast(zeroMsg, 'red');
          return;
        }

        writeCachedSummary(cacheKey, res.stats, res.opponents);
        setCurrentStats(res.stats);
        setCurrentOpponents(res.opponents);
        setCurrentSlide(0);
        setView('story');
        if (res.warnings.length > 0) {
          showToast(res.warnings[0], 'amber');
        }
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
  }, [
    executeRivalryLookup,
    initialLegendEntry,
    initialPathname,
    initialRivalryParams,
    initialUrlParams,
    showToast,
    timeZone,
  ]);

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

    setActiveLegendId(null);
    setActiveHandles({ cc, li });
    const nextSearch = buildWrappedSearchParams({ cc, li, y: seasonYear, theme: themeId });
    pushHistoryView(`/${nextSearch}`, {
      cwView: 'story',
      cc,
      li,
      legendId: null,
      y: seasonYear,
      theme: themeId,
    });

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
      setCurrentOpponents(cached.opponents);
      setCurrentSlide(0);
      setView('story');
      scrollToTop();
      showToast('Loaded from 24h local cache', 'lime');
      return;
    }

    rivalryRequestIdRef.current += 1;
    activeWorkerRef.current?.cancel();
    setRefreshingLegendId(null);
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
          const zeroMsg = `No ${targetYear} games found in ${timeZone}. Try selecting ${getFallbackSeasonYear(targetYear)} or a Legend below!`;
          setErrorMessage(zeroMsg);
          showToast(zeroMsg, 'red');
          return;
        }

        writeCachedSummary(cacheKey, res.stats, res.opponents);
        setCurrentStats(res.stats);
        setCurrentOpponents(res.opponents);
        setCurrentSlide(0);
        setView('story');
        scrollToTop();
        if (res.warnings.length > 0) {
          showToast(res.warnings[0], 'amber');
        }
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
    rivalryCancelledRef.current = true;
    rivalryRequestIdRef.current += 1;
    const current = activeWorkerRef.current;
    if (current) {
      current.cancel();
      if (view === 'rivalry') {
        activeWorkerRef.current = null;
        setIsLoading(false);
        showToast('Fetch cancelled', 'info');
      }
    } else {
      setIsLoading(false);
    }
  };

  const handleSelectLegend = (legend: SampleLegendEntry) => {
    rivalryRequestIdRef.current += 1;
    activeWorkerRef.current?.cancel();
    activeWorkerRef.current = null;
    setRefreshingLegendId(null);
    setIsLoading(false);
    setActiveLegendId(legend.id);
    setActiveHandles({ cc: '', li: '' });
    const nextSearch = buildWrappedSearchParams({
      legend: legend.id,
      y: legend.stats.year,
      theme: themeId,
    });
    pushHistoryView(`/${nextSearch}`, {
      cwView: 'story',
      legendId: legend.id,
      y: legend.stats.year,
      theme: themeId,
    });
    setCurrentStats(legend.stats);
    setCurrentOpponents(legend.opponents);
    setCurrentSlide(0);
    setErrorMessage(null);
    setView('story');
    scrollToTop();
  };

  const handleSelectLegendBento = (legend: SampleLegendEntry) => {
    rivalryRequestIdRef.current += 1;
    activeWorkerRef.current?.cancel();
    activeWorkerRef.current = null;
    setRefreshingLegendId(null);
    setIsLoading(false);
    setActiveLegendId(legend.id);
    setActiveHandles({ cc: '', li: '' });
    const nextSearch = buildWrappedSearchParams({
      legend: legend.id,
      y: legend.stats.year,
      theme: themeId,
    });
    pushHistoryView(`/${nextSearch}`, {
      cwView: 'bento',
      legendId: legend.id,
      y: legend.stats.year,
      theme: themeId,
    });
    setCurrentStats(legend.stats);
    setCurrentOpponents(legend.opponents);
    setCurrentSlide(0);
    setErrorMessage(null);
    setView('bento');
    scrollToTop();
  };

  const handleRefreshLegend = (legendId: LegendId) => {
    if (refreshingLegendId !== null) return;
    const baseEntry = SAMPLE_LEGENDS.find((l) => l.id === legendId);
    if (!baseEntry) return;

    const cc = normalizeHandle(
      baseEntry.handlesVerified.chessCom || baseEntry.stats.chessComHandle,
    );
    const li = normalizeHandle(baseEntry.handlesVerified.lichess || baseEntry.stats.lichessHandle);
    const legendTz = baseEntry.stats.timeZone || timeZone;
    const targetYear = getDefaultSeasonYear();

    rivalryRequestIdRef.current += 1;
    activeWorkerRef.current?.cancel();
    setRefreshingLegendId(legendId);

    const task = runWrappedInWorker({
      chessComUser: cc || undefined,
      lichessUser: li || undefined,
      year: targetYear,
      timeZone: legendTz,
    });
    activeWorkerRef.current = task;

    void task.promise
      .then((res) => {
        if (unmountedRef.current || activeWorkerRef.current !== task) return;
        activeWorkerRef.current = null;
        setRefreshingLegendId(null);

        if (res.stats.totalGames === 0) {
          showToast(
            `No ${targetYear} live games found for ${baseEntry.stats.displayName}; keeping sample data.`,
            'amber',
          );
          return;
        }

        const liveStats: ChessWrappedStats = {
          ...res.stats,
          isLegend: true,
          dataSource: 'live',
          displayName: baseEntry.stats.displayName,
          monogram: baseEntry.stats.monogram,
          avatarUrl: baseEntry.avatarAsset,
        };

        const cacheKey = buildCacheKey({
          chessComUser: cc || undefined,
          lichessUser: li || undefined,
          year: targetYear,
          timeZone: legendTz,
        });
        writeCachedSummary(cacheKey, liveStats, res.opponents);

        const verifiedAt = new Date().toISOString();
        setLegendOverrides((prev) => ({
          ...prev,
          [legendId]: {
            stats: liveStats,
            opponents: res.opponents,
            source: 'live',
            verifiedAt,
          },
        }));
        showToast(`Refreshed ${baseEntry.stats.displayName} live ${targetYear} stats!`, 'lime');
      })
      .catch((err: unknown) => {
        if (unmountedRef.current || activeWorkerRef.current !== task) return;
        activeWorkerRef.current = null;
        setRefreshingLegendId(null);

        if (err instanceof WorkerTaskError && err.code === 'ABORTED') {
          return;
        }

        showToast(
          `Live refresh failed for ${baseEntry.stats.displayName}; keeping sample snapshot.`,
          'red',
        );
      });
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
    setLegalTab(null);
    setErrorMessage(null);
    setActiveLegendId(null);
    const wasNotFound = unknownPathname !== null;
    setUnknownPathname(null);
    if (
      wasNotFound ||
      view !== 'landing' ||
      (typeof window !== 'undefined' && window.location.search !== '')
    ) {
      pushHistoryView('/', { cwView: 'landing' });
    }
    setView('landing');
    scrollToTop();
  };

  const handleRivalryClick = () => {
    sfx.playClockTick();
    setLegalTab(null);
    setRivError(null);
    const wasNotFound = unknownPathname !== null;
    setUnknownPathname(null);
    const nextSearch = buildRivalrySearchParams({
      p1cc: rivP1Chess,
      p1li: rivP1Lichess,
      p2cc: rivP2Chess,
      p2li: rivP2Lichess,
      y: rivYear,
      theme: themeId,
    });
    if (wasNotFound || view !== 'rivalry') {
      pushHistoryView(`/${nextSearch}`, { cwView: 'rivalry', y: rivYear, theme: themeId });
    } else {
      syncRivalryUrlSearchParams({
        p1cc: rivP1Chess,
        p1li: rivP1Lichess,
        p2cc: rivP2Chess,
        p2li: rivP2Lichess,
        y: rivYear,
        theme: themeId,
      });
    }
    setView('rivalry');
    scrollToTop();
  };

  const handleCompareRivalry = (stats: ChessWrappedStats) => {
    const cc = normalizeHandle(stats.chessComHandle);
    const li = normalizeHandle(stats.lichessHandle);
    const targetYear: SeasonYear = normalizeSeasonYear(stats.year);

    let resolvedOpponents: OpponentRecord[] = [];
    if (currentStats === stats && currentOpponents.length > 0) {
      resolvedOpponents = currentOpponents;
    } else if (stats.isLegend) {
      const matchedLegend = legendEntries.find(
        (entry) =>
          entry.stats.displayName === stats.displayName ||
          (cc && entry.stats.chessComHandle.toLowerCase() === cc.toLowerCase()),
      );
      resolvedOpponents = matchedLegend?.opponents ?? [];
    } else {
      const cached = readCachedSummary(
        buildCacheKey({
          chessComUser: cc || undefined,
          lichessUser: li || undefined,
          year: targetYear,
          timeZone,
        }),
      );
      resolvedOpponents = cached?.opponents ?? [];
    }

    const preloadedP1: RivalryPlayerData = {
      stats,
      opponents: resolvedOpponents,
      source: stats.isLegend ? 'legend' : 'cache',
    };

    setRivP1Chess(cc);
    setRivP1Lichess(li);
    setRivYear(targetYear);
    setRivP1Data(preloadedP1);
    setRivP2Data(null);
    setRivComparison(null);
    setRivError(null);

    const nextSearch = buildRivalrySearchParams({
      p1cc: cc,
      p1li: li,
      p2cc: rivP2Chess,
      p2li: rivP2Lichess,
      y: targetYear,
      theme: themeId,
    });
    pushHistoryView(`/${nextSearch}`, { cwView: 'rivalry', y: targetYear, theme: themeId });

    setView('rivalry');
    scrollToTop();
  };

  const handleLoadRivalryDemo = (pair: 'hikaru-gotham' | 'magnus-hikaru') => {
    const hikaru = legendEntries.find((l) => l.id === 'hikaru') ?? SAMPLE_LEGENDS[0];
    const gotham = legendEntries.find((l) => l.id === 'gotham') ?? SAMPLE_LEGENDS[1];
    const magnus = legendEntries.find((l) => l.id === 'magnus') ?? SAMPLE_LEGENDS[2];

    const p1Entry = pair === 'hikaru-gotham' ? hikaru : magnus;
    const p2Entry = pair === 'hikaru-gotham' ? gotham : hikaru;

    const p1Source = legendSources[p1Entry.id]?.source === 'live' ? 'live' : 'legend';
    const p2Source = legendSources[p2Entry.id]?.source === 'live' ? 'live' : 'legend';

    const p1Data: RivalryPlayerData = {
      stats: p1Entry.stats,
      opponents: p1Entry.opponents,
      source: p1Source,
    };
    const p2Data: RivalryPlayerData = {
      stats: p2Entry.stats,
      opponents: p2Entry.opponents,
      source: p2Source,
    };

    const p1cc = p1Entry.stats.chessComHandle;
    const p1li = p1Entry.stats.lichessHandle;
    const p2cc = p2Entry.stats.chessComHandle;
    const p2li = p2Entry.stats.lichessHandle;
    const demoYear: SeasonYear = p1Entry.stats.year;

    setRivP1Chess(p1cc);
    setRivP1Lichess(p1li);
    setRivP2Chess(p2cc);
    setRivP2Lichess(p2li);
    setRivYear(demoYear);
    setRivError(null);
    setRivP1Data(p1Data);
    setRivP2Data(p2Data);
    setRivComparison(
      computeRivalryComparison({
        year: demoYear,
        p1: p1Data,
        p2: p2Data,
      }),
    );

    syncRivalryUrlSearchParams({
      p1cc,
      p1li,
      p2cc,
      p2li,
      y: demoYear,
      theme: themeId,
    });
  };

  const handleSwapRivalry = () => {
    const nextP1Cc = rivP2Chess;
    const nextP1Li = rivP2Lichess;
    const nextP2Cc = rivP1Chess;
    const nextP2Li = rivP1Lichess;

    setRivP1Chess(nextP1Cc);
    setRivP1Lichess(nextP1Li);
    setRivP2Chess(nextP2Cc);
    setRivP2Lichess(nextP2Li);

    const nextP1Data = rivP2Data;
    const nextP2Data = rivP1Data;
    setRivP1Data(nextP1Data);
    setRivP2Data(nextP2Data);

    if (nextP1Data && nextP2Data) {
      setRivComparison(
        computeRivalryComparison({
          year: rivYear,
          p1: nextP1Data,
          p2: nextP2Data,
        }),
      );
    } else {
      setRivComparison(null);
    }

    syncRivalryUrlSearchParams({
      p1cc: nextP1Cc,
      p1li: nextP1Li,
      p2cc: nextP2Cc,
      p2li: nextP2Li,
      y: rivYear,
      theme: themeId,
    });
  };

  const handleRivalryThemeSelect = (nextTheme: ThemeId) => {
    setThemeId(nextTheme);
    syncRivalryUrlSearchParams({
      p1cc: rivP1Chess,
      p1li: rivP1Lichess,
      p2cc: rivP2Chess,
      p2li: rivP2Lichess,
      y: rivYear,
      theme: nextTheme,
    });
  };

  const handleRivalrySubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    sfx.playPieceSnap();

    const p1cc = normalizeHandle(rivP1Chess);
    const p1li = normalizeHandle(rivP1Lichess);
    const p2cc = normalizeHandle(rivP2Chess);
    const p2li = normalizeHandle(rivP2Lichess);

    if ((!p1cc && !p1li) || (!p2cc && !p2li)) {
      const validationMsg =
        'Enter at least one Chess.com or Lichess handle for BOTH Player 1 and Player 2.';
      setRivError(validationMsg);
      showToast(validationMsg, 'red');
      return;
    }

    syncRivalryUrlSearchParams({
      p1cc,
      p1li,
      p2cc,
      p2li,
      y: rivYear,
      theme: themeId,
    });

    void executeRivalryLookup({
      p1cc,
      p1li,
      p2cc,
      p2li,
      year: rivYear,
      preloadedP1: rivP1Data,
      preloadedP2: rivP2Data,
    });
  };

  const handleStoryComplete = () => {
    const y = currentStats?.year ?? seasonYear;
    const nextSearch = buildWrappedSearchParams({
      cc: activeLegendId ? '' : activeHandles.cc,
      li: activeLegendId ? '' : activeHandles.li,
      legend: activeLegendId,
      y,
      theme: themeId,
    });
    pushHistoryView(`/${nextSearch}`, {
      cwView: 'bento',
      cc: activeHandles.cc,
      li: activeHandles.li,
      legendId: activeLegendId,
      y,
      theme: themeId,
    });
    setView('bento');
    scrollToTop();
  };

  const handleReplayStory = () => {
    const y = currentStats?.year ?? seasonYear;
    const nextSearch = buildWrappedSearchParams({
      cc: activeLegendId ? '' : activeHandles.cc,
      li: activeLegendId ? '' : activeHandles.li,
      legend: activeLegendId,
      y,
      theme: themeId,
    });
    pushHistoryView(`/${nextSearch}`, {
      cwView: 'story',
      cc: activeHandles.cc,
      li: activeHandles.li,
      legendId: activeLegendId,
      y,
      theme: themeId,
    });
    setCurrentSlide(0);
    setView('story');
    scrollToTop();
  };

  const handleClearLocalCache = useCallback(() => {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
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
      }
    } catch {
      // Ignore storage access errors
    }
    sfx.setEnabled(false);
    setSfxEnabled(false);
    showToast('Cleared local Chess Wrapped cache', 'lime');
  }, [showToast]);

  const handleOpenLegal = useCallback(
    (tab: LegalTab) => {
      sfx.playClockTick();
      if (legalTab === null && typeof window !== 'undefined') {
        const currentPathname = window.location.pathname;
        if (isRootPathname(currentPathname)) {
          legalReturnUrlRef.current = `/${window.location.search}`;
        } else {
          legalReturnUrlRef.current = '/';
        }
      }
      setLegalTab(tab);
      pushHistoryView(`/${tab}`, { cwView: view, legalTab: tab });
    },
    [legalTab, view],
  );

  const handleLegalTabChange = useCallback(
    (tab: LegalTab) => {
      sfx.playClockTick();
      setLegalTab(tab);
      if (typeof window !== 'undefined') {
        try {
          window.history.replaceState({ cwView: view, legalTab: tab }, '', `/${tab}`);
        } catch {
          // Ignore history API restrictions in sandboxed environments
        }
      }
    },
    [view],
  );

  const handleCloseLegal = useCallback(() => {
    sfx.playClockTick();
    setLegalTab(null);
    const returnUrl = legalReturnUrlRef.current || '/';
    legalReturnUrlRef.current = '/';
    if (typeof window !== 'undefined' && parseLegalPathname(window.location.pathname) !== null) {
      pushHistoryView(returnUrl, { cwView: view, legalTab: null });
    }
  }, [view]);

  const displayYear =
    view === 'landing'
      ? seasonYear
      : view === 'rivalry'
        ? (rivComparison?.year ?? rivYear)
        : (currentStats?.year ?? seasonYear);

  const loadingYear = view === 'rivalry' ? rivYear : seasonYear;
  const isViewingDemo = Boolean(currentStats && isDemoStats(currentStats));

  const toastToneClasses: Record<ToastState['tone'], string> = {
    lime: 'bg-limeclock text-pitch border-pitch',
    red: 'bg-flagred text-pitch border-pitch',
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
        activeMode={view === 'rivalry' ? 'rivalry' : 'solo'}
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
        year={loadingYear}
        timeZone={timeZone}
        progress={loadingProgress}
        onCancel={handleCancelLoading}
      />

      <LegalModal
        isOpen={legalTab !== null}
        activeTab={legalTab ?? 'privacy'}
        onTabChange={handleLegalTabChange}
        onClose={handleCloseLegal}
        onClearCache={handleClearLocalCache}
      />

      <main
        data-demo-stats={isViewingDemo ? 'true' : 'false'}
        className="flex-1 w-full max-w-6xl mx-auto px-4 py-8 sm:py-12"
      >
        <Suspense fallback={<ViewSuspenseFallback />}>
          {unknownPathname !== null ? (
            <NotFoundView pathname={unknownPathname} onReturnHome={handleGoHome} />
          ) : (
            <>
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
                  legendEntries={legendEntries}
                  legendSources={legendSources}
                  refreshingLegendId={refreshingLegendId}
                  onSelectLegendBento={handleSelectLegendBento}
                  onRefreshLegend={handleRefreshLegend}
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
                  onCompareRivalry={handleCompareRivalry}
                />
              )}

              {view === 'rivalry' && (
                <RivalryView
                  p1ChessCom={rivP1Chess}
                  p1Lichess={rivP1Lichess}
                  p2ChessCom={rivP2Chess}
                  p2Lichess={rivP2Lichess}
                  year={rivYear}
                  themeId={themeId}
                  comparison={rivComparison}
                  errorMessage={rivError}
                  isLoading={isLoading}
                  onP1ChessComChange={setRivP1Chess}
                  onP1LichessChange={setRivP1Lichess}
                  onP2ChessComChange={setRivP2Chess}
                  onP2LichessChange={setRivP2Lichess}
                  onYearChange={setRivYear}
                  onSelectTheme={handleRivalryThemeSelect}
                  onSwapPlayers={handleSwapRivalry}
                  onSubmit={handleRivalrySubmit}
                  onLoadDemo={handleLoadRivalryDemo}
                  onShowToast={showToast}
                />
              )}
            </>
          )}
        </Suspense>
      </main>

      <footer className="border-t-2 border-neutral-900 mt-16 py-8 text-center font-mono text-xs text-neutral-400">
        <div className="max-w-6xl mx-auto px-4 flex flex-col md:flex-row items-center justify-between gap-3">
          <span>
            &copy; {new Date().getUTCFullYear()} CHESS WRAPPED // {displayYear} — YOUR CHESS YEAR IN
            64 SQUARES
          </span>
          <nav
            aria-label="Legal navigation"
            className="flex flex-wrap items-center justify-center gap-4"
          >
            <a
              href="/privacy"
              data-testid="footer-privacy-link"
              onClick={(e) => {
                e.preventDefault();
                handleOpenLegal('privacy');
              }}
              className="text-neutral-300 hover:text-limeclock underline underline-offset-4 transition-colors"
            >
              Privacy Policy
            </a>
            <a
              href="/terms"
              data-testid="footer-terms-link"
              onClick={(e) => {
                e.preventDefault();
                handleOpenLegal('terms');
              }}
              className="text-neutral-300 hover:text-limeclock underline underline-offset-4 transition-colors"
            >
              Terms &amp; Non-Affiliation
            </a>
          </nav>
          <span>
            POWERED BY PUBLIC CHESS.COM &amp; LICHESS APIS • Not affiliated with Chess.com or
            Lichess.org
          </span>
        </div>
      </footer>
    </div>
  );
}

export default App;
