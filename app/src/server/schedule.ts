/**
 * Which puzzle belongs to which day. SERVER ONLY (it reads the answers).
 *
 * No. 1 is Monday 16 November 2026 (UTC). Monday to Saturday come from the proven
 * queue in order; Sunday is a house puzzle until the community's own Sunday's Snip
 * exists (milestone 4). Everything served from here is labelled "house".
 */
import { SHEET_OF_DAY, weekdayOf } from '../shared/days.ts';
import { themeFor } from '../shared/themes.ts';
import { applySnips } from '../../../assets/materials/flake-geometry.js';
import type { Daily, FoldId, Level, Pt, PuzzleKey, SheetShape, Snip, Weekday } from '../shared/types.ts';
import { MONDAY_01 } from './house.ts';
import { EXTRAS } from './extras.ts';
import { DAILY_EXTRAS } from './extras-daily.ts';
import { QUEUE } from './queue.ts';
import { FESTIVE } from './festive.ts';

export type QueueEntry = {
  id: string; weekday: string; sheet: string; seed: number;
  lamps: number[][]; pins: number[][]; folds: string[]; fixedFold: string | null; ghosts: boolean;
  key: { par: number; proven: boolean; parByFold: Record<string, number | null>; solution: { fold: string; snips: string[][] } };
};

export const EPOCH = '2026-11-16';
const DAY_MS = 86_400_000;
const WEEKS = Math.floor(QUEUE.length / 6);

/** Days since No. 1. Negative before the run starts. */
export function dayIndex(isoDate: string): number {
  return Math.round((Date.parse(isoDate + 'T00:00:00Z') - Date.parse(EPOCH + 'T00:00:00Z')) / DAY_MS);
}

export const isIsoDate = (s: unknown): s is string =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));

export const puzzleIdFor = (isoDate: string): string => `d-${isoDate}`;
export const dateOfPuzzleId = (id: unknown): string | null =>
  typeof id === 'string' && id.startsWith('d-') && isIsoDate(id.slice(2)) ? id.slice(2) : null;

/** Sunday borrows a mid-week board from the far end of the queue, ghosts on. */
function sundayEntry(week: number): QueueEntry {
  const picks = [2, 3, 1];                                   // Wednesday, Thursday, Tuesday
  const fromEnd = WEEKS - 1 - (week % Math.max(1, WEEKS));   // last week first
  return { ...QUEUE[fromEnd * 6 + picks[Math.floor(week / Math.max(1, WEEKS)) % picks.length]!]!, ghosts: true };
}

/**
 * The opening of a par solution up to and including the snip that frees its first
 * piece of paper: the shortest stretch that shows what a snip is for.
 */
function firstPiece(fold: FoldId, snips: Snip[]): Snip[] {
  const log = applySnips(fold, snips).log;
  const freed = log.findIndex((l) => l.effect === 'cut');
  return snips.slice(0, freed < 0 ? 1 : freed + 1);
}

function fromQueue(entry: QueueEntry, isoDate: string, no: number, weekday: Weekday, kind: 'daily' | 'extra' = 'daily'): Daily {
  const key: PuzzleKey = {
    par: entry.key.par,
    proven: entry.key.proven,
    parByFold: entry.key.parByFold as PuzzleKey['parByFold'],
    solution: { fold: entry.key.solution.fold as FoldId, snips: entry.key.solution.snips.map((s) => [s[0]!, s[1]!]) },
  };
  // Only folds the solver solved are offered. A fold with no solution (a lamp's mirror copy on a pin,
  // or nothing within six snips) was meant as a trap, and in play it only felt broken. (22 Nov.)
  const folds = (entry.folds as FoldId[]).filter((f) => f === key.solution.fold || (key.parByFold[f] ?? null) !== null);
  const designedFixed = entry.fixedFold as FoldId | null;
  // one fold left: the sheet starts on it, like a Monday, but without Monday's walked-through first cut
  const fixedFold = designedFixed ?? (folds.length === 1 ? folds[0]! : null);
  return {
    puzzle: {
      id: kind === 'extra' ? extraId(no) : puzzleIdFor(isoDate), kind, no, date: isoDate, weekday,
      sheet: entry.sheet as SheetShape, colour: SHEET_OF_DAY[weekday], seed: entry.seed,
      lamps: entry.lamps as Pt[], pins: entry.pins as Pt[],
      folds, fixedFold, ghosts: entry.ghosts,
      // always leave the player at least the last snip to find (No. 1, the hand-made opener, walks all of its two)
      hints: kind === 'daily' && designedFixed ? firstPiece(designedFixed, key.solution.snips).slice(0, Math.max(1, key.par - 1)) : [],
      guided: false,
      maker: 'house',
    },
    key,
  };
}

