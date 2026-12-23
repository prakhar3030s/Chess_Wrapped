import type {
  ArchetypeResult,
  GiantKillerRecord,
  TiltSpiralRecord,
  TimeClass,
} from '../types/index.js';

export interface ArchetypeInput {
  totalGames: number;
  winRate: number;
  avgMoves: number;
  timeSplit: Record<TimeClass, number>;
  dayWinRate: number | null;
  midnightGames: number;
  midnightWinRate: number | null;
  worstTilt: TiltSpiralRecord;
  oneMoreGamePct: number;
  flagWins: number;
  flagPct: number;
  gambitShare: number;
  top2Share: number;
  topOpeningName?: string;
  giantKiller: GiantKillerRecord | null;
  weekendPct?: number;
}

/**
 * Deterministic 8-archetype classifier evaluated strictly in priority order 1 -> 8:
 * 1. bullet_addict
 * 2. tilt_spiral
 * 3. flag_hunter
 * 4. endgame_grinder
 * 5. gambiteer
 * 6. system_robot
 * 7. giant_killer
 * 8. weekend_warrior
 */
export function classifyArchetype(input: ArchetypeInput): ArchetypeResult {
  if (
    input.timeSplit.bullet >= 35 &&
    input.midnightGames >= 10 &&
    input.dayWinRate !== null &&
    input.midnightWinRate !== null &&
    input.dayWinRate - input.midnightWinRate >= 6
  ) {
    return {
      id: 'bullet_addict',
      name: 'The 2 AM Bullet Addict',
      roast:
        'Your best chess happens in daylight, yet you insist on queuing 1+0 bullet when the rest of the city is asleep. Instant rematch is your love language.',
    };
  }

  if (input.worstTilt.losses >= 5 || (input.oneMoreGamePct >= 55 && input.worstTilt.losses >= 4)) {
    return {
      id: 'tilt_spiral',
      name: 'The Tilt Spiral',
      roast: `You dropped ${input.worstTilt.losses} straight games in ${input.worstTilt.minutes} minutes and still clicked "New Game". Respect the sheer refusal to log off.`,
    };
  }

  if (input.flagPct >= 22 && input.flagWins >= 5) {
    return {
      id: 'flag_hunter',
      name: 'The Flag Hunter',
      roast: `${input.flagWins} wins by timeout. You don't need checkmate when your opponent has 1.8 seconds left and a trembling mouse hand.`,
    };
  }

  if (input.avgMoves >= 42 && input.totalGames >= 10) {
    return {
      id: 'endgame_grinder',
      name: 'The Endgame Grinder',
      roast: `Averaging ${input.avgMoves} moves a game, you thrive in sterile rook endgames where lesser players blunder a pawn out of sheer boredom.`,
    };
  }

  if (
    input.gambitShare >= 0.18 ||
    (input.avgMoves <= 32 && input.winRate >= 48 && input.totalGames >= 10)
  ) {
    return {
      id: 'gambiteer',
      name: 'The Gambiteer',
      roast:
        'Material is a social construct. You would rather sacrifice a knight on f7 for vibes than play a quiet positional middlegame.',
    };
  }

  if (input.top2Share >= 0.55 && input.totalGames >= 10) {
    return {
      id: 'system_robot',
      name: 'The System Robot',
      roast: `${input.topOpeningName || 'Your pet opening'} on autopilot. You could play your first 8 moves blindfolded while making toast.`,
    };
  }

  if (input.giantKiller !== null && input.giantKiller.diff >= 150) {
    return {
      id: 'giant_killer',
      name: 'The Giant Killer',
      roast: `You casually took down a ${input.giantKiller.oppRating}-rated opponent (+${input.giantKiller.diff} ELO upset). Ratings are just numbers until you sit across the board.`,
    };
  }

  return {
    id: 'weekend_warrior',
    name: 'The Weekend Warrior',
    roast:
      (input.weekendPct ?? 0) > 35
        ? 'You save your sharpest focus for Saturday and Sunday sessions, playing thoughtful games without the weekday chaos.'
        : 'Balanced, disciplined, and dangerously unpredictable—you play the board, not the clock.',
  };
}
