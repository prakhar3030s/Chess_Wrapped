import { useState } from 'react';
import { THEME_ORDER, THEMES } from '../themes/tokens.js';
import type {
  ChessWrappedStats,
  CopyMode,
  PreviewRatio,
  SpotlightMetricId,
  ThemeId,
} from '../types/index.js';
import { getBentoCopyConfig } from '../utils/bentoCopy.js';
import { getQrThemeColors } from '../utils/qrCode.js';
import { sfx } from '../utils/sfx.js';
import { BentoCard } from './BentoCard.js';
import { QrCodeSvg } from './QrCodeSvg.js';
import {
  ExpandableScreen,
  ExpandableScreenContent,
  ExpandableScreenTrigger,
  useExpandableScreen,
} from './ui/ExpandableScreen.js';

export interface ThemeStudioModalProps {
  stats: ChessWrappedStats;
  themeId: ThemeId;
  previewRatio: PreviewRatio;
  copyMode: CopyMode;
  spotlight: SpotlightMetricId;
  shareUrl: string;
  onSelectTheme: (themeId: ThemeId) => void;
  onSelectRatio: (ratio: PreviewRatio) => void;
  onSelectCopyMode: (mode: CopyMode) => void;
}

const CLASSIC_THEME_IDS: readonly ThemeId[] = ['neon', 'editorial', 'felt', 'midnight'];
const EDITORIAL_POP_IDS: readonly ThemeId[] = THEME_ORDER.filter(
  (id) => !CLASSIC_THEME_IDS.includes(id),
);

function layoutBadgeLabel(id: ThemeId): string {
  switch (THEMES[id].layoutArchetype) {
    case 'pop-bento':
      return 'Pop Bento';
    case 'hero-grid':
      return 'Hero Grid';
    case 'editorial-poster':
      return 'Poster';
    case 'carbon-glass':
      return 'Glass Grid';
    default:
      return 'Brutalist';
  }
}

function ThemeSwatchDots({ themeId }: { themeId: ThemeId }) {
  const t = THEMES[themeId];
  return (
    <span className="inline-flex items-center gap-1 shrink-0" aria-hidden="true">
      <span
        style={{ backgroundColor: t.bg, borderColor: 'rgba(255,255,255,0.25)' }}
        className="w-3 h-3 rounded-full border"
      />
      <span style={{ backgroundColor: t.limeBg }} className="w-3 h-3 rounded-full" />
      <span
        style={{
          backgroundColor: t.accentTileBg ?? t.redBg,
        }}
        className="w-3 h-3 rounded-full"
      />
    </span>
  );
}

