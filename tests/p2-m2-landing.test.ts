import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LandingView } from '../src/components/LandingView.js';
import { LoadingOverlay } from '../src/components/LoadingOverlay.js';
import { Navbar } from '../src/components/Navbar.js';
import { SAMPLE_LEGENDS } from '../src/data/sampleLegends.js';
import { PALETTE } from '../src/themes/tokens.js';
import { sfx } from '../src/utils/sfx.js';

function readSrcIndexCss(): string {
  const proc = (
    globalThis as {
      process?: {
        cwd: () => string;
        getBuiltinModule?: (id: string) => unknown;
      };
    }
  ).process;
  const fs = proc?.getBuiltinModule?.('node:fs') as
    { readFileSync: (filePath: string, encoding: string) => string } | undefined;
  const path = proc?.getBuiltinModule?.('node:path') as
    { resolve: (...segments: string[]) => string } | undefined;
  if (!fs || !path) {
    throw new Error('node:fs / node:path builtins unavailable in test runtime');
  }
  return fs.readFileSync(path.resolve(proc!.cwd(), 'src', 'index.css'), 'utf8');
}

describe('P2-M2: CSS Tokens, Brutalist Classes & Animations (src/index.css)', () => {
  it('preserves Phase 1 @fontsource imports, CSS custom properties, PALETTE hexes, and adds Phase 2 classes', () => {
    const css = readSrcIndexCss();
    const cssLower = css.toLowerCase();

    for (const pkg of [
      '@fontsource/syne/700.css',
      '@fontsource/syne/800.css',
      '@fontsource/space-grotesk/500.css',
      '@fontsource/space-grotesk/700.css',
      '@fontsource/jetbrains-mono/500.css',
      '@fontsource/jetbrains-mono/700.css',
      '@fontsource/instrument-serif/400.css',
      '@fontsource/instrument-serif/400-italic.css',
    ]) {
      expect(css).toContain(pkg);
    }

    for (const cssVar of ['--font-display', '--font-sans', '--font-mono', '--font-serif']) {
      expect(css).toContain(cssVar);
    }

    for (const hex of Object.values(PALETTE)) {
      expect(cssLower).toContain(hex.toLowerCase());
    }

    for (const selector of [
      '.brutal-box',
      '.brutal-box-lime',
      '.brutal-btn',
      '.brutal-card-dark',
      '.bg-chess-grid',
      '.animate-blink',
      '.animate-slide-in',
      '.animate-alert-border',
    ]) {
      expect(css).toContain(selector);
    }

    expect(css).toContain('blinkCursor');
    expect(css).toContain('slideInUp');
    expect(css).toContain('pulseBorder');
  });
});

describe('P2-M2: Navbar Component', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders brand year, mode pills with active state, and toggles SFX state', () => {
    const onGoHome = vi.fn();
    const onToggleSfx = vi.fn();
    const onRivalryClick = vi.fn();

    const { rerender } = render(
      createElement(Navbar, {
        year: 2026,
        sfxEnabled: false,
        onToggleSfx,
        onGoHome,
        onRivalryClick,
      }),
    );

    const homeBtn = screen.getByTestId('nav-home-btn');
    expect(homeBtn).toHaveTextContent('♞');
    expect(homeBtn).toHaveTextContent('CHESS WRAPPED // 2026');
    expect(homeBtn).toHaveTextContent('64 SQUARES • ZERO LOGIN');

    fireEvent.click(homeBtn);
    expect(onGoHome).toHaveBeenCalledTimes(1);

    const soloBtn = screen.getByTestId('nav-solo-btn');
    expect(soloBtn).toHaveTextContent('Solo Wrapped');
    expect(soloBtn).toHaveAttribute('aria-current', 'page');

    const rivalryBtn = screen.getByTestId('nav-rivalry-btn');
    expect(rivalryBtn).toHaveTextContent('2P Rivalry');
    expect(rivalryBtn).not.toHaveTextContent('Phase 4');
    fireEvent.click(rivalryBtn);
    expect(onRivalryClick).toHaveBeenCalledTimes(1);

    const sfxBtn = screen.getByTestId('sfx-toggle-btn');
    expect(sfxBtn).toHaveAttribute('aria-pressed', 'false');
    expect(sfxBtn).toHaveTextContent('🔇 SFX: OFF');
    fireEvent.click(sfxBtn);
    expect(onToggleSfx).toHaveBeenCalledTimes(1);

    rerender(
      createElement(Navbar, {
        year: 2025,
        sfxEnabled: true,
        onToggleSfx,
        onGoHome,
        activeMode: 'rivalry',
      }),
    );

    expect(screen.getByTestId('nav-home-btn')).toHaveTextContent('CHESS WRAPPED // 2025');
    expect(screen.getByTestId('nav-rivalry-btn')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByTestId('sfx-toggle-btn')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('sfx-toggle-btn')).toHaveTextContent('🔊 SFX: ON');
  });
});

