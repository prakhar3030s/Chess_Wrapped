import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { BentoPreview } from '../src/components/BentoPreview.js';
import { ThemeStudioModal } from '../src/components/ThemeStudioModal.js';
import {
  ExpandableScreen,
  ExpandableScreenContent,
  ExpandableScreenTrigger,
} from '../src/components/ui/ExpandableScreen.js';
import { LEGENDS_SNAPSHOT } from '../src/data/legendsSnapshot.js';
import { THEME_ORDER } from '../src/themes/tokens.js';

describe('ExpandableScreen & ThemeStudioModal', () => {
  it('opens and closes ExpandableScreen via trigger, close button, and Escape while locking body scroll', () => {
    document.body.style.overflow = '';
    const onExpandChange = vi.fn();

    render(
      <ExpandableScreen layoutId="test-screen" onExpandChange={onExpandChange}>
        <ExpandableScreenTrigger>
          <button type="button" data-testid="test-trigger">
            Open
          </button>
        </ExpandableScreenTrigger>
        <ExpandableScreenContent testId="test-content">
          <div>Expanded body</div>
        </ExpandableScreenContent>
      </ExpandableScreen>,
    );

    expect(screen.queryByTestId('test-content')).not.toBeInTheDocument();
    expect(screen.getByTestId('test-trigger')).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(screen.getByTestId('test-trigger'));
    expect(screen.getByTestId('test-content')).toBeInTheDocument();
    expect(document.body.style.overflow).toBe('hidden');
    expect(onExpandChange).toHaveBeenLastCalledWith(true);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('test-content')).not.toBeInTheDocument();
    expect(document.body.style.overflow).toBe('');
    expect(onExpandChange).toHaveBeenLastCalledWith(false);

    // Re-open and close via close button
    fireEvent.click(screen.getByTestId('test-trigger'));
    fireEvent.click(screen.getByTestId('expandable-screen-close-btn'));
    expect(screen.queryByTestId('test-content')).not.toBeInTheDocument();
  });

  it('switches themes from both desktop sidebar and mobile navbar inside ThemeStudioModal and toggles device bezel', () => {
    const sample = LEGENDS_SNAPSHOT.legends[0].stats;
    const onSelectTheme = vi.fn();
    const onSelectRatio = vi.fn();
    const onSelectCopyMode = vi.fn();

    render(
      <ThemeStudioModal
        stats={sample}
        themeId="neon"
        previewRatio="1:1"
        copyMode="roast"
        spotlight="flags_upset"
        shareUrl="https://chesswrapped.com/?cc=Hikaru&y=2026&theme=neon"
        onSelectTheme={onSelectTheme}
        onSelectRatio={onSelectRatio}
        onSelectCopyMode={onSelectCopyMode}
      />,
    );

    fireEvent.click(screen.getByTestId('open-theme-studio-btn'));
    expect(screen.getByTestId('expandable-theme-screen')).toBeInTheDocument();
    expect(screen.getByTestId('studio-desktop-sidebar')).toBeInTheDocument();
    expect(screen.getByTestId('studio-mobile-theme-nav')).toBeInTheDocument();
    expect(screen.getByTestId('studio-device-frame')).toHaveAttribute('data-device', 'desktop');

    // Toggle to Tablet mockup frame
    fireEvent.click(screen.getByTestId('studio-device-tablet'));
    expect(screen.getByTestId('studio-device-frame')).toHaveAttribute('data-device', 'tablet');

    // Switch theme from desktop sidebar
    fireEvent.click(screen.getByTestId('studio-theme-option-pop-bento'));
    expect(onSelectTheme).toHaveBeenCalledWith('pop-bento');

    // Switch theme from mobile navbar picker
    fireEvent.click(screen.getByTestId('studio-mobile-theme-hot-poster'));
    expect(onSelectTheme).toHaveBeenCalledWith('hot-poster');

    // Verify all 10 themes are present in both desktop & mobile pickers
    for (const id of THEME_ORDER) {
      expect(screen.getByTestId(`studio-theme-option-${id}`)).toBeInTheDocument();
      expect(screen.getByTestId(`studio-mobile-theme-${id}`)).toBeInTheDocument();
    }

    fireEvent.click(screen.getByTestId('studio-apply-btn'));
    expect(screen.queryByTestId('expandable-theme-screen')).not.toBeInTheDocument();
  });

  it('renders quick theme picker directly inside BentoPreview without Theme Studio button', () => {
    const sample = LEGENDS_SNAPSHOT.legends[0].stats;
    const onSelectTheme = vi.fn();

    render(
      <BentoPreview
        stats={sample}
        themeId="pop-bento"
        onSelectTheme={onSelectTheme}
        onReplayStory={vi.fn()}
        onBackHome={vi.fn()}
      />,
    );

    expect(screen.queryByTestId('open-theme-studio-btn')).not.toBeInTheDocument();
    expect(screen.getByTestId('bento-summary-card')).toHaveAttribute('data-layout', 'pop-bento');
    fireEvent.click(screen.getByTestId('bento-theme-btn-carbon-glass'));
    expect(onSelectTheme).toHaveBeenCalledWith('carbon-glass');
  });
});
