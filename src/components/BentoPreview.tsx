import { useEffect, useRef, useState } from 'react';
import { DEFAULT_MAX_GAMES } from '../config/constants.js';
import { SITE_DISPLAY_HOST } from '../config/site.js';
import { LEGENDS_SNAPSHOT } from '../data/legendsSnapshot.js';
import { exportBentoPng, triggerPngDownload } from '../export/bentoCanvasExporter.js';
import { THEME_ORDER, THEMES } from '../themes/tokens.js';
import type {
  ChessWrappedStats,
  CopyMode,
  LegendId,
  PreviewRatio,
  SpotlightMetricId,
  ThemeId,
} from '../types/index.js';
import { getBentoCopyConfig, SPOTLIGHT_OPTIONS } from '../utils/bentoCopy.js';
import { getQrThemeColors } from '../utils/qrCode.js';
import { sfx } from '../utils/sfx.js';
import { copyShareLink, isWebShareSupported, shareWrappedCard } from '../utils/share.js';
import { buildShareableWrappedUrl, syncUrlSearchParams } from '../utils/urlParams.js';
import { BentoCard } from './BentoCard.js';
import { FitText } from './FitText.js';
import {
  CheckIcon,
  DownloadIcon,
  ExternalLinkIcon,
  LinkIcon,
  RefreshIcon,
  SwordsIcon,
} from './Icons.js';
import { QrCodeSvg } from './QrCodeSvg.js';

export interface BentoPreviewProps {
  stats: ChessWrappedStats;
  themeId: ThemeId;
  activeHandles?: { cc: string; li: string };
  onSelectTheme: (themeId: ThemeId) => void;
  onReplayStory: () => void;
  onBackHome: () => void;
  onShowToast?: (message: string, tone?: 'lime' | 'red' | 'amber') => void;
  onCompareRivalry?: (stats: ChessWrappedStats) => void;
}

interface InlineStatus {
  text: string;
  tone: 'lime' | 'red' | 'amber';
}

function resolveLegendIdForStats(stats: ChessWrappedStats): LegendId | null {
  if (!stats.isLegend) return null;
  const statsWithId = stats as ChessWrappedStats & { id?: string };
  if (typeof statsWithId.id === 'string') {
    const byId = LEGENDS_SNAPSHOT.legends.find((entry) => entry.id === statsWithId.id);
    if (byId) return byId.id;
  }
  const nameLower = stats.displayName.trim().toLowerCase();
  const ccLower = stats.chessComHandle.trim().toLowerCase();
  const liLower = stats.lichessHandle.trim().toLowerCase();
  const matched = LEGENDS_SNAPSHOT.legends.find(
    (entry) =>
      entry.stats.displayName.toLowerCase() === nameLower ||
      (ccLower && entry.stats.chessComHandle.toLowerCase() === ccLower) ||
      (liLower && entry.stats.lichessHandle.toLowerCase() === liLower),
  );
  return matched?.id ?? null;
}

