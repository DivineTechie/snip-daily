import type { FoldId, Pt, SheetShape } from '../../../assets/materials/flake-geometry.js';
import type { SheetColour } from '../../../assets/materials/paper-render.js';
import type { ThemeId } from './themes.ts';
import type { BadgeId } from './badges.ts';

export type { FoldId, Pt, SheetShape, SheetColour };

/** A snip is two lattice ids of the chosen fold, in the order they were tapped. */
export type Snip = [string, string];

export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

/** What a player is shown. Nothing here gives the answer away. */
export type Puzzle = {
  id: string;
  /** A day's own sheet, an extra house sheet or another player's flake served by "One more", or the guided starter. Only a daily counts for the board, the day's totals and a streak. */
  kind: 'daily' | 'extra' | 'starter' | 'flake';
  /** Running number, "No. 41"; for an extra, its place in the run of extras. */
  no: number;
  /** ISO date, UTC: 2026-11-16. */
  date: string;
  weekday: Weekday;
  sheet: SheetShape;
  colour: SheetColour;
  /** Paper grain seed, so everyone sees the same sheet. */
  seed: number;
  lamps: Pt[];
  pins: Pt[];
  /** Folds on offer. One entry on a fixed-fold day. */
  folds: FoldId[];
  fixedFold: FoldId | null;
  /** Pencil ghosts of lamps and pins on the folded wedge. */
  ghosts: boolean;
  /**
   * Fixed-fold days only, otherwise empty: the snips that free the first piece of a
   * par solution, in order. The marks of the next one pulse, so the day teaches
   * "two taps make a cut" and then "a second cut that meets it makes a hole".
   */
  hints: Snip[];
  /**
   * True when the hints walk the whole solution (No. 1, the starter sheet). The game
   * then only accepts the pulsing marks, so a first-time player cannot wander off.
   */
  guided: boolean;
  /** "house", or the Reddit username of the player whose flake this was. */
  maker: string;
  /** An extra house sheet's level. Absent on every other kind of sheet. */
  level?: Level;
  /** A festive day's dressing (paper colour, garland, name). Absent on ordinary days. */
  theme?: ThemeId;
  /** A festive sheet built around the day's motif: its par answer unfolds into that shape (solver/festive.mjs). */
  motifSheet?: boolean;
  /** Sunday's Snip: a player's flake from the week, picked for Sunday (the day it was left, and how it did). */
  sundaySnip?: { from: string; tried: number; solved: number };
};

/** The answer side. Server-only once the server exists; revealed with the result. */
export type PuzzleKey = {
  par: number;
  /** false: "par ≤ N (maker's)", the proof did not finish in time. */
  proven: boolean;
  parByFold: Partial<Record<FoldId, number | null>>;
  solution: { fold: FoldId; snips: Snip[] };
};

export type Daily = { puzzle: Puzzle; key: PuzzleKey };

/** The day so far, counted from results the server replayed itself. */
export type DayStats = { played: number; solved: number; atPar: number };

/**
 * How a player's flake has done as a puzzle. `makerSnips` is the fewest of the maker's
 * own snips that solve it: "matched" means solved in exactly that many, "beat" in fewer.
 */
export type TrapStats = { id: string; tried: number; solved: number; matched: number; beat: number; makerSnips: number };

/** One way of turning a finished flake into a puzzle. The cuts are the same; the lamps and pins differ. */
export type TrapVersion = { version: number; lamps: Pt[]; pins: Pt[]; par: number; proven: boolean };

/** POST /api/traps: the three versions of this player's flake for a day, or why there are none. */
export type TrapsReply = {
  fold: FoldId | null;
  snips: Snip[];
  versions: TrapVersion[];
  /** Why there is nothing to choose from: the flake has no hole to put a lamp in, and so on. */
  reason: null | 'fell-apart' | 'no-holes' | 'no-room' | 'not-solved';
  /** The version already left, once one has been. */
  chosen: number | null;
};

/** GET /api/more: another player's flake to try, or null when there is none waiting. */
export type MoreReply = { puzzle: Puzzle | null };

/** How hard an extra sheet is. */
export type Level = 'easy' | 'medium' | 'hard';

/** Help taken on a sheet: none, a hint (no cut shown), or a hint and one revealed cut. */
export type Help = 0 | 1 | 2;

/**
 * POST /api/hint. The hint names nothing to cut: par, a fold that cannot reach it, and
 * the ghost marks back on. The reveal, once per sheet and only after the hint, is one
 * snip of a par solution.
 */
export type HintReply = {
  level: 1 | 2;
  par: number;
  /** A fold on offer that cannot reach par, when there is one. */
  badFold: FoldId | null;
  reveal: { fold: FoldId; snip: Snip } | null;
};

