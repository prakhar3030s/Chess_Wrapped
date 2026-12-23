import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BentoPreview } from '../src/components/BentoPreview.js';
import { LEGENDS_SNAPSHOT } from '../src/data/legendsSnapshot.js';
import { THEME_ORDER, THEMES } from '../src/themes/tokens.js';
import type { ThemeId } from '../src/types/index.js';
import { SPOTLIGHT_OPTIONS } from '../src/utils/bentoCopy.js';

describe('BentoPreview Inline Theme Studio', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders all 10 quick theme picker options in THEME_ORDER without Theme Studio modal', () => {
    const sample = LEGENDS_SNAPSHOT.legends[0].stats;
    const onSelectTheme = vi.fn();

    render(
      <BentoPreview
        stats={sample}
        themeId="neon"
        onSelectTheme={onSelectTheme}
        onReplayStory={vi.fn()}
        onBackHome={vi.fn()}
      />,
    );

    expect(screen.queryByTestId('open-theme-studio-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('expandable-theme-screen')).not.toBeInTheDocument();

    expect(THEME_ORDER).toHaveLength(10);
    for (const id of THEME_ORDER) {
      const btn = screen.getByTestId(`bento-theme-btn-${id}`);
      expect(btn).toBeInTheDocument();
      expect(btn).toHaveTextContent(THEMES[id].name);
      expect(btn).toHaveAttribute('aria-pressed', id === 'neon' ? 'true' : 'false');

      fireEvent.click(btn);
      expect(onSelectTheme).toHaveBeenCalledWith(id);
    }

    expect(onSelectTheme).toHaveBeenCalledTimes(THEME_ORDER.length);
  });

  it('switches card layouts cleanly across all layout archetypes', () => {
    const sample = LEGENDS_SNAPSHOT.legends[0].stats;
    const onSelectTheme = vi.fn();

    const { rerender } = render(
      <BentoPreview
        stats={sample}
        themeId="neon"
        onSelectTheme={onSelectTheme}
        onReplayStory={vi.fn()}
        onBackHome={vi.fn()}
      />,
    );

    expect(screen.getByTestId('bento-preview')).toHaveAttribute('data-theme', 'neon');
    expect(screen.getByTestId('bento-summary-card')).not.toHaveAttribute('data-layout');

    const archetypeThemes: Array<{ themeId: ThemeId; expectedLayout: string }> = [
      { themeId: 'pop-bento', expectedLayout: 'pop-bento' },
      { themeId: 'terminal-emerald', expectedLayout: 'hero-grid' },
      { themeId: 'hot-poster', expectedLayout: 'editorial-poster' },
      { themeId: 'carbon-glass', expectedLayout: 'carbon-glass' },
      { themeId: 'cobalt-lime', expectedLayout: 'hero-grid' },
      { themeId: 'emerald-poster', expectedLayout: 'editorial-poster' },
    ];

    for (const { themeId, expectedLayout } of archetypeThemes) {
      rerender(
        <BentoPreview
          stats={sample}
          themeId={themeId}
          onSelectTheme={onSelectTheme}
          onReplayStory={vi.fn()}
          onBackHome={vi.fn()}
        />,
      );
      expect(screen.getByTestId('bento-preview')).toHaveAttribute('data-theme', themeId);
      expect(screen.getByTestId(`bento-theme-btn-${themeId}`)).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      expect(screen.getByTestId('bento-summary-card')).toHaveAttribute(
        'data-layout',
        expectedLayout,
      );
    }
  });

  it('toggles 1:1 / 9:16 preview ratio and mounts the 9:16 story frame with QR code', () => {
    const sample = LEGENDS_SNAPSHOT.legends[0].stats;

    render(
      <BentoPreview
        stats={sample}
        themeId="neon"
        onSelectTheme={vi.fn()}
        onReplayStory={vi.fn()}
        onBackHome={vi.fn()}
      />,
    );

    const ratio1x1 = screen.getByTestId('bento-ratio-btn-1-1');
    const ratio9x16 = screen.getByTestId('bento-ratio-btn-9-16');

    expect(ratio1x1).toHaveAttribute('aria-pressed', 'true');
    expect(ratio9x16).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByTestId('bento-story-frame')).not.toBeInTheDocument();

    fireEvent.click(ratio9x16);
    expect(ratio1x1).toHaveAttribute('aria-pressed', 'false');
    expect(ratio9x16).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('bento-story-frame')).toBeInTheDocument();
    expect(screen.getByTestId('bento-story-qr')).toBeInTheDocument();
    expect(screen.getByTestId('bento-summary-card')).toBeInTheDocument();

    fireEvent.click(ratio1x1);
    expect(ratio1x1).toHaveAttribute('aria-pressed', 'true');
    expect(ratio9x16).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByTestId('bento-story-frame')).not.toBeInTheDocument();
  });

  it('switches copy mode between Roast Mode and Clean Mode', () => {
    const sample = LEGENDS_SNAPSHOT.legends[0].stats;

    render(
      <BentoPreview
        stats={sample}
        themeId="neon"
        onSelectTheme={vi.fn()}
        onReplayStory={vi.fn()}
        onBackHome={vi.fn()}
      />,
    );

    const roastBtn = screen.getByTestId('bento-copy-mode-roast');
    const cleanBtn = screen.getByTestId('bento-copy-mode-clean');

    expect(roastBtn).toHaveAttribute('aria-pressed', 'true');
    expect(cleanBtn).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('WIN / TILT RATE')).toBeInTheDocument();
    expect(screen.getByText('CHESS CLASS')).toBeInTheDocument();

    fireEvent.click(cleanBtn);
    expect(roastBtn).toHaveAttribute('aria-pressed', 'false');
    expect(cleanBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('WIN RATE')).toBeInTheDocument();
    expect(screen.getByText('PLAYER PROFILE')).toBeInTheDocument();

    fireEvent.click(roastBtn);
    expect(roastBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('WIN / TILT RATE')).toBeInTheDocument();
  });

  it('switches spotlight metric across all 4 spotlight options', () => {
    const sample = LEGENDS_SNAPSHOT.legends[0].stats;

    render(
      <BentoPreview
        stats={sample}
        themeId="neon"
        onSelectTheme={vi.fn()}
        onReplayStory={vi.fn()}
        onBackHome={vi.fn()}
      />,
    );

    expect(SPOTLIGHT_OPTIONS).toHaveLength(4);
    expect(screen.getByTestId('bento-spotlight-btn-flags_upset')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByTestId('bento-spotlight-tile')).toHaveTextContent('FLAGS / UPSET');

    fireEvent.click(screen.getByTestId('bento-spotlight-btn-nemesis'));
    expect(screen.getByTestId('bento-spotlight-btn-nemesis')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByTestId('bento-spotlight-tile')).toHaveTextContent(`${sample.year} NEMESIS`);

    fireEvent.click(screen.getByTestId('bento-spotlight-btn-color_split'));
    expect(screen.getByTestId('bento-spotlight-btn-color_split')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByTestId('bento-spotlight-tile')).toHaveTextContent('W / B WIN %');

    fireEvent.click(screen.getByTestId('bento-spotlight-btn-en_passant_clock'));
    expect(screen.getByTestId('bento-spotlight-btn-en_passant_clock')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByTestId('bento-spotlight-tile')).toHaveTextContent('EN PASSANT');

    fireEvent.click(screen.getByTestId('bento-spotlight-btn-flags_upset'));
    expect(screen.getByTestId('bento-spotlight-btn-flags_upset')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByTestId('bento-spotlight-tile')).toHaveTextContent('FLAGS / UPSET');
  });
});
