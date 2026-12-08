export interface ShareResult {
  ok: boolean;
  method: 'files' | 'url' | 'cancelled' | 'unsupported' | 'error';
  error?: string;
}

export function isWebShareSupported(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
}

export async function copyShareLink(url: string): Promise<boolean> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    try {
      await navigator.clipboard.writeText(url);
      return true;
    } catch {
      // Fall back to execCommand below
    }
  }

  if (typeof document !== 'undefined' && typeof document.execCommand === 'function') {
    const textarea = document.createElement('textarea');
    textarea.value = url;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '0';
    textarea.style.opacity = '0';

    try {
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      textarea.setSelectionRange(0, url.length);
      return Boolean(document.execCommand('copy'));
    } catch {
      return false;
    } finally {
      if (textarea.parentNode) {
        textarea.parentNode.removeChild(textarea);
      }
    }
  }

  return false;
}

function isAbortError(err: unknown): boolean {
  if (err instanceof Error && err.name === 'AbortError') return true;
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name?: unknown }).name === 'AbortError'
  );
}

export async function shareWrappedCard(params: {
  file: File;
  title: string;
  text: string;
  url: string;
}): Promise<ShareResult> {
  if (!isWebShareSupported()) {
    return { ok: false, method: 'unsupported' };
  }

  let canShareFiles = true;
  if (typeof navigator.canShare === 'function') {
    try {
      canShareFiles = navigator.canShare({ files: [params.file] });
    } catch {
      canShareFiles = false;
    }
  }

  if (canShareFiles) {
    try {
      await navigator.share({
        title: params.title,
        text: params.text,
        url: params.url,
        files: [params.file],
      });
      return { ok: true, method: 'files' };
    } catch (err) {
      if (isAbortError(err)) {
        return { ok: false, method: 'cancelled' };
      }
      // Fall back to URL/text-only share when file sharing is rejected
    }
  }

  try {
    await navigator.share({
      title: params.title,
      text: params.text,
      url: params.url,
    });
    return { ok: true, method: 'url' };
  } catch (err) {
    if (isAbortError(err)) {
      return { ok: false, method: 'cancelled' };
    }
    return {
      ok: false,
      method: 'error',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
