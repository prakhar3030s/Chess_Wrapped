import { Component, type ErrorInfo, type ReactNode } from 'react';
import { reportClientError } from '../utils/errorReporting.js';

export interface ErrorBoundaryProps {
  children?: ReactNode;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

function clearCwLocalStorage(): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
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
  } catch {
    // Ignore storage access errors in restricted environments
  }
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    reportClientError(error, { componentStack: info.componentStack });
  }

  private handleClearCacheAndReload = (): void => {
    clearCwLocalStorage();
    if (this.props.onReset) {
      this.setState({ hasError: false, errorMessage: '' });
      this.props.onReset();
      return;
    }
    if (typeof window !== 'undefined') {
      try {
        window.location.assign('/');
      } catch {
        window.location.href = '/';
      }
    }
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        data-testid="error-boundary-fallback"
        role="alert"
        className="min-h-screen bg-pitch bg-chess-grid text-ivory flex items-center justify-center p-4"
      >
        <div className="w-full max-w-lg bg-neutral-950 border-2 border-ivory shadow-[6px_6px_0px_#FF3B30] rounded-sm p-6 sm:p-8 space-y-5">
          <div className="inline-flex items-center gap-2 px-3 py-1 bg-flagred/20 border border-flagred rounded-sm font-mono text-xs font-bold uppercase tracking-widest text-flagred">
            CLOCK FLAGGED // RUNTIME ERROR
          </div>

          <h1 className="font-display font-extrabold text-3xl sm:text-4xl uppercase tracking-tight text-ivory leading-none">
            SOMETHING BLUNDERED.
          </h1>

          <p className="font-sans text-sm sm:text-base text-neutral-300 leading-relaxed">
            Chess Wrapped hit an unexpected error while rendering your board. Clearing your local{' '}
            <code className="font-mono text-limeclock">cw_*</code> cache and reloading usually fixes
            corrupted state immediately.
          </p>

          {this.state.errorMessage && (
            <pre className="p-3 bg-neutral-900 border border-neutral-800 rounded-sm font-mono text-xs text-neutral-300 overflow-x-auto whitespace-pre-wrap break-words">
              {this.state.errorMessage}
            </pre>
          )}

          <div className="pt-2 flex flex-wrap gap-3">
            <button
              type="button"
              data-testid="error-boundary-reset-btn"
              onClick={this.handleClearCacheAndReload}
              className="px-5 py-3 bg-limeclock text-pitch font-display font-extrabold text-sm sm:text-base uppercase tracking-wide rounded-sm brutal-btn cursor-pointer"
            >
              Clear Cache &amp; Reload
            </button>
          </div>
        </div>
      </div>
    );
  }
}