function ThemeStudioInner({
  stats,
  themeId,
  previewRatio,
  copyMode,
  spotlight,
  shareUrl,
  onSelectTheme,
  onSelectRatio,
  onSelectCopyMode,
}: ThemeStudioModalProps) {
  const { setExpanded } = useExpandableScreen();
  const [deviceView, setDeviceView] = useState<'desktop' | 'tablet'>('desktop');
  const activeTheme = THEMES[themeId];
  const copy = getBentoCopyConfig(stats, copyMode);
  const qrColors = getQrThemeColors(activeTheme);

  const pickTheme = (id: ThemeId) => {
    sfx.playClockTick();
    onSelectTheme(id);
  };

  const renderDesktopThemeItem = (id: ThemeId) => {
    const preset = THEMES[id];
    const isSelected = id === themeId;
    return (
      <button
        key={id}
        type="button"
        data-testid={`studio-theme-option-${id}`}
        aria-pressed={isSelected}
        onClick={() => pickTheme(id)}
        className={`w-full text-left px-3 py-2.5 rounded-xl border transition-all flex items-center justify-between gap-2.5 cursor-pointer ${
          isSelected
            ? 'bg-neutral-800 border-limeclock text-ivory shadow-[0_0_0_1px_#C8F92E]'
            : 'bg-neutral-900/70 border-neutral-800 hover:border-neutral-600 text-neutral-200'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <ThemeSwatchDots themeId={id} />
          <div className="min-w-0">
            <div className="font-sans font-bold text-sm truncate">{preset.name}</div>
            <div className="font-mono text-[10px] uppercase tracking-wider text-neutral-400">
              {layoutBadgeLabel(id)}
            </div>
          </div>
        </div>
        {isSelected && (
          <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded-full bg-limeclock text-pitch shrink-0">
            ACTIVE
          </span>
        )}
      </button>
    );
  };

  const cardPreview =
    previewRatio === '9:16' ? (
      <div
        style={{
          backgroundColor: activeTheme.bg,
          color: activeTheme.text,
          borderColor: activeTheme.outerBorder,
        }}
        className="w-full max-w-[360px] mx-auto rounded-xl border-2 p-4 space-y-3"
      >
        <div className="text-center">
          <div
            style={{ color: activeTheme.muted }}
            className="font-mono text-[9px] uppercase tracking-[0.22em]"
          >
            MY {stats.year} IN 64 SQUARES
          </div>
          <div
            style={{ color: activeTheme.bannerText }}
            className="font-serif italic text-2xl leading-tight mt-0.5"
          >
            {copy.archetypeTitle}
          </div>
        </div>
        <BentoCard
          stats={stats}
          themeId={themeId}
          copyMode={copyMode}
          spotlight={spotlight}
          showShadow={false}
          testId="studio-mockup-card"
        />
        <div className="flex items-center justify-between pt-1">
          <div className="font-mono text-[10px] font-bold uppercase tracking-widest">
            CHESSWRAPPED.COM
          </div>
          <QrCodeSvg
            url={shareUrl}
            fgColor={qrColors.fgColor}
            bgColor={qrColors.bgColor}
            size={44}
            testId="studio-mockup-qr"
          />
        </div>
      </div>
    ) : (
      <div className="w-full max-w-[540px] mx-auto">
        <BentoCard
          stats={stats}
          themeId={themeId}
          copyMode={copyMode}
          spotlight={spotlight}
          showShadow={false}
          testId="studio-mockup-card"
        />
      </div>
    );

  return (
    <div className="flex flex-col h-full bg-[#0A0A0B] text-ivory">
      {/* Sticky Top Navbar (always visible; holds horizontal theme picker on phone < md) */}
      <div className="shrink-0 border-b border-neutral-800 bg-neutral-950/95 backdrop-blur px-4 py-3 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3 pr-24">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="font-mono text-[11px] font-bold uppercase tracking-widest px-2 py-0.5 rounded-full bg-limeclock text-pitch shrink-0">
              THEME STUDIO
            </span>
            <span className="font-sans font-bold text-sm sm:text-base truncate">
              {activeTheme.name}
            </span>
          </div>

          <div className="hidden sm:flex items-center gap-2">
            {/* Desktop/Tablet Mockup Toggle */}
            <div className="hidden md:flex bg-neutral-900 border border-neutral-700 rounded-full p-0.5">
              <button
                type="button"
                data-testid="studio-device-desktop"
                aria-pressed={deviceView === 'desktop'}
                onClick={() => setDeviceView('desktop')}
                className={`px-2.5 py-1 rounded-full font-mono text-[10px] font-bold uppercase cursor-pointer transition-colors ${
                  deviceView === 'desktop'
                    ? 'bg-ivory text-pitch'
                    : 'text-neutral-400 hover:text-ivory'
                }`}
              >
                Desktop
              </button>
              <button
                type="button"
                data-testid="studio-device-tablet"
                aria-pressed={deviceView === 'tablet'}
                onClick={() => setDeviceView('tablet')}
                className={`px-2.5 py-1 rounded-full font-mono text-[10px] font-bold uppercase cursor-pointer transition-colors ${
                  deviceView === 'tablet'
                    ? 'bg-ivory text-pitch'
                    : 'text-neutral-400 hover:text-ivory'
                }`}
              >
                Tablet
              </button>
            </div>

            <button
              type="button"
              data-testid="studio-apply-btn"
              onClick={() => {
                sfx.playPieceSnap();
                setExpanded(false);
              }}
              className="px-3.5 py-1 rounded-full bg-limeclock text-pitch font-mono text-[11px] font-bold uppercase cursor-pointer hover:opacity-90 transition-opacity"
            >
              Done ✓
            </button>
          </div>
        </div>

        {/* Phone-only Navbar Theme Picker (< md) */}
        <nav
          data-testid="studio-mobile-theme-nav"
          aria-label="Mobile theme picker"
          className="md:hidden flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5"
        >
          {THEME_ORDER.map((id) => {
            const preset = THEMES[id];
            const isSelected = id === themeId;
            return (
              <button
                key={id}
                type="button"
                data-testid={`studio-mobile-theme-${id}`}
                aria-pressed={isSelected}
                onClick={() => pickTheme(id)}
                className={`shrink-0 inline-flex items-center gap-2 px-3 py-1.5 rounded-full border font-mono text-[11px] font-bold uppercase cursor-pointer transition-colors ${
                  isSelected
                    ? 'bg-limeclock text-pitch border-limeclock'
                    : 'bg-neutral-900 text-neutral-200 border-neutral-700'
                }`}
              >
                <ThemeSwatchDots themeId={id} />
                <span>{preset.name}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Main Split Content: Live Mockup LEFT, Theme Picker Sidebar RIGHT (md+) */}
      <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
        {/* Left Stage: Live Mockup inside Computer/Tablet Frame */}
        <div
          data-testid="studio-mockup-stage"
          className="flex-1 min-h-0 overflow-y-auto bg-[#070709] bg-chess-grid p-4 sm:p-6 md:p-8 flex items-start md:items-center justify-center"
        >
          <div
            data-testid="studio-device-frame"
            data-device={deviceView}
            className={`w-full transition-all duration-300 ${
              deviceView === 'tablet' ? 'max-w-[540px]' : 'max-w-[780px]'
            }`}
          >
            {/* Computer / Tablet Frame Bezel (md+) */}
            <div className="rounded-none md:rounded-2xl md:border md:border-neutral-700 md:bg-neutral-900/90 md:shadow-2xl overflow-hidden">
              {deviceView === 'desktop' ? (
                <div className="hidden md:flex items-center justify-between px-4 py-2.5 bg-neutral-900 border-b border-neutral-800">
                  <div className="flex items-center gap-1.5" aria-hidden="true">
                    <span className="w-2.5 h-2.5 rounded-full bg-flagred/80" />
                    <span className="w-2.5 h-2.5 rounded-full bg-blitzamber/80" />
                    <span className="w-2.5 h-2.5 rounded-full bg-limeclock/80" />
                  </div>
                  <div className="font-mono text-[11px] text-neutral-400 px-4 py-0.5 rounded-md bg-neutral-950 border border-neutral-800 truncate max-w-[60%]">
                    chesswrapped.com/?theme={themeId}
                  </div>
                  <span className="font-mono text-[10px] uppercase text-neutral-500">
                    {previewRatio}
                  </span>
                </div>
              ) : (
                <div className="hidden md:flex items-center justify-center py-2 bg-neutral-900 border-b border-neutral-800">
                  <span className="w-12 h-1 rounded-full bg-neutral-700" aria-hidden="true" />
                </div>
              )}

              <div className="p-0 md:p-6 bg-transparent md:bg-[#0B0B0D]">{cardPreview}</div>
            </div>

            {/* Mobile Done button */}
            <div className="md:hidden pt-4 pb-6 flex justify-center">
              <button
                type="button"
                onClick={() => {
                  sfx.playPieceSnap();
                  setExpanded(false);
                }}
                className="px-6 py-2.5 rounded-full bg-limeclock text-pitch font-mono text-xs font-bold uppercase tracking-wider cursor-pointer"
              >
                Use {activeTheme.name} ✓
              </button>
            </div>
          </div>
        </div>

        {/* Right Sidebar: Desktop & Tablet Theme Switcher */}
        <aside
          data-testid="studio-desktop-sidebar"
          className="hidden md:flex md:flex-col w-80 lg:w-96 shrink-0 border-l border-neutral-800 bg-neutral-950 p-4 overflow-y-auto space-y-5"
        >
          {/* Ratio & Tone Quick Controls */}
          <div className="grid grid-cols-2 gap-2">
            <div className="flex bg-neutral-900 border border-neutral-800 rounded-lg p-0.5">
              <button
                type="button"
                onClick={() => onSelectRatio('1:1')}
                className={`flex-1 py-1.5 rounded-md font-mono text-[10px] font-bold uppercase cursor-pointer ${
                  previewRatio === '1:1' ? 'bg-limeclock text-pitch' : 'text-neutral-400'
                }`}
              >
                1:1
              </button>
              <button
                type="button"
                onClick={() => onSelectRatio('9:16')}
                className={`flex-1 py-1.5 rounded-md font-mono text-[10px] font-bold uppercase cursor-pointer ${
                  previewRatio === '9:16' ? 'bg-limeclock text-pitch' : 'text-neutral-400'
                }`}
              >
                9:16
              </button>
            </div>
            <div className="flex bg-neutral-900 border border-neutral-800 rounded-lg p-0.5">
              <button
                type="button"
                onClick={() => onSelectCopyMode('roast')}
                className={`flex-1 py-1.5 rounded-md font-mono text-[10px] font-bold uppercase cursor-pointer ${
                  copyMode === 'roast' ? 'bg-flagred text-ivory' : 'text-neutral-400'
                }`}
              >
                Roast
              </button>
              <button
                type="button"
                onClick={() => onSelectCopyMode('clean')}
                className={`flex-1 py-1.5 rounded-md font-mono text-[10px] font-bold uppercase cursor-pointer ${
                  copyMode === 'clean' ? 'bg-ivory text-pitch' : 'text-neutral-400'
                }`}
              >
                Clean
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <div className="font-mono text-[10px] font-bold uppercase tracking-widest text-neutral-400 px-1">
              Pop &amp; Editorial Styles ({EDITORIAL_POP_IDS.length})
            </div>
            <div className="space-y-1.5">{EDITORIAL_POP_IDS.map(renderDesktopThemeItem)}</div>
          </div>

          <div className="space-y-2">
            <div className="font-mono text-[10px] font-bold uppercase tracking-widest text-neutral-400 px-1">
              Classic Brutalist ({CLASSIC_THEME_IDS.length})
            </div>
            <div className="space-y-1.5">{CLASSIC_THEME_IDS.map(renderDesktopThemeItem)}</div>
          </div>
        </aside>
      </div>
    </div>
  );
}

export function ThemeStudioModal(props: ThemeStudioModalProps) {
  const activeTheme = THEMES[props.themeId];

  return (
    <ExpandableScreen
      layoutId="bento-theme-studio"
      triggerRadius="999px"
      contentRadius="0px"
      animationDuration={0.32}
      lockScroll
    >
      <ExpandableScreenTrigger>
        <button
          type="button"
          data-testid="open-theme-studio-btn"
          className="inline-flex items-center gap-2.5 px-4 py-2 bg-neutral-900 hover:bg-neutral-800 border-2 border-limeclock text-ivory font-mono text-xs font-bold uppercase tracking-wider cursor-pointer transition-colors shadow-[3px_3px_0px_#C8F92E]"
        >
          <ThemeSwatchDots themeId={props.themeId} />
          <span>Theme Studio: {activeTheme.name}</span>
          <span aria-hidden="true" className="text-limeclock">
            ⤢
          </span>
        </button>
      </ExpandableScreenTrigger>

      <ExpandableScreenContent
        testId="expandable-theme-screen"
        ariaLabel="Bento Card Theme Studio"
        closeButtonLabel="Close theme studio"
        className="bg-[#0A0A0B]"
      >
        <ThemeStudioInner {...props} />
      </ExpandableScreenContent>
    </ExpandableScreen>
  );
}
