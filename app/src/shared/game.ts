/**
 * The rules of a day of Snip, as pure functions. The client plays through these
 * and the server replays a submitted record through the very same code, so a
 * score is never taken on trust.
 *
 *  - Three sheets a day. A fold can change freely until the first snip on a sheet.
 *  - A snip that cuts nothing is refused and does not count.
 *  - The score locks at the snip that first meets the goals. Up to five free
 *    flourish snips may follow, and none of them may undo a goal.
 *  - A flake that falls apart ends its sheet.
 *  - Best sheet counts: fewest snips, then the earlier sheet.
 */
import { applySnips, evaluate, getFold, unfold } from '../../../assets/materials/flake-geometry.js';
import type { Evaluation, Flake, Wedge } from '../../../assets/materials/flake-geometry.js';
import type { FoldId, Puzzle, Snip } from './types.ts';

export const MAX_SHEETS = 3;
export const MAX_FLOURISH = 5;

export type Sheet = {
  fold: FoldId | null;
  /** Every committed snip in order: scoring snips, then flourish snips. */
  snips: Snip[];
  /** Number of snips when the goals were first met, or null. */
  lockedAt: number | null;
  /** The flake fell to pieces: this sheet is over. */
  apart: boolean;
};

export type Game = { sheets: Sheet[]; done: boolean };

export type Refusal =
  | 'done' | 'no-fold' | 'fold-fixed' | 'fold-not-offered' | 'fold-committed'
  | 'bad-point' | 'no-effect' | 'sheet-over' | 'flourish-used' | 'breaks-goal'
  | 'no-sheets-left' | 'nothing-to-finish';

export type SnipOutcome = 'cut' | 'locked' | 'apart' | 'flourish';

export type Look = { wedge: Wedge; flake: Flake; evaluation: Evaluation };

const blank = (puzzle: Puzzle): Sheet => ({ fold: puzzle.fixedFold, snips: [], lockedAt: null, apart: false });

/** What a locked sheet scores. */
export const scoreOf = (s: Sheet): number | null => s.lockedAt;

export function newGame(puzzle: Puzzle): Game {
  return { sheets: [blank(puzzle)], done: false };
}

export function currentSheet(game: Game): Sheet {
  return game.sheets[game.sheets.length - 1]!;
}

export function sheetsLeft(game: Game): number {
  return MAX_SHEETS - game.sheets.length;
}

export function flourishLeft(sheet: Sheet): number {
  return sheet.lockedAt === null ? 0 : MAX_FLOURISH - (sheet.snips.length - sheet.lockedAt);
}

/** Cut, unfold and judge a sheet. Null until a fold is chosen. */
export function look(puzzle: Puzzle, sheet: Sheet, snips: readonly Snip[] = sheet.snips): Look | null {
  if (!sheet.fold) return null;
  const wedge = applySnips(sheet.fold, snips);
  const flake = unfold(sheet.fold, wedge);
  return { wedge, flake, evaluation: evaluate(flake, puzzle.lamps, puzzle.pins) };
}

const withCurrent = (game: Game, sheet: Sheet): Game => ({ ...game, sheets: [...game.sheets.slice(0, -1), sheet] });

export type FoldResult = { ok: true; game: Game } | { ok: false; reason: Refusal };

/** Pick or change the fold. Free until the first snip on the sheet. */
export function chooseFold(puzzle: Puzzle, game: Game, fold: FoldId): FoldResult {
  if (game.done) return { ok: false, reason: 'done' };
  const cur = currentSheet(game);
  if (puzzle.fixedFold) return fold === puzzle.fixedFold ? { ok: true, game } : { ok: false, reason: 'fold-fixed' };
  if (!puzzle.folds.includes(fold)) return { ok: false, reason: 'fold-not-offered' };
  if (cur.snips.length > 0) return cur.fold === fold ? { ok: true, game } : { ok: false, reason: 'fold-committed' };
  return { ok: true, game: withCurrent(game, { ...cur, fold }) };
}

export type SnipResult =
  | { ok: true; game: Game; outcome: SnipOutcome; look: Look }
  | { ok: false; reason: Refusal };

