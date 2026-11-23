/** Types for derive.mjs (TypeScript pairs a .mjs file with a .d.mts one). The .mjs file is the source of truth; keep this in step with it. */
import type { FoldId, Pt, SheetShape } from '../assets/materials/flake-geometry.js';

export type DerivedPuzzle = {
  version: number;
  fold: FoldId;
  sheet: SheetShape;
  lamps: Pt[];
  pins: Pt[];
  /** The proven minimum, or null when the proof ran out of time. */
  par: number | null;
  proven: boolean;
  /** The shortest part of the maker's own snips that solves it: an upper bound on par. */
  parUpper: number;
  solution: { fold: FoldId; snips: [string, string][] };
  /** Every snip of the maker's flake, flourish included. */
  makerSnips: number;
  ms: number;
};

export type DeriveResult = {
  puzzles: DerivedPuzzle[];
  reason: null | 'fell-apart' | 'no-holes' | 'no-room';
  message: string | null;
};

export function derivePuzzles(foldId: FoldId, snips: readonly (readonly [string, string])[], seed?: number, opts?: { budgetMs?: number }): DeriveResult;
