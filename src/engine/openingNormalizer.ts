export const GAMBIT_OPENING_FAMILIES: ReadonlySet<string> = new Set([
  "King's Gambit",
  'Stafford Gambit',
  'Englund Gambit',
  'Evans Gambit',
  'Benko Gambit',
  'Smith-Morra Gambit',
  'Vienna Gambit',
  'Danish Gambit',
]);

const GAMBIT_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/king'?s\s+gambit/, "King's Gambit"],
  [/stafford/, 'Stafford Gambit'],
  [/englund/, 'Englund Gambit'],
  [/evans\s+gambit/, 'Evans Gambit'],
  [/(?:benko|volga)\s+gambit/, 'Benko Gambit'],
  [/(?:smith[-\s]?morra|morra\s+gambit)/, 'Smith-Morra Gambit'],
  [/vienna\s+gambit/, 'Vienna Gambit'],
  [/danish\s+gambit/, 'Danish Gambit'],
];

const STANDARD_FAMILY_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/vienna/, 'Vienna Game'],
  [/sicilian/, 'Sicilian Defense'],
  [/london/, 'London System'],
  [/caro[-\s]?kann/, 'Caro-Kann Defense'],
  [/french/, 'French Defense'],
  [/slav/, 'Slav Defense'],
  [/queen'?s\s+gambit/, "Queen's Gambit"],
  [/italian|giuoco\s+piano|two\s+knights\s+defense/, 'Italian Game'],
  [/ruy\s+lopez|spanish/, 'Ruy Lopez'],
  [/king'?s\s+indian/, "King's Indian"],
  [/scandinavian|center\s+counter/, 'Scandinavian Defense'],
  [/english/, 'English Opening'],
  [/scotch/, 'Scotch Game'],
  [/petro[vf]|russian\s+game/, "Petrov's Defense"],
  [/modern\s+defense|pirc|robatsch/, 'Modern / Pirc'],
  [/nimzo[-\s]?indian/, 'Nimzo-Indian'],
  [/gr[uü]nfeld/, 'Grünfeld Defense'],
  [/queen'?s\s+indian/, "Queen's Indian"],
  [/catalan/, 'Catalan Opening'],
  [/four\s+knights/, 'Four Knights'],
  [/philidor/, 'Philidor Defense'],
  [/alekhine/, 'Alekhine Defense'],
  [/dutch/, 'Dutch Defense'],
  [/bird/, "Bird's Opening"],
  [/r[eé]ti/, 'Réti Opening'],
  [/bongcloud|irregular/, 'Bongcloud / Irregular'],
  [/queen'?s\s+pawn/, "Queen's Pawn Game"],
  [/king'?s\s+pawn/, "King's Pawn Game"],
];

function extractNameFromEcoUrl(ecoUrl?: string): string {
  if (!ecoUrl) {
    return '';
  }
  const idx = ecoUrl.indexOf('/openings/');
  if (idx === -1) {
    return '';
  }
  const slug = ecoUrl
    .slice(idx + '/openings/'.length)
    .split(/[?#]/)[0]
    .replace(/\.+$/, '');
  if (!slug) {
    return '';
  }
  let decoded = slug;
  try {
    decoded = decodeURIComponent(slug);
  } catch {
    // Preserve raw slug if ecoUrl contains malformed percent-encoding
  }
  return decoded.replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
}

function normalizeEcoCodeFallback(ecoCode?: string): string | null {
  if (!ecoCode) {
    return null;
  }
  const match = /^([A-E])(\d{2})$/i.exec(ecoCode.trim());
  if (!match) {
    return null;
  }
  const letter = match[1].toUpperCase();
  const num = Number(match[2]);

  if (letter === 'C' && num >= 30 && num <= 39) return "King's Gambit";
  if (letter === 'A' && num >= 57 && num <= 59) return 'Benko Gambit';
  if (letter === 'C' && num >= 51 && num <= 52) return 'Evans Gambit';
  if (letter === 'C' && num === 21) return 'Danish Gambit';
  if (letter === 'B' && num >= 20 && num <= 99) return 'Sicilian Defense';
  if (letter === 'C' && num >= 0 && num <= 19) return 'French Defense';
  if (letter === 'B' && num >= 10 && num <= 19) return 'Caro-Kann Defense';
  if (letter === 'C' && num >= 60 && num <= 99) return 'Ruy Lopez';
  if (letter === 'D' && num >= 10 && num <= 19) return 'Slav Defense';
  if (letter === 'D' && num >= 30 && num <= 69) return "Queen's Gambit";
  if (letter === 'C' && (num === 50 || (num >= 53 && num <= 59))) return 'Italian Game';
  if (letter === 'B' && num === 1) return 'Scandinavian Defense';
  if (letter === 'A' && num >= 10 && num <= 39) return 'English Opening';
  if (letter === 'E' && num >= 60 && num <= 99) return "King's Indian";
  if (letter === 'C' && num >= 25 && num <= 29) return 'Vienna Game';
  if (letter === 'C' && num >= 44 && num <= 45) return 'Scotch Game';
  if (letter === 'C' && num >= 42 && num <= 43) return "Petrov's Defense";

  return null;
}

/**
 * Normalizes an opening name, ECO URL, or ECO code into a canonical family.
 * Specific gambits are matched BEFORE broad parent families so gambits are never swallowed.
 */
export function normalizeOpening(rawName?: string, ecoUrl?: string, ecoCode?: string): string {
  const rawTrimmed = rawName?.trim() ?? '';
  const source = rawTrimmed || extractNameFromEcoUrl(ecoUrl);

  if (source) {
    const lower = source.toLowerCase().replace(/[’‘`]/g, "'").replace(/\s+/g, ' ').trim();

    for (const [pattern, canonical] of GAMBIT_RULES) {
      if (pattern.test(lower)) {
        return canonical;
      }
    }

    for (const [pattern, canonical] of STANDARD_FAMILY_RULES) {
      if (pattern.test(lower)) {
        return canonical;
      }
    }

    const ecoFallback = normalizeEcoCodeFallback(ecoCode);
    if (ecoFallback) {
      return ecoFallback;
    }

    const beforeColon = source.split(':')[0].trim();
    const cleanedWords = beforeColon.replace(/\s+/g, ' ').split(' ').filter(Boolean).slice(0, 3);
    if (cleanedWords.length > 0) {
      return cleanedWords.join(' ');
    }
  }

  return normalizeEcoCodeFallback(ecoCode) ?? 'Unclassified';
}
