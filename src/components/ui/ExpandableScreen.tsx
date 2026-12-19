import {
  cloneElement,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from 'react';

export interface ExpandableScreenContextValue {
  isExpanded: boolean;
  setExpanded: (next: boolean) => void;
  toggle: () => void;
  layoutId: string;
  triggerRadius: string;
  contentRadius: string;
  animationDuration: number;
}

const ExpandableScreenContext = createContext<ExpandableScreenContextValue | null>(null);

export function useExpandableScreen(): ExpandableScreenContextValue {
  const ctx = useContext(ExpandableScreenContext);
  if (!ctx) {
    throw new Error('ExpandableScreen sub-components must be used within <ExpandableScreen>');
  }
  return ctx;
}

export interface ExpandableScreenProps {
  children: ReactNode;
  layoutId?: string;
  triggerRadius?: string;
  contentRadius?: string;
  animationDuration?: number;
  defaultExpanded?: boolean;
  expanded?: boolean;
  onExpandChange?: (expanded: boolean) => void;
  lockScroll?: boolean;
}

/**
 * Cult UI–inspired Expandable Screen root component.
 * Morphs a trigger element into a full-screen accessible dialog overlay with
 * Escape dismissal, scroll locking, and reduced-motion support.
 */
export function ExpandableScreen({
  children,
  layoutId = 'expandable-card',
  triggerRadius = '100px',
  contentRadius = '24px',
  animationDuration = 0.3,
  defaultExpanded = false,
  expanded: controlledExpanded,
  onExpandChange,
  lockScroll = true,
}: ExpandableScreenProps) {
  const [uncontrolledExpanded, setUncontrolledExpanded] = useState(defaultExpanded);
  const isControlled = controlledExpanded !== undefined;
  const isExpanded = isControlled ? controlledExpanded : uncontrolledExpanded;

  const setExpanded = useCallback(
    (next: boolean) => {
      if (!isControlled) {
        setUncontrolledExpanded(next);
      }
      onExpandChange?.(next);
    },
    [isControlled, onExpandChange],
  );

  const toggle = useCallback(() => {
    setExpanded(!isExpanded);
  }, [isExpanded, setExpanded]);

  useEffect(() => {
    if (!isExpanded || !lockScroll || typeof document === 'undefined') {
      return;
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isExpanded, lockScroll]);

  useEffect(() => {
    if (!isExpanded || typeof window === 'undefined') {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setExpanded(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isExpanded, setExpanded]);

  const contextValue = useMemo<ExpandableScreenContextValue>(
    () => ({
      isExpanded,
      setExpanded,
      toggle,
      layoutId,
      triggerRadius,
      contentRadius,
      animationDuration,
    }),
    [isExpanded, setExpanded, toggle, layoutId, triggerRadius, contentRadius, animationDuration],
  );

  return (
    <ExpandableScreenContext.Provider value={contextValue}>
      {children}
    </ExpandableScreenContext.Provider>
  );
}

export interface ExpandableScreenTriggerProps {
  children: ReactElement<{
    onClick?: (e: React.MouseEvent<HTMLElement>) => void;
    'aria-expanded'?: boolean;
    'aria-haspopup'?: 'dialog';
    style?: CSSProperties;
  }>;
}

export function ExpandableScreenTrigger({ children }: ExpandableScreenTriggerProps) {
  const { isExpanded, setExpanded, triggerRadius } = useExpandableScreen();

  if (!isValidElement(children)) {
    return null;
  }

  return cloneElement(children, {
    'aria-expanded': isExpanded,
    'aria-haspopup': 'dialog',
    style: {
      borderRadius: triggerRadius,
      ...children.props.style,
    },
    onClick: (e: React.MouseEvent<HTMLElement>) => {
      children.props.onClick?.(e);
      setExpanded(true);
    },
  });
}

export interface ExpandableScreenContentProps {
  children: ReactNode;
  className?: string;
  showCloseButton?: boolean;
  closeButtonLabel?: string;
  ariaLabel?: string;
  testId?: string;
}

export function ExpandableScreenContent({
  children,
  className = '',
  showCloseButton = true,
  closeButtonLabel = 'Close',
  ariaLabel = 'Expanded screen',
  testId = 'expandable-screen-content',
}: ExpandableScreenContentProps) {
  const { isExpanded, setExpanded, layoutId, contentRadius, animationDuration } =
    useExpandableScreen();

  if (!isExpanded) {
    return null;
  }

  const style = {
    '--expand-content-radius': contentRadius,
    '--expand-duration': `${Math.max(120, Math.round(animationDuration * 1000))}ms`,
    borderRadius: contentRadius,
  } as CSSProperties;

  return (
    <div className="fixed inset-0 z-50 bg-[#0A0A0B] p-0 m-0 flex items-stretch justify-stretch">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        data-testid={testId}
        data-layout-id={layoutId}
        style={style}
        className={`relative w-screen h-screen overflow-hidden animate-expand-screen flex flex-col ${className}`}
      >
        {showCloseButton && (
          <button
            type="button"
            data-testid="expandable-screen-close-btn"
            aria-label={closeButtonLabel}
            onClick={() => setExpanded(false)}
            className="absolute top-3.5 right-3.5 z-20 px-3 py-1.5 rounded-full bg-neutral-900/90 hover:bg-neutral-800 border border-neutral-700 text-ivory font-mono text-xs font-bold uppercase tracking-wider cursor-pointer transition-colors"
          >
            ✕ Close
          </button>
        )}
        {children}
      </div>
    </div>
  );
}
