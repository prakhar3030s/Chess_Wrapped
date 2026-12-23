import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type ReactNode,
} from 'react';

export interface FitTextProps {
  children: ReactNode;
  as?: 'div' | 'span' | 'h1' | 'h2' | 'p';
  className?: string;
  innerClassName?: string;
  style?: CSSProperties;
  minFontSizePx?: number;
  maxFontSizePx?: number;
  align?: 'left' | 'center' | 'right';
  safetyRatio?: number;
  italicPadPx?: number;
  title?: string;
  testId?: string;
}

const ALIGN_CLASS: Record<NonNullable<FitTextProps['align']>, string> = {
  left: 'text-left',
  center: 'text-center',
  right: 'text-right',
};

/**
 * Dynamically scales single-line text down so it always stays strictly inside
 * its container's horizontal bounds regardless of viewport width, sidebar width,
 * font metrics (e.g. wide Syne display glyphs), or string length.
 * Falls back cleanly to CSS classes in SSR/jsdom where layout widths are zero.
 */
export function FitText({
  children,
  as = 'div',
  className = '',
  innerClassName = '',
  style,
  minFontSizePx = 10,
  maxFontSizePx,
  align = 'left',
  safetyRatio = 0.98,
  italicPadPx = 0,
  title,
  testId,
}: FitTextProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLSpanElement | null>(null);

  const fit = useCallback(() => {
    const container = containerRef.current;
    const inner = innerRef.current;
    if (!container || !inner || typeof window === 'undefined') {
      return;
    }

    const available = container.clientWidth;
    if (available <= 0) {
      return;
    }

    // Reset inline override so we measure against the responsive CSS font size (or maxFontSizePx)
    inner.style.fontSize = maxFontSizePx ? `${maxFontSizePx}px` : '';

    const natural = inner.scrollWidth;
    if (natural <= 0) {
      return;
    }

    const computedPx = parseFloat(window.getComputedStyle(inner).fontSize);
    const basePx =
      Number.isFinite(maxFontSizePx) && (maxFontSizePx ?? 0) > 0
        ? Math.min(maxFontSizePx!, Number.isFinite(computedPx) ? computedPx : maxFontSizePx!)
        : Number.isFinite(computedPx) && computedPx > 0
          ? computedPx
          : 16;

    if (natural > available) {
      const scaled = basePx * (available / natural) * safetyRatio;
      const nextPx = Math.max(minFontSizePx, Math.floor(scaled * 10) / 10);
      inner.style.fontSize = `${nextPx}px`;

      // Second precision pass in case font metrics/letter-spacing shift non-linearly
      const after = inner.scrollWidth;
      if (after > available && nextPx > minFontSizePx) {
        const refined = Math.max(
          minFontSizePx,
          Math.floor(nextPx * (available / after) * safetyRatio * 10) / 10,
        );
        inner.style.fontSize = `${refined}px`;
      }
    } else if (Number.isFinite(maxFontSizePx) && (maxFontSizePx ?? 0) > 0) {
      inner.style.fontSize = `${maxFontSizePx}px`;
    }
  }, [maxFontSizePx, minFontSizePx, safetyRatio]);

  useLayoutEffect(() => {
    fit();
  }, [fit, children, className, innerClassName]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof window === 'undefined') {
      return;
    }

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        fit();
      });
      resizeObserver.observe(container);
    }

    let cancelled = false;
    const onResize = () => fit();
    window.addEventListener('resize', onResize);

    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!cancelled) {
          fit();
        }
      });
    }

    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, [fit]);

  const Tag = as;
  const padStyle: CSSProperties | undefined =
    italicPadPx > 0 ? { paddingRight: `${italicPadPx}px` } : undefined;

  return (
    <Tag
      ref={containerRef as never}
      data-testid={testId}
      title={title}
      style={style}
      className={`block w-full min-w-0 max-w-full overflow-hidden ${ALIGN_CLASS[align]} ${className}`.trim()}
    >
      <span
        ref={innerRef}
        style={padStyle}
        className={`inline-block whitespace-nowrap align-top ${innerClassName}`.trim()}
      >
        {children}
      </span>
    </Tag>
  );
}
