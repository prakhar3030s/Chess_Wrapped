import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import indexHtmlRaw from '../index.html?raw';
import { LandingView } from '../src/components/LandingView.js';
import { LoadingOverlay } from '../src/components/LoadingOverlay.js';
import { Navbar } from '../src/components/Navbar.js';
import { getDefaultSeasonYear, getSupportedSeasonYears } from '../src/config/season.js';
import { SAMPLE_LEGENDS } from '../src/data/sampleLegends.js';
import { PALETTE, THEME_ORDER } from '../src/themes/tokens.js';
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
  it('preserves self-hosted latin @fontsource imports, CSS custom properties, PALETTE hexes, and no external Google Fonts CDN', () => {
    const css = readSrcIndexCss();
    const cssLower = css.toLowerCase();

    expect(indexHtmlRaw).not.toContain('https://fonts.googleapis.com');
    expect(indexHtmlRaw).not.toContain('https://fonts.gstatic.com');

    for (const pkg of [
      '@fontsource/syne/latin-700.css',
      '@fontsource/syne/latin-800.css',
      '@fontsource/space-grotesk/latin-500.css',
      '@fontsource/space-grotesk/latin-700.css',
      '@fontsource/jetbrains-mono/latin-500.css',
      '@fontsource/jetbrains-mono/latin-700.css',
      '@fontsource/instrument-serif/latin-400.css',
      '@fontsource/instrument-serif/latin-400-italic.css',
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
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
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
    expect(homeBtn.querySelector('svg')).not.toBeNull();
    expect(homeBtn).toHaveTextContent('CHESS WRAPPED // 2026');
    expect(homeBtn).toHaveTextContent('64 SQUARES • ZERO LOGIN');

    const modeNav = screen.getByRole('navigation', { name: 'Mode navigation' });
    expect(modeNav).toBeInTheDocument();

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
    expect(sfxBtn).toHaveTextContent('SFX: OFF');
    expect(sfxBtn.querySelector('svg')).not.toBeNull();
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
    expect(screen.getByTestId('sfx-toggle-btn')).toHaveTextContent('SFX: ON');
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
    expect(dialog).toHaveTextContent('FETCHING GAMES');
    expect(dialog).not.toHaveTextContent('LIVE API ENGINE');
    expect(dialog).toHaveTextContent('FETCHING 2026 ARCHIVES...');
    const statusReadout = screen.getByText('Connecting to public Chess.com & Lichess endpoints...');
    expect(statusReadout).toHaveAttribute('aria-live', 'polite');
    expect(dialog).toHaveTextContent('0 GAMES PARSED');
    expect(dialog).toHaveTextContent('America/New_York');
    expect(screen.getByTestId('loader-clock')).toHaveTextContent('00:00.0');

    const progressBar = screen.getByRole('progressbar').firstElementChild as HTMLElement;
    expect(progressBar.style.width).toBe('10%');

    // Escape key triggers cancellation
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('loader-cancel-btn'));
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it('traps Tab focus inside LoadingOverlay, marks siblings inert/aria-hidden, and restores focus on close', () => {
    const onCancel = vi.fn();

    function Wrapper({ open }: { open: boolean }) {
      return createElement(
        'div',
        null,
        createElement('button', { type: 'button', 'data-testid': 'trigger-btn' }, 'Open'),
        createElement(LoadingOverlay, {
          isOpen: open,
          year: 2026,
          timeZone: 'UTC',
          progress: null,
          onCancel,
        }),
      );
    }

    const { rerender } = render(createElement(Wrapper, { open: false }));
    const triggerBtn = screen.getByTestId('trigger-btn');
    triggerBtn.focus();
    expect(document.activeElement).toBe(triggerBtn);

    rerender(createElement(Wrapper, { open: true }));
    const cancelBtn = screen.getByTestId('loader-cancel-btn');
    expect(document.activeElement).toBe(cancelBtn);
    expect(triggerBtn).toHaveAttribute('aria-hidden', 'true');

    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(cancelBtn);
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(cancelBtn);

    rerender(createElement(Wrapper, { open: false }));
    expect(triggerBtn).not.toHaveAttribute('aria-hidden');
    expect(document.activeElement).toBe(triggerBtn);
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
      `${THEME_ORDER.length} Bento Themes`,
      '1:1 & 9:16 PNG Export',
      '2 AM Tilt Forensics',
    ]) {
      expect(screen.getByText(badge)).toBeInTheDocument();
    }

    expect(screen.getByText(/caches a summary locally for 24h/i)).toBeInTheDocument();
    expect(screen.queryByText(/~10KB/i)).toBeNull();
    expect(screen.getByText('INSTANT PREVIEW')).toBeInTheDocument();
    expect(screen.queryByText('INSTANT 0.1S PREVIEW')).toBeNull();

    const ccInput = screen.getByTestId('input-chesscom') as HTMLInputElement;
    const liInput = screen.getByTestId('input-lichess') as HTMLInputElement;
    const yearSelect = screen.getByTestId('select-year') as HTMLSelectElement;
    const tzBadge = screen.getByTestId('timezone-badge');
    const submitBtn = screen.getByTestId('submit-lookup-btn');

    expect(ccInput.value).toBe('Hikaru');
    expect(liInput.value).toBe('GMHikaru');
    for (const inputEl of [ccInput, liInput]) {
      expect(inputEl).toHaveAttribute('autocapitalize', 'none');
      expect(inputEl).toHaveAttribute('autocorrect', 'off');
      expect(inputEl).toHaveAttribute('maxlength', '32');
      expect(inputEl).toHaveAttribute('spellcheck', 'false');
    }
    expect(yearSelect.value).toBe('2026');
    const defaultYear = getDefaultSeasonYear();
    const expectedYearOptions = getSupportedSeasonYears().map((yr) => String(yr));
    expect(Array.from(yearSelect.options).map((o) => o.value)).toEqual(expectedYearOptions);
    expect(
      Array.from(yearSelect.options).find((o) => o.value === String(defaultYear))?.textContent,
    ).toBe(`${defaultYear} (Current)`);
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
      expect(card.querySelector('img')).not.toBeNull();
      expect(card).toHaveTextContent('DEMO • ILLUSTRATIVE');
      expect(card).toHaveTextContent(legend.stats.displayName);
      expect(card).toHaveTextContent(legend.stats.archetype.name);
      expect(card).toHaveTextContent(`${legend.stats.totalGames.toLocaleString('en-US')} GAMES`);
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