export function trySnip(puzzle: Puzzle, game: Game, snip: Snip): SnipResult {
  if (game.done) return { ok: false, reason: 'done' };
  const cur = currentSheet(game);
  if (!cur.fold) return { ok: false, reason: 'no-fold' };
  if (cur.apart) return { ok: false, reason: 'sheet-over' };
  const fold = getFold(cur.fold);
  const [a, b] = snip;
  if (typeof a !== 'string' || typeof b !== 'string' || a === b || !fold.latticeById.has(a) || !fold.latticeById.has(b)) {
    return { ok: false, reason: 'bad-point' };
  }
  const flourishing = cur.lockedAt !== null;
  if (flourishing && flourishLeft(cur) <= 0) return { ok: false, reason: 'flourish-used' };

  const snips: Snip[] = [...cur.snips, [a, b]];
  const seen = look(puzzle, cur, snips)!;
  const effect = seen.wedge.log[seen.wedge.log.length - 1]!.effect;
  if (effect === 'none' || effect === 'invalid') return { ok: false, reason: 'no-effect' };

  if (flourishing) {
    if (!seen.evaluation.solved) return { ok: false, reason: 'breaks-goal' };
    return { ok: true, game: withCurrent(game, { ...cur, snips }), outcome: 'flourish', look: seen };
  }
  if (!seen.flake.connected) {
    return { ok: true, game: withCurrent(game, { ...cur, snips, apart: true }), outcome: 'apart', look: seen };
  }
  if (seen.evaluation.solved) {
    return { ok: true, game: withCurrent(game, { ...cur, snips, lockedAt: snips.length }), outcome: 'locked', look: seen };
  }
  return { ok: true, game: withCurrent(game, { ...cur, snips }), outcome: 'cut', look: seen };
}

export type SheetResult = { ok: true; game: Game; cost: boolean } | { ok: false; reason: Refusal };

/**
 * Start over. Free while the sheet is uncut (it only lets go of the fold);
 * after a snip it costs a sheet.
 */
export function freshSheet(puzzle: Puzzle, game: Game): SheetResult {
  if (game.done) return { ok: false, reason: 'done' };
  const cur = currentSheet(game);
  if (cur.snips.length === 0) return { ok: true, game: withCurrent(game, blank(puzzle)), cost: false };
  if (sheetsLeft(game) <= 0) return { ok: false, reason: 'no-sheets-left' };
  return { ok: true, game: { ...game, sheets: [...game.sheets, blank(puzzle)] }, cost: true };
}

export type Best = { sheet: number; snips: number; flourish: number; fold: FoldId; allSnips: Snip[] };

/** The sheet that counts: fewest snips to the lock, then the earlier sheet. */
export function best(game: Game): Best | null {
  let out: Best | null = null;
  game.sheets.forEach((s, i) => {
    if (s.lockedAt === null || !s.fold) return;
    if (!out || s.lockedAt < out.snips) {
      out = { sheet: i, snips: s.lockedAt, flourish: s.snips.length - s.lockedAt, fold: s.fold, allSnips: s.snips };
    }
  });
  return out;
}

/** True when nothing more can be done except finish. */
export function outOfMoves(game: Game): boolean {
  return currentSheet(game).apart && sheetsLeft(game) <= 0;
}

export type FinishResult = { ok: true; game: Game } | { ok: false; reason: Refusal };

/** End the day. Needs a locked sheet, or no sheets left to try with. */
export function finish(game: Game): FinishResult {
  if (game.done) return { ok: true, game };
  if (!best(game) && sheetsLeft(game) > 0) return { ok: false, reason: 'nothing-to-finish' };
  return { ok: true, game: { ...game, done: true } };
}

// ---------------------------------------------------------------------------
// the record a client sends, and the replay that checks it
// ---------------------------------------------------------------------------

export type GameRecord = { sheets: { fold: FoldId | null; snips: Snip[] }[] };

export function toRecord(game: Game): GameRecord {
  return { sheets: game.sheets.map((s) => ({ fold: s.fold, snips: s.snips })) };
}

export type ReplayResult = { ok: true; game: Game } | { ok: false; reason: Refusal | 'malformed'; sheet: number; snip: number };

/** Rebuild a game from its record by playing every move again. Anything the rules refuse makes the record invalid. */
export function replay(puzzle: Puzzle, record: GameRecord): ReplayResult {
  const bad = (reason: Refusal | 'malformed', sheet = 0, snip = -1): ReplayResult => ({ ok: false, reason, sheet, snip });
  if (!record || !Array.isArray(record.sheets) || record.sheets.length < 1 || record.sheets.length > MAX_SHEETS) return bad('malformed');
  let game = newGame(puzzle);
  for (let i = 0; i < record.sheets.length; i++) {
    const rs = record.sheets[i]!;
    if (!rs || !Array.isArray(rs.snips) || rs.snips.length > 64) return bad('malformed', i);
    if (i > 0) {
      const next = freshSheet(puzzle, game);
      if (!next.ok) return bad(next.reason, i);
      if (!next.cost) return bad('malformed', i);   // an uncut sheet cannot be followed by another
      game = next.game;
    }
    if (rs.fold) {
      const f = chooseFold(puzzle, game, rs.fold);
      if (!f.ok) return bad(f.reason, i);
      game = f.game;
    } else if (rs.snips.length) return bad('no-fold', i);
    for (let k = 0; k < rs.snips.length; k++) {
      const sn = rs.snips[k]!;
      if (!Array.isArray(sn) || sn.length !== 2) return bad('malformed', i, k);
      const r = trySnip(puzzle, game, [sn[0], sn[1]]);
      if (!r.ok) return bad(r.reason, i, k);
      game = r.game;
    }
  }
  return { ok: true, game };
}