// ── extras: house sheets for "One more" ──────────────────────────────────────

/** The generator grades every sheet by the weekday it was built for: that is its level. */
const LEVEL_OF: Record<string, Level> = { mon: 'easy', tue: 'easy', wed: 'medium', thu: 'medium', fri: 'hard', sat: 'hard' };
export const EXTRA_COUNT = EXTRAS.length;
export const extraId = (n: number): string => `x-${n}`;

// ── daily practice: three new house sheets a day ─────────────────────────────
// Numbers 1-12 are the first house sheets; 101 and up are the daily pool, dealt out one Easy,
// one Medium and one Hard a day from PRACTICE_START. A day's sheets can't be had before that day.

export const PRACTICE_START = '2026-11-23';
const DAILY_BASE = 100;
const dailyLevel = (i: number): Level => LEVEL_OF[DAILY_EXTRAS[i]?.weekday ?? 'sat'] ?? 'hard';
/** Christmas Day's sheet: the first medium twelfth-fold sheet in the pool, a snowflake, kept back for the day. */
export const CHRISTMAS_POOL_INDEX = DAILY_EXTRAS.findIndex((e, i) => e.key.solution.fold === 'twelfth' && dailyLevel(i) === 'medium');
/** The pool, by level, in the order the days receive them. */
const POOL: Record<Level, number[]> = { easy: [], medium: [], hard: [] };
DAILY_EXTRAS.forEach((_, i) => { if (i !== CHRISTMAS_POOL_INDEX) POOL[dailyLevel(i)].push(i); });
const daysSince = (date: string) => Math.round((Date.parse(date + 'T00:00:00Z') - Date.parse(PRACTICE_START + 'T00:00:00Z')) / 86_400_000);

/** The day a practice sheet opens, or null for one of the first twelve (always open). */
function opensOn(n: number): string | null {
  if (n <= DAILY_BASE) return null;
  const i = n - DAILY_BASE - 1;
  const k = POOL[dailyLevel(i)].indexOf(i);
  if (k < 0) return '9999-12-31';                         // kept back (Christmas): never served as practice
  return new Date(Date.parse(PRACTICE_START + 'T00:00:00Z') + k * 86_400_000).toISOString().slice(0, 10);
}

export const extraNumber = (id: unknown): number | null => {
  const m = typeof id === 'string' ? /^x-(\d{1,3})$/.exec(id) : null;
  const n = m ? Number(m[1]) : 0;
  if (n >= 1 && n <= EXTRAS.length) return n;
  return n > DAILY_BASE && n <= DAILY_BASE + DAILY_EXTRAS.length ? n : null;
};

/** Today's three new practice sheets, one per level (null where the pool has run out). */
export function practiceOn(date: string): Record<Level, number | null> {
  const d = daysSince(date);
  const at = (level: Level) => (d >= 0 && d < POOL[level].length ? DAILY_BASE + POOL[level][d]! + 1 : null);
  return { easy: at('easy'), medium: at('medium'), hard: at('hard') };
}

/** Every practice sheet open on a day at a level: today's new one first, then the days before it, newest first, then the first twelve. */
export function extrasOpenAt(level: Level, date: string): number[] {
  const d = Math.min(daysSince(date), POOL[level].length - 1);
  const daily: number[] = [];
  for (let k = d; k >= 0; k--) daily.push(DAILY_BASE + POOL[level][k]! + 1);
  return [...daily, ...extrasAt(level)];
}