export function BentoPreview({
  stats,
  themeId,
  activeHandles,
  onSelectTheme,
  onReplayStory,
  onBackHome,
  onShowToast,
  onCompareRivalry,
}: BentoPreviewProps) {
  const [previewRatio, setPreviewRatio] = useState<PreviewRatio>('1:1');
  const [copyMode, setCopyMode] = useState<CopyMode>('roast');
  const [spotlight, setSpotlight] = useState<SpotlightMetricId>('flags_upset');
  const [exportingAction, setExportingAction] = useState<'1:1' | '9:16' | 'share' | null>(null);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const [inlineStatus, setInlineStatus] = useState<InlineStatus | null>(null);
  const isExporting = exportingAction !== null;

  const exportingRef = useRef<boolean>(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unmountedRef = useRef<boolean>(false);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const theme = THEMES[themeId];
  const legendId = resolveLegendIdForStats(stats);
  const copy = getBentoCopyConfig(stats, copyMode);
  const qrColors = getQrThemeColors(theme);
  const shareUrl = buildShareableWrappedUrl({
    cc: activeHandles?.cc,
    li: activeHandles?.li,
    legend: legendId,
    y: stats.year,
    theme: themeId,
    fallbackCc: stats.chessComHandle,
    fallbackLi: stats.lichessHandle,
  });

  const webShareAvailable = isWebShareSupported();

  const notify = (message: string, tone: 'lime' | 'red' | 'amber') => {
    if (onShowToast) {
      onShowToast(message, tone);
    } else if (!unmountedRef.current) {
      setInlineStatus({ text: message, tone });
    }
  };

  const handleThemeSelect = (nextTheme: ThemeId) => {
    sfx.playClockTick();
    const handles = activeHandles ?? {
      cc: stats.isLegend ? '' : stats.chessComHandle,
      li: stats.isLegend ? '' : stats.lichessHandle,
    };
    syncUrlSearchParams({
      cc: handles.cc,
      li: handles.li,
      legend: legendId,
      y: stats.year,
      theme: nextTheme,
    });
    onSelectTheme(nextTheme);
  };

  const handleRatioSelect = (ratio: PreviewRatio) => {
    sfx.playClockTick();
    setPreviewRatio(ratio);
  };

  const handleCopyModeSelect = (mode: CopyMode) => {
    sfx.playClockTick();
    setCopyMode(mode);
  };

  const handleSpotlightSelect = (nextSpotlight: SpotlightMetricId) => {
    sfx.playClockTick();
    setSpotlight(nextSpotlight);
  };

  const handleExportPng = async (ratio: PreviewRatio) => {
    if (exportingRef.current || isExporting) return;
    exportingRef.current = true;
    setExportingAction(ratio);

    try {
      const result = await exportBentoPng({
        stats,
        themeId,
        ratio,
        copyMode,
        spotlight,
        shareUrl,
      });
      triggerPngDownload(result.blob, result.filename);
      sfx.playWinChime();
      const label =
        ratio === '1:1' ? 'Exported 1:1 PNG (1080×1080)' : 'Exported 9:16 Story PNG (1080×1920)';
      notify(label, 'lime');
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : `Failed to export ${ratio} PNG. Please try again.`;
      notify(message, 'red');
    } finally {
      exportingRef.current = false;
      if (!unmountedRef.current) {
        setExportingAction(null);
      }
    }
  };

  const handleCopyLink = async () => {
    const ok = await copyShareLink(shareUrl);
    if (ok) {
      sfx.playClockTick();
      if (!unmountedRef.current) {
        setCopiedLink(true);
        if (copyTimerRef.current !== null) {
          clearTimeout(copyTimerRef.current);
        }
        copyTimerRef.current = setTimeout(() => {
          if (!unmountedRef.current) {
            setCopiedLink(false);
          }
        }, 2000);
      }
      notify('Share link copied to clipboard', 'lime');
    } else {
      notify('Failed to copy share link', 'red');
    }
  };

  const handleWebShare = async () => {
    if (exportingRef.current || isExporting) return;
    exportingRef.current = true;
    setExportingAction('share');

    try {
      const result = await exportBentoPng({
        stats,
        themeId,
        ratio: previewRatio,
        copyMode,
        spotlight,
        shareUrl,
      });
      const file = new File([result.blob], result.filename, { type: 'image/png' });
      const shareResult = await shareWrappedCard({
        file,
        title: `${stats.displayName} — Chess Wrapped ${stats.year}`,
        text: `${copy.archetypeTitle} • ${stats.totalGames.toLocaleString('en-US')} games in ${stats.year}`,
        url: shareUrl,
      });

      if (shareResult.ok) {
        sfx.playWinChime();
        notify(
          shareResult.method === 'files'
            ? 'Shared Chess Wrapped card!'
            : 'Shared Chess Wrapped link!',
          'lime',
        );
      } else if (shareResult.method !== 'cancelled') {
        notify(shareResult.error || 'Failed to share Wrapped card', 'red');
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }
      const message =
        err instanceof Error && err.message ? err.message : 'Failed to share Wrapped card';
      notify(message, 'red');
    } finally {
      exportingRef.current = false;
      if (!unmountedRef.current) {
        setExportingAction(null);
      }
    }
  };

  const handleReplay = () => {
    sfx.playPieceSnap();
    onReplayStory();
  };

  const handleCompareRivalry = () => {
    sfx.playClockTick();
    if (onCompareRivalry) {
      onCompareRivalry(stats);
    } else {
      setInlineStatus({
        text: 'Rivalry comparison ready — open 2P Rivalry mode to compare',
        tone: 'amber',
      });
    }
  };

  const handleBack = () => {
    sfx.playClockTick();
    onBackHome();
  };

  const inlineStatusToneClass: Record<InlineStatus['tone'], string> = {
    lime: 'bg-limeclock/15 border-limeclock text-limeclock',
    red: 'bg-flagred/15 border-flagred text-flagred',
    amber: 'bg-blitzamber/15 border-blitzamber text-blitzamber',
  };

  return (
    <section
      data-testid="bento-preview"
      data-theme={theme.id}
      className="max-w-6xl mx-auto animate-slide-in"
    >
      {stats.truncated && (
        <div
          data-testid="truncation-warning-banner"
          role="status"
          className="mb-4 px-4 py-2.5 bg-blitzamber/15 border-2 border-blitzamber text-blitzamber font-mono text-xs font-bold uppercase tracking-wider rounded-sm text-center"
        >
          ARCHIVE CAPPED: SUMMARY COMPUTED FROM YOUR{' '}
          {(stats.truncationLimit ?? DEFAULT_MAX_GAMES).toLocaleString('en-US')} MOST RECENT{' '}
          {stats.year} GAMES
        </div>
      )}
      {/* 2-Column Studio Split: Bento Card LEFT, Theme Picker & Controls RIGHT (md+) */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-6 lg:gap-8 items-start">
        {/* Left Column: Live Bento Card / 9:16 Story Frame */}
        <div className="md:col-span-7 lg:col-span-8 flex justify-center min-w-0">
          <div className="w-full max-w-[660px] min-w-0">
            {previewRatio === '9:16' ? (
              <div
                data-testid="bento-story-frame"
                style={{
                  backgroundColor: theme.bg,
                  color: theme.text,
                  borderColor: theme.outerBorder,
                  boxShadow: `6px 6px 0 ${theme.outerBorder}`,
                }}
                className="w-full rounded-sm border-2 p-5 sm:p-6 transition-colors duration-200"
              >
                {/* 9:16 Top Story Header */}
                <div className="text-center pb-5 pt-1 overflow-visible">
                  <div className="font-mono text-xs uppercase tracking-[0.25em] opacity-80 mb-1.5">
                    MY {stats.year} IN 64 SQUARES
                  </div>
                  <div className="min-w-0 overflow-hidden">
                    <FitText
                      className="font-serif italic text-4xl sm:text-5xl leading-none"
                      align="center"
                      minFontSizePx={18}
                      maxFontSizePx={48}
                      italicPadPx={8}
                    >
                      {copy.archetypeTitle}
                    </FitText>
                  </div>
                  <p
                    style={{ color: theme.muted }}
                    className="font-sans text-xs sm:text-sm mt-2.5 max-w-lg mx-auto"
                  >
                    {copy.storyVerdict}
                  </p>
                </div>

                {/* Embedded 1:1 Bento Card (no duplicate shadow) */}
                <BentoCard
                  stats={stats}
                  themeId={themeId}
                  copyMode={copyMode}
                  spotlight={spotlight}
                  showShadow={false}
                />

                {/* 9:16 Bottom Story Footer with Scannable QR Code */}
                <div className="pt-5 pb-1 flex items-center justify-between gap-4 px-1">
                  <div className="min-w-0 flex-1">
                    <div className="font-mono text-xs font-bold uppercase tracking-widest">
                      {SITE_DISPLAY_HOST}
                    </div>
                    <div className="font-mono text-[10px] opacity-75 uppercase mt-0.5">
                      ZERO LOGIN • CHESS.COM + LICHESS
                    </div>
                    <div
                      style={{ color: theme.muted }}
                      className="font-mono text-[10px] mt-1 truncate max-w-[220px] sm:max-w-[380px]"
                      title={shareUrl}
                    >
                      {shareUrl}
                    </div>
                  </div>

                  <div className="shrink-0">
                    <QrCodeSvg
                      url={shareUrl}
                      fgColor={qrColors.fgColor}
                      bgColor={qrColors.bgColor}
                      size={72}
                      label={`Shareable QR code for ${stats.displayName}`}
                      testId="bento-story-qr"
                    />
                  </div>
                </div>
              </div>
            ) : (
              <BentoCard
                stats={stats}
                themeId={themeId}
                copyMode={copyMode}
                spotlight={spotlight}
                showShadow={true}
              />
            )}
          </div>
        </div>

        {/* Right Column: Sticky Theme Picker, Controls & Export Actions */}
        <aside className="md:col-span-5 lg:col-span-4 md:sticky md:top-24 space-y-4">
          <div className="bg-neutral-950 border-2 border-neutral-800 p-4 rounded-sm space-y-4">
            {/* Compact 2-Column Quick Theme Picker */}
            <div className="space-y-2">
              <span className="font-mono text-[10px] text-neutral-400 uppercase tracking-widest block">
                Theme
              </span>
              <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Bento theme">
                {THEME_ORDER.map((id) => {
                  const preset = THEMES[id];
                  const isSelected = id === themeId;
                  return (
                    <button
                      key={id}
                      type="button"
                      data-testid={`bento-theme-btn-${id}`}
                      aria-pressed={isSelected}
                      onClick={() => handleThemeSelect(id)}
                      style={
                        isSelected
                          ? {
                              backgroundColor: preset.limeBg,
                              color: preset.limeText,
                              borderColor: preset.outerBorder,
                            }
                          : {
                              backgroundColor: preset.bg,
                              color: preset.text,
                              borderColor: preset.border,
                            }
                      }
                      className="px-2.5 py-2 font-mono text-[10px] font-bold uppercase rounded-sm border-2 transition-all cursor-pointer truncate text-left"
                    >
                      {preset.name}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Ratio & Tone */}
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5 pt-3 border-t border-neutral-800">
              <div className="space-y-1.5">
                <span className="font-mono text-[10px] text-neutral-400 uppercase tracking-widest block">
                  Format
                </span>
                <div
                  className="flex items-center bg-neutral-900 border-2 border-neutral-700 rounded-sm p-0.5"
                  role="group"
                  aria-label="Preview aspect ratio"
                >
                  <button
                    type="button"
                    data-testid="bento-ratio-btn-1-1"
                    aria-pressed={previewRatio === '1:1'}
                    onClick={() => handleRatioSelect('1:1')}
                    className={`flex-1 px-2 py-1.5 font-mono text-[10px] font-bold uppercase rounded-sm transition-colors cursor-pointer ${
                      previewRatio === '1:1'
                        ? 'bg-limeclock text-pitch'
                        : 'text-neutral-400 hover:text-ivory'
                    }`}
                  >
                    1:1 Square
                  </button>
                  <button
                    type="button"
                    data-testid="bento-ratio-btn-9-16"
                    aria-pressed={previewRatio === '9:16'}
                    onClick={() => handleRatioSelect('9:16')}
                    className={`flex-1 px-2 py-1.5 font-mono text-[10px] font-bold uppercase rounded-sm transition-colors cursor-pointer ${
                      previewRatio === '9:16'
                        ? 'bg-limeclock text-pitch'
                        : 'text-neutral-400 hover:text-ivory'
                    }`}
                  >
                    9:16 Story
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="font-mono text-[10px] text-neutral-400 uppercase tracking-widest block">
                  Tone
                </span>
                <div
                  className="flex items-center bg-neutral-900 border-2 border-neutral-700 rounded-sm p-0.5"
                  role="group"
                  aria-label="Copy mode"
                >
                  <button
                    type="button"
                    data-testid="bento-copy-mode-roast"
                    aria-pressed={copyMode === 'roast'}
                    onClick={() => handleCopyModeSelect('roast')}
                    className={`flex-1 px-2 py-1.5 font-mono text-[10px] font-bold uppercase rounded-sm transition-colors cursor-pointer ${
                      copyMode === 'roast'
                        ? 'bg-flagred text-pitch'
                        : 'text-neutral-400 hover:text-ivory'
                    }`}
                  >
                    Roast Mode
                  </button>
                  <button
                    type="button"
                    data-testid="bento-copy-mode-clean"
                    aria-pressed={copyMode === 'clean'}
                    onClick={() => handleCopyModeSelect('clean')}
                    className={`flex-1 px-2 py-1.5 font-mono text-[10px] font-bold uppercase rounded-sm transition-colors cursor-pointer ${
                      copyMode === 'clean'
                        ? 'bg-ivory text-pitch'
                        : 'text-neutral-400 hover:text-ivory'
                    }`}
                  >
                    Clean Mode
                  </button>
                </div>
              </div>
            </div>

            {/* Spotlight Metric (2x2 grid) */}
            <div className="space-y-1.5 pt-3 border-t border-neutral-800">
              <span className="font-mono text-[10px] text-neutral-400 uppercase tracking-widest block">
                Spotlight
              </span>
              <div
                className="grid grid-cols-2 gap-1.5"
                role="group"
                aria-label="Spotlight tile metric"
              >
                {SPOTLIGHT_OPTIONS.map((option) => {
                  const isSelected = spotlight === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      data-testid={`bento-spotlight-btn-${option.id}`}
                      aria-pressed={isSelected}
                      onClick={() => handleSpotlightSelect(option.id)}
                      className={`px-2 py-1.5 font-mono text-[10px] font-bold uppercase rounded-sm border transition-colors cursor-pointer truncate ${
                        isSelected
                          ? 'bg-cobalt text-ivory border-ivory'
                          : 'bg-neutral-900 text-neutral-400 border-neutral-700 hover:text-ivory hover:border-neutral-500'
                      }`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Inline Accessible Fallback Status */}
          {inlineStatus && (
            <div
              role="status"
              data-testid="bento-inline-status"
              className={`px-4 py-2.5 border-2 rounded-sm font-mono text-xs font-bold uppercase tracking-wider text-center ${inlineStatusToneClass[inlineStatus.tone]}`}
            >
              {inlineStatus.text}
            </div>
          )}

          {/* Export & Share Actions */}
          <div className="bg-neutral-950 border-2 border-neutral-800 p-4 rounded-sm space-y-2.5">
            <button
              type="button"
              data-testid="download-png-1-1-btn"
              disabled={isExporting}
              onClick={() => void handleExportPng('1:1')}
              className="w-full px-4 py-3 bg-limeclock text-pitch font-mono text-xs font-bold uppercase tracking-wider rounded-sm brutal-btn cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center justify-center gap-1.5"
            >
              {exportingAction === '1:1' ? (
                'Exporting…'
              ) : (
                <>
                  <DownloadIcon className="w-3.5 h-3.5 shrink-0" />
                  <span>Download 1:1 PNG (1080×1080)</span>
                </>
              )}
            </button>

            <button
              type="button"
              data-testid="download-png-9-16-btn"
              disabled={isExporting}
              onClick={() => void handleExportPng('9:16')}
              className="w-full px-4 py-3 bg-cobalt text-ivory font-mono text-xs font-bold uppercase tracking-wider rounded-sm brutal-btn cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center justify-center gap-1.5"
            >
              {exportingAction === '9:16' ? (
                'Exporting…'
              ) : (
                <>
                  <DownloadIcon className="w-3.5 h-3.5 shrink-0" />
                  <span>Download 9:16 Story PNG (1080×1920)</span>
                </>
              )}
            </button>

            <div className={`grid gap-2 ${webShareAvailable ? 'grid-cols-2' : 'grid-cols-1'}`}>
              <button
                type="button"
                data-testid="copy-share-link-btn"
                onClick={() => void handleCopyLink()}
                className="px-3 py-2.5 bg-neutral-900 border-2 border-ivory hover:border-limeclock text-ivory font-mono text-[11px] font-bold uppercase tracking-wider rounded-sm transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5"
              >
                {copiedLink ? (
                  <>
                    <CheckIcon className="w-3.5 h-3.5 shrink-0" />
                    <span className="sr-only">✓ </span>
                    <span>Link Copied</span>
                  </>
                ) : (
                  <>
                    <LinkIcon className="w-3.5 h-3.5 shrink-0" />
                    <span>Copy Share Link</span>
                  </>
                )}
              </button>

              {webShareAvailable && (
                <button
                  type="button"
                  data-testid="web-share-btn"
                  disabled={isExporting}
                  onClick={() => void handleWebShare()}
                  className="px-3 py-2.5 bg-blitzamber text-pitch font-mono text-[11px] font-bold uppercase tracking-wider rounded-sm brutal-btn cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center justify-center gap-1.5"
                >
                  {exportingAction === 'share' ? (
                    'Sharing…'
                  ) : (
                    <>
                      <ExternalLinkIcon className="w-3.5 h-3.5 shrink-0" />
                      <span>Share Card</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>

          {/* Secondary Navigation */}
          <div className="flex flex-col gap-2">
            <button
              type="button"
              data-testid="compare-rivalry-btn"
              onClick={handleCompareRivalry}
              className="w-full px-4 py-2.5 bg-neutral-900 border-2 border-neutral-700 hover:border-blitzamber text-ivory font-mono text-xs font-bold uppercase tracking-wider rounded-sm transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5"
            >
              <SwordsIcon className="w-3.5 h-3.5 shrink-0" />
              <span>Compare in Rivalry Mode</span>
            </button>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                data-testid="replay-story-btn"
                onClick={handleReplay}
                className="px-3 py-2 bg-neutral-900 border-2 border-neutral-700 hover:border-limeclock text-ivory font-mono text-[11px] font-bold uppercase tracking-wider rounded-sm transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5"
              >
                <RefreshIcon className="w-3.5 h-3.5 shrink-0" />
                <span>Replay 7-Slide Story</span>
              </button>

              <button
                type="button"
                data-testid="back-home-btn"
                onClick={handleBack}
                className="px-3 py-2 bg-neutral-900 border-2 border-neutral-700 hover:border-ivory text-ivory font-mono text-[11px] font-bold uppercase tracking-wider rounded-sm transition-colors cursor-pointer"
              >
                + Run Another Player
              </button>
            </div>
          </div>
        </aside>
      </div>
    </section>
  );
}