describe('P2-M2: LoadingOverlay Component', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('returns null when closed and renders dialog with defaults when open', () => {
    const onCancel = vi.fn();
    const { container, rerender } = render(
      createElement(LoadingOverlay, {
        isOpen: false,
        year: 2026,
        timeZone: 'America/New_York',
        progress: null,
        onCancel,
      }),
    );

    expect(container.firstChild).toBeNull();
    expect(screen.queryByTestId('loading-overlay')).toBeNull();

    rerender(
      createElement(LoadingOverlay, {
        isOpen: true,
        year: 2026,
        timeZone: 'America/New_York',
        progress: null,
        onCancel,
      }),
    );

    const dialog = screen.getByTestId('loading-overlay');
    expect(dialog).toHaveAttribute('role', 'dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveTextContent('FETCHING 2026 ARCHIVES...');
    expect(dialog).toHaveTextContent('Connecting to public Chess.com & Lichess endpoints...');
    expect(dialog).toHaveTextContent('0 GAMES PARSED');
    expect(dialog).toHaveTextContent('America/New_York');
    expect(screen.getByTestId('loader-clock')).toHaveTextContent('00:00.0');

    const progressBar = screen.getByRole('progressbar').firstElementChild as HTMLElement;
    expect(progressBar.style.width).toBe('10%');

    fireEvent.click(screen.getByTestId('loader-cancel-btn'));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('renders live progress payload, clamps minimum bar width to 8%, ticks clock, and cleans up intervals', () => {
    const clearIntervalSpy = vi.spyOn(window, 'clearInterval');
    const onCancel = vi.fn();

    const { rerender, unmount } = render(
      createElement(LoadingOverlay, {
        isOpen: true,
        year: 2025,
        timeZone: 'Asia/Kolkata',
        progress: {
          phase: 'fetching_chesscom',
          message: 'Fetching Chess.com 2025/08...',
          gamesParsed: 1420,
          pct: 2,
        },
        onCancel,
      }),
    );

    expect(screen.getByTestId('loading-overlay')).toHaveTextContent('FETCHING 2025 ARCHIVES...');
    expect(screen.getByTestId('loading-overlay')).toHaveTextContent(
      'Fetching Chess.com 2025/08...',
    );
    expect(screen.getByTestId('loading-overlay')).toHaveTextContent('1,420 GAMES PARSED');
    expect(screen.getByTestId('loading-overlay')).toHaveTextContent('Asia/Kolkata');

    const barEl = screen.getByRole('progressbar').firstElementChild as HTMLElement;
    expect(barEl.style.width).toBe('8%');

    act(() => {
      vi.advanceTimersByTime(1250);
    });
    expect(screen.getByTestId('loader-clock')).toHaveTextContent('00:01.2');

    rerender(
      createElement(LoadingOverlay, {
        isOpen: true,
        year: 2025,
        timeZone: 'Asia/Kolkata',
        progress: {
          phase: 'aggregating',
          message: 'Aggregating stats...',
          gamesParsed: 2500,
          pct: 90,
        },
        onCancel,
      }),
    );
    expect((screen.getByRole('progressbar').firstElementChild as HTMLElement).style.width).toBe(
      '90%',
    );

    // Closing cleans up active interval
    rerender(
      createElement(LoadingOverlay, {
        isOpen: false,
        year: 2025,
        timeZone: 'Asia/Kolkata',
        progress: null,
        onCancel,
      }),
    );
    expect(clearIntervalSpy).toHaveBeenCalled();

    // Reopening starts clock cleanly at 00:00.0 and unmounting clears interval
    const prevCalls = clearIntervalSpy.mock.calls.length;
    rerender(
      createElement(LoadingOverlay, {
        isOpen: true,
        year: 2025,
        timeZone: 'Asia/Kolkata',
        progress: null,
        onCancel,
      }),
    );
    expect(screen.getByTestId('loader-clock')).toHaveTextContent('00:00.0');
    unmount();
    expect(clearIntervalSpy.mock.calls.length).toBeGreaterThan(prevCalls);
  });
});

describe('P2-M2: LandingView Component', () => {
  beforeEach(() => {
    sfx.setEnabled(false);
    sfx.dispose();
  });

  afterEach(() => {
    cleanup();
    sfx.setEnabled(false);
    sfx.dispose();
    vi.restoreAllMocks();
  });

  it('renders hero, controlled lookup inputs, year selector, timezone badge, and error alert', () => {
    const onChessComChange = vi.fn();
    const onLichessChange = vi.fn();
    const onSeasonYearChange = vi.fn();
    const onSubmit = vi.fn((e: React.FormEvent<HTMLFormElement>) => e.preventDefault());
    const onSelectLegend = vi.fn();

    const { rerender } = render(
      createElement(LandingView, {
        chessComInput: 'Hikaru',
        lichessInput: 'GMHikaru',
        seasonYear: 2026,
        timeZone: 'America/New_York',
        errorMessage: null,
        isLoading: false,
        onChessComChange,
        onLichessChange,
        onSeasonYearChange,
        onSubmit,
        onSelectLegend,
      }),
    );

    expect(screen.getByText(/2026 EDITION • CHESS\.COM \+ LICHESS UNIFIED/i)).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('YOUR 2026 IN 64 SQUARES.');
    expect(screen.getByText('2 AM tilt spiral')).toBeInTheDocument();
    for (const badge of [
      '7-Slide Story',
      '4 Bento Themes',
      '1:1 & 9:16 PNG Export',
      '2 AM Tilt Forensics',
    ]) {
      expect(screen.getByText(badge)).toBeInTheDocument();
    }

    const ccInput = screen.getByTestId('input-chesscom') as HTMLInputElement;
    const liInput = screen.getByTestId('input-lichess') as HTMLInputElement;
    const yearSelect = screen.getByTestId('select-year') as HTMLSelectElement;
    const tzBadge = screen.getByTestId('timezone-badge');
    const submitBtn = screen.getByTestId('submit-lookup-btn');

    expect(ccInput.value).toBe('Hikaru');
    expect(liInput.value).toBe('GMHikaru');
    expect(yearSelect.value).toBe('2026');
    expect(tzBadge).toHaveTextContent('America/New_York');
    expect(submitBtn).toHaveTextContent('GENERATE MY 2026 →');
    expect(submitBtn).not.toBeDisabled();
    expect(screen.queryByTestId('lookup-error')).toBeNull();

    fireEvent.change(ccInput, { target: { value: 'GothamChess' } });
    expect(onChessComChange).toHaveBeenCalledWith('GothamChess');

    fireEvent.change(liInput, { target: { value: 'EricRosen' } });
    expect(onLichessChange).toHaveBeenCalledWith('EricRosen');

    fireEvent.change(yearSelect, { target: { value: '2025' } });
    expect(onSeasonYearChange).toHaveBeenCalledWith(2025);

    fireEvent.submit(screen.getByTestId('solo-lookup-form'));
    expect(onSubmit).toHaveBeenCalledTimes(1);

    rerender(
      createElement(LandingView, {
        chessComInput: '',
        lichessInput: '',
        seasonYear: 2025,
        timeZone: 'Europe/Oslo',
        errorMessage: 'Enter at least a Chess.com or Lichess username',
        isLoading: true,
        onChessComChange,
        onLichessChange,
        onSeasonYearChange,
        onSubmit,
        onSelectLegend,
      }),
    );

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('YOUR 2025 IN 64 SQUARES.');
    expect(screen.getByTestId('submit-lookup-btn')).toHaveTextContent('GENERATE MY 2025 →');
    expect(screen.getByTestId('submit-lookup-btn')).toBeDisabled();
    const errAlert = screen.getByTestId('lookup-error');
    expect(errAlert).toHaveAttribute('role', 'alert');
    expect(errAlert).toHaveTextContent('Enter at least a Chess.com or Lichess username');
  });

  it('renders all 4 SAMPLE_LEGENDS cards and triggers sfx.playPieceSnap() + onSelectLegend on click', () => {
    const onSelectLegend = vi.fn();
    const snapSpy = vi.spyOn(sfx, 'playPieceSnap');

    render(
      createElement(LandingView, {
        chessComInput: '',
        lichessInput: '',
        seasonYear: 2026,
        timeZone: 'UTC',
        errorMessage: null,
        isLoading: false,
        onChessComChange: vi.fn(),
        onLichessChange: vi.fn(),
        onSeasonYearChange: vi.fn(),
        onSubmit: vi.fn(),
        onSelectLegend,
      }),
    );

    expect(SAMPLE_LEGENDS).toHaveLength(4);

    for (const legend of SAMPLE_LEGENDS) {
      const card = screen.getByTestId(`legend-card-${legend.id}`);
      expect(card).toHaveTextContent(legend.stats.monogram);
      expect(card).toHaveTextContent('INSTANT DEMO');
      expect(card).toHaveTextContent(legend.stats.displayName);
      expect(card).toHaveTextContent(legend.stats.archetype.name);
      expect(card).toHaveTextContent(`${legend.stats.totalGames.toLocaleString('en-US')} GM`);
      if (legend.stats.chessComHandle) {
        expect(card).toHaveTextContent(`@${legend.stats.chessComHandle}`);
      }
      if (legend.stats.lichessHandle) {
        expect(card).toHaveTextContent(`@${legend.stats.lichessHandle}`);
      }

      fireEvent.click(card);
    }

    expect(snapSpy).toHaveBeenCalledTimes(4);
    expect(onSelectLegend).toHaveBeenCalledTimes(4);
    expect(onSelectLegend).toHaveBeenNthCalledWith(1, SAMPLE_LEGENDS[0]);
    expect(onSelectLegend).toHaveBeenNthCalledWith(2, SAMPLE_LEGENDS[1]);
    expect(onSelectLegend).toHaveBeenNthCalledWith(3, SAMPLE_LEGENDS[2]);
    expect(onSelectLegend).toHaveBeenNthCalledWith(4, SAMPLE_LEGENDS[3]);
  });
});