/** A signed-in player's standing. rank is 1-based among today's solvers, null if not on the board. */
export type MyStanding = { streak: number; best: number; rank: number | null; of: number; /** Has this player posted their score comment for the day? */ commented: boolean; /** Have they subscribed through the game's own button? (Reddit does not tell apps who is subscribed.) */ subscribed: boolean };

/** GET /api/today */
export type TodayReply = {
  puzzle: Puzzle;
  day: DayStats;
  /** null when signed out: play is open to everyone, records need an account. */
  me: (MyStanding & {
    /** The player's own username, for the challenge they send. */
    name?: string | null;
    result: ResultReply | null;
    /** Help already taken on this sheet. */
    help: Help;
    /** How the flake this player left on this sheet's day is doing, and the one from the day before. */
    trap: TrapStats | null;
    trapBefore: TrapStats | null;
  }) | null;
  /** On the starter post only: where today's own sheet is, when it is up. */
  todayUrl: string | null;
};

/** POST /api/result: what the server found by replaying the record, and the answer. */
export type ResultReply = {
  puzzleId: string;
  solved: boolean;
  /** Snips to the lock on the best sheet; null when unsolved. */
  snips: number | null;
  /** Index of the best sheet, 0-based. */
  sheet: number | null;
  flourish: number;
  fold: FoldId | null;
  /** Every snip of the best sheet, for redrawing the finished flake. */
  flake: Snip[];
  sheetsUsed: number;
  par: number;
  parProven: boolean;
  parSolution: { fold: FoldId; snips: Snip[] };
  day: DayStats;
  me: MyStanding | null;
  /** True when this player had already handed in today: the first result stands. */
  again: boolean;
  /** Extra house sheets this player has not solved yet, by level. */
  extras: Record<Level, number>;
  /** How many extra house sheets there are at each level, so progress can be shown ("2 of 4"). */
  extrasTotal: Record<Level, number>;
  /** Today's new practice sheet at each level is still waiting for this player. */
  extrasNew: Record<Level, boolean>;
  /** A day's sheet only: every badge this player holds, and the ones this result earned. */
  badges?: BadgeId[];
  badgesNew?: BadgeId[];
  /** Help taken on this sheet. A revealed cut keeps a result off the board. */
  help: Help;
  /** Another player's flake is waiting to be tried: whose. Null when none is. */
  more: { by: string } | null;
  /** After playing another player's flake: how that flake has done so far, this try included. */
  trap: TrapStats | null;
};

/** GET /api/extra: the next extra sheet for this player, or null when there are none left. */
export type ExtraReply = { puzzle: Puzzle | null; level: Level; left: number };

/** GET /api/board */
export type BoardReply = {
  date: string;
  no: number;
  rows: { name: string; snips: number; sheet: number; seconds: number; /** Took the hint (no cut shown). */ hinted: boolean }[];
  day: DayStats;
  /** The asking player's name and place, so their row can be marked; null when signed out or not on the board. */
  you: { name: string; rank: number } | null;
};

/** POST /api/comment */
export type CommentReply = { posted: boolean; already: boolean };

/**
 * A day on the calendar. Days to come show only how they will look and feel: never
 * where the lamps and pins are, so nobody can solve tomorrow's sheet today.
 */
export type CalendarDay = {
  date: string;
  no: number;
  weekday: Weekday;
  colour: SheetColour;
  sheet: SheetShape;
  level: Level;
  theme: ThemeId | null;
  state: 'past' | 'today' | 'soon';
  /** When a day to come opens, in ms since the epoch (midnight UTC). */
  opensAt: number | null;
  /** The day's own post, once it is up. */
  url: string | null;
  /** How this player did, on a day that has opened. */
  mine: { solved: boolean; snips: number | null; par: number } | null;
};
export type CalendarReply = { days: CalendarDay[]; today: string };

/** A flake in today's gallery. Its cuts (the answer to its own puzzle) come only to its maker and to people who have tried it. */
export type GalleryFlake = {
  id: string; maker: string; mine: boolean; triedByMe: boolean; tried: number; solved: number;
  fold: FoldId; sheet: SheetShape; seed: number; lamps: Pt[]; pins: Pt[];
  snips: Snip[] | null;
};
/** open: the player has finished the day's sheet, so the flakes (every one an answer to it) can be shown. */
export type GalleryReply = { date: string; no: number; colour: SheetColour; open: boolean; flakes: GalleryFlake[] };

export type PaneArt = { id: string; fold: FoldId; snips: Snip[]; maker: string; tried: number; solved: number };
export type WindowDay = { date: string; weekday: Weekday; colour: SheetColour; state: 'past' | 'today' | 'later'; art: PaneArt | null; final: boolean };
export type WindowWeek = {
  from: string; to: string; days: WindowDay[];
  sunday: { date: string; colour: SheetColour; state: 'later' | 'pending' | 'house' | 'snip'; art: (PaneArt & { from: string }) | null };
};
export type WindowReply = { weeks: WindowWeek[] };
