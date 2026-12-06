export const REQUIRED_FONT_FAMILIES = [
  'Syne',
  'Space Grotesk',
  'JetBrains Mono',
  'Instrument Serif',
] as const;

export interface FontsReadinessResult {
  ready: boolean;
  loadedFamilies: string[];
  timedOut: boolean;
}

function normalizeFamilyName(family: string): string {
  return family.trim().replace(/^['"]+|['"]+$/g, '');
}

function collectLoadedFamilies(fontSet: FontFaceSet): string[] {
  const loaded = new Set<string>();
  try {
    fontSet.forEach((face) => {
      if (face.status === 'loaded' && face.family) {
        loaded.add(normalizeFamilyName(face.family));
      }
    });
  } catch {
    // Ignore non-iterable mocked FontFaceSets
  }
  return Array.from(loaded);
}

/**
 * Awaits `document.fonts.ready` up to `timeoutMs`, returning loaded family names
 * without throwing in SSR/Node or headless test environments.
 */
export async function waitForFontsReady(timeoutMs = 3000): Promise<FontsReadinessResult> {
  if (typeof document === 'undefined' || !('fonts' in document) || !document.fonts?.ready) {
    return { ready: true, loadedFamilies: [], timedOut: false };
  }

  const fontSet = document.fonts;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  try {
    const timedOut = await Promise.race<boolean>([
      fontSet.ready.then(() => false),
      new Promise<boolean>((resolve) => {
        timeoutId = setTimeout(() => resolve(true), Math.max(0, timeoutMs));
      }),
    ]);

    const loadedFamilies = collectLoadedFamilies(fontSet);
    return {
      ready: !timedOut,
      loadedFamilies,
      timedOut,
    };
  } catch {
    return {
      ready: false,
      loadedFamilies: collectLoadedFamilies(fontSet),
      timedOut: false,
    };
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
}