export const LEVELS: Level[] = ['easy', 'medium', 'hard'];
/** How hard a day's sheet is, by the weekday it was made for (Sunday's comes from the week's harder end). */
export const levelOfDay = (weekday: string): Level => LEVEL_OF[weekday] ?? 'medium';
export const extraLevel = (n: number): Level => (n > DAILY_BASE ? dailyLevel(n - DAILY_BASE - 1) : LEVEL_OF[EXTRAS[n - 1]?.weekday ?? 'sat'] ?? 'hard');
/** The numbers of the extras at a level, in serving order. */
export const extrasAt = (level: Level): number[] => EXTRAS.map((_, i) => i + 1).filter((n) => extraLevel(n) === level);

// ── the starter: the guided first sheet, on its own standing post ─────────────

export const STARTER_ID = 's-1';

/** The starter sheet. The same board as No. 1, but a demo: nothing about it is kept or counted. */
export function starterDaily(isoDate: string): Daily {
  return { puzzle: { ...MONDAY_01.puzzle, id: STARTER_ID, kind: 'starter', no: 0, date: isoDate, weekday: weekdayOf(isoDate), colour: 'oat' }, key: MONDAY_01.key };
}

/** Extra sheet n (1-based), easiest first. Its paper takes the colour of the day it is played on. */
export function extraFor(n: number, isoDate: string): Daily | null {
  const opens = opensOn(n);
  if (opens && opens > isoDate) return null;               // not open yet: nobody gets tomorrow's practice early
  const entry = n > DAILY_BASE ? DAILY_EXTRAS[n - DAILY_BASE - 1] : EXTRAS[n - 1];
  if (!entry) return null;
  const daily = fromQueue(entry, isoDate, n, weekdayOf(isoDate), 'extra');
  return { ...daily, puzzle: { ...daily.puzzle, level: extraLevel(n) } };
}

/**
 * The order extras go up as practice posts: the first of each level, then the second of
 * each, and so on, so the subreddit never has a run of one difficulty.
 */
export function practiceOrder(): number[] {
  const by = LEVELS.map((l) => extrasAt(l));
  const out: number[] = [];
  for (let i = 0; by.some((list) => i < list.length); i++) for (const list of by) if (list[i] !== undefined) out.push(list[i]!);
  return out;
}

/** The puzzle and its answer for a date. Dates before the run get No. 1. */
export function dailyFor(isoDate: string): Daily {
  const index = Math.max(0, dayIndex(isoDate));
  const date = index === 0 && dayIndex(isoDate) < 0 ? EPOCH : isoDate;
  const weekday = weekdayOf(date);
  const week = Math.floor(index / 7), dow = index % 7;
  const no = index + 1;
  if (index === 0) {
    return { puzzle: { ...MONDAY_01.puzzle, id: puzzleIdFor(date), no, date }, key: MONDAY_01.key };
  }
  // A festive day built around its motif (solver/festive.mjs): its par answer unfolds into a ring of
  // lights, a star or a snowflake. Otherwise Christmas Day falls back on a twelfth-fold sheet from the pool.
  const festive = FESTIVE[date];
  const christmas = date.slice(5) === '12-25' && CHRISTMAS_POOL_INDEX >= 0 ? DAILY_EXTRAS[CHRISTMAS_POOL_INDEX] : undefined;
  const entry = festive ?? christmas ?? (dow === 6 ? sundayEntry(week) : QUEUE[(week * 6 + dow) % QUEUE.length]!);
  const d = dressed(fromQueue(entry, date, no, weekday));
  // walked-through first cuts stay a Monday thing, festive or not
  return festive ? { ...d, puzzle: { ...d.puzzle, motifSheet: true, hints: weekday === 'mon' ? d.puzzle.hints : [] } } : d;
}

/** A festive day keeps its puzzle and its rules; only the paper and the dressing change. */
function dressed(d: Daily): Daily {
  const theme = themeFor(d.puzzle.date);
  return theme ? { ...d, puzzle: { ...d.puzzle, colour: theme.colour, theme: theme.id } } : d;
}
