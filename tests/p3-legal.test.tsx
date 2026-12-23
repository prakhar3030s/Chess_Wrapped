import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.js';
import { LegalModal } from '../src/components/LegalModal.js';
import { sfx } from '../src/utils/sfx.js';

describe('P3-M1: Legal, Privacy, Terms & Non-Affiliation Views', () => {
  beforeEach(() => {
    localStorage.clear();
    sfx.setEnabled(false);
    sfx.dispose();
    window.history.pushState(null, '', '/');
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    sfx.setEnabled(false);
    sfx.dispose();
    window.history.pushState(null, '', '/');
    vi.restoreAllMocks();
  });

  it('opens Privacy Policy and Terms modals from footer links, updates URL, and closes via Close button and Escape', () => {
    render(<App />);

    const privacyLink = screen.getByTestId('footer-privacy-link');
    const termsLink = screen.getByTestId('footer-terms-link');

    expect(privacyLink).toHaveAttribute('href', '/privacy');
    expect(termsLink).toHaveAttribute('href', '/terms');

    // Focus and open Privacy Policy from footer
    privacyLink.focus();
    expect(document.activeElement).toBe(privacyLink);

    fireEvent.click(privacyLink);
    const dialog = screen.getByTestId('legal-modal');
    expect(dialog).toHaveAttribute('role', 'dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby', 'legal-modal-title');
    expect(window.location.pathname).toBe('/privacy');
    expect(screen.getByTestId('legal-tab-privacy')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('legal-panel-privacy')).toBeInTheDocument();

    // Verify required Privacy disclosures
    const privacyPanel = screen.getByTestId('legal-panel-privacy');
    expect(privacyPanel).toHaveTextContent(/zero login or OAuth/i);
    expect(privacyPanel).toHaveTextContent(/public Chess\.com and Lichess\.org APIs/i);
    expect(privacyPanel).toHaveTextContent(/localStorage/i);
    expect(privacyPanel).toHaveTextContent(/cw_wrapped_\*/i);
    expect(privacyPanel).toHaveTextContent(/cw_sfx_enabled/i);
    expect(privacyPanel).toHaveTextContent('/api/wrapped');
    expect(privacyPanel).toHaveTextContent('/api/og');
    expect(privacyPanel).toHaveTextContent('/api/avatar');
    expect(privacyPanel).toHaveTextContent(/rate limiting/i);
    expect(privacyPanel).toHaveTextContent(/Upstash Redis/i);
    expect(privacyPanel).toHaveTextContent(/self-hosted/i);
    expect(privacyPanel).toHaveTextContent(/zero third-party font tracking/i);

    // Close with Escape restores focus to footer link and returns pathname to '/'
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('legal-modal')).toBeNull();
    expect(window.location.pathname).toBe('/');
    expect(document.activeElement).toBe(privacyLink);

    // Open Terms & Non-Affiliation from footer and close via Close button
    termsLink.focus();
    fireEvent.click(termsLink);
    expect(window.location.pathname).toBe('/terms');
    expect(screen.getByTestId('legal-tab-terms')).toHaveAttribute('aria-selected', 'true');

    const termsPanel = screen.getByTestId('legal-panel-terms');
    expect(termsPanel).toHaveTextContent(
      'Chess Wrapped is an independent community project and is not affiliated with, endorsed by, or sponsored by Chess.com or Lichess.org.',
    );
    expect(termsPanel).toHaveTextContent(/illustrative demo snapshots/i);
    expect(termsPanel).toHaveTextContent(/offline demo examples/i);
    expect(termsPanel).toHaveTextContent(/AS IS/i);
    expect(termsPanel).toHaveTextContent(/without warranty/i);

    fireEvent.click(screen.getByTestId('legal-close-btn'));
    expect(screen.queryByTestId('legal-modal')).toBeNull();
    expect(window.location.pathname).toBe('/');
    expect(document.activeElement).toBe(termsLink);
  });

  it('recognizes /privacy and /terms routes without triggering 404 NotFoundView and returns to / when closed', () => {
    window.history.pushState(null, '', '/privacy');
    render(<App />);

    expect(screen.queryByTestId('not-found-view')).toBeNull();
    expect(screen.getByTestId('legal-modal')).toBeInTheDocument();
    expect(screen.getByTestId('legal-panel-privacy')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('legal-footer-close-btn'));
    expect(screen.queryByTestId('legal-modal')).toBeNull();
    expect(window.location.pathname).toBe('/');
    expect(screen.getByTestId('solo-lookup-form')).toBeInTheDocument();

    cleanup();

    window.history.pushState(null, '', '/terms');
    render(<App />);

    expect(screen.queryByTestId('not-found-view')).toBeNull();
    expect(screen.getByTestId('legal-modal')).toBeInTheDocument();
    expect(screen.getByTestId('legal-panel-terms')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('legal-modal')).toBeNull();
    expect(window.location.pathname).toBe('/');
  });

  it('supports popstate Back/Forward navigation between /, /privacy, and /terms', () => {
    render(<App />);
    expect(screen.queryByTestId('legal-modal')).toBeNull();

    act(() => {
      window.history.replaceState(null, '', '/privacy');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.getByTestId('legal-modal')).toBeInTheDocument();
    expect(screen.getByTestId('legal-panel-privacy')).toBeInTheDocument();

    act(() => {
      window.history.replaceState(null, '', '/terms');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.getByTestId('legal-modal')).toBeInTheDocument();
    expect(screen.getByTestId('legal-panel-terms')).toBeInTheDocument();

    act(() => {
      window.history.replaceState(null, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.queryByTestId('legal-modal')).toBeNull();
    expect(screen.getByTestId('solo-lookup-form')).toBeInTheDocument();
  });

  it('clears cw_* localStorage cache via Privacy tab Clear Cache button without touching unrelated keys', () => {
    localStorage.setItem('cw_summary_v1:2026|cc=hikaru', '{"cached":true}');
    localStorage.setItem('cw_sfx_enabled', 'true');
    localStorage.setItem('unrelated_setting', 'keep');

    window.history.pushState(null, '', '/privacy');
    render(<App />);

    fireEvent.click(screen.getByTestId('legal-clear-cache-btn'));
    expect(screen.getByTestId('legal-cache-cleared-msg')).toHaveTextContent(
      'Local cw_* cache cleared.',
    );
    expect(localStorage.getItem('cw_summary_v1:2026|cc=hikaru')).toBeNull();
    expect(localStorage.getItem('cw_sfx_enabled')).toBeNull();
    expect(localStorage.getItem('unrelated_setting')).toBe('keep');
  });

  it('traps Tab and Shift+Tab focus inside LegalModal and supports keyboard tablist navigation', () => {
    const onTabChange = vi.fn();
    const onClose = vi.fn();

    render(
      <div>
        <button type="button" data-testid="outside-btn">
          Outside
        </button>
        <LegalModal isOpen={true} activeTab="privacy" onTabChange={onTabChange} onClose={onClose} />
      </div>,
    );

    const closeBtn = screen.getByTestId('legal-close-btn');
    const footerCloseBtn = screen.getByTestId('legal-footer-close-btn');
    expect(document.activeElement).toBe(closeBtn);

    // Shift+Tab on first focusable element wraps to last focusable element
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(footerCloseBtn);

    // Tab on last focusable element wraps back to first focusable element
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: false });
    expect(document.activeElement).toBe(closeBtn);

    // ArrowRight on tablist switches from privacy to terms
    const privacyTab = screen.getByTestId('legal-tab-privacy');
    privacyTab.focus();
    fireEvent.keyDown(privacyTab, { key: 'ArrowRight' });
    expect(onTabChange).toHaveBeenCalledWith('terms');
  });
});
