/**
 * Player flakes: a finished flake left as a puzzle for everyone else.
 *
 * What is stored is constrained input only: a fold, a list of snips between marked
 * points, and lamps and pins the server placed. No free text, no images. Every flake
 * carries its maker's name, can be reported by anyone signed in, is hidden the moment
 * it is reported, and can be taken back by its maker.
 *
 * Keys (per subreddit):
 *   flake:<id>           hash   json (the puzzle and its answer), tried, solved, matched, beat, status, reports
 *   flake:<id>:tries     hash   userId -> "solved|snips" (the first try by a player is the one counted)
 *   flakes:live          zset   id -> tries, so the least-tried flake is served first
 *   flakes:seq           hash   date -> how many flakes that day (for ids)
 *   day:<date>:flake     hash   userId -> id of the flake they left that day
 *   day:<date>:traps     hash   userId -> the three versions worked out for them (json, with answers)
 *   flakes:reported      hash   id -> who reported it first (for the moderators' queue)
 *
 * A flake lives 30 days from the day it was left and no longer: tries do not extend it. There is
 * no signal from Reddit when an account is deleted, so the expiry and the maker's own
 * "take it back" are how a flake goes away. The other keys expire 30 days after their last write.
 */
import { SHEET_OF_DAY, weekdayOf } from '../shared/days.ts';
import type { Daily, FoldId, Pt, PuzzleKey, SheetShape, Snip, TrapStats } from '../shared/types.ts';
import type { Player } from './records.ts';
import { dayIndex } from './schedule.ts';
import type { Store } from './store.ts';
import { noteStumped } from './badges.ts';

const KEEP = 30 * 86_400;
const LIVE = 'flakes:live';

export type StoredVersion = {
  version: number; fold: FoldId; sheet: SheetShape; lamps: Pt[]; pins: Pt[];
  par: number; proven: boolean; makerSnips: number; solution: Snip[];
};

export type StoredFlake = StoredVersion & {
  id: string; date: string; seed: number; maker: { id: string; name: string };
  /** Every snip of the maker's flake, for drawing it. */
  flake: Snip[];
};

const flakeKey = (id: string) => `flake:${id}`;
export const isFlakeId = (id: unknown): id is string => typeof id === 'string' && /^f\d{1,5}-\d{1,5}$/.test(id);

// ── the three versions worked out for a player's flake ───────────────────────

export async function cachedVersions(store: Store, date: string, player: Player): Promise<StoredVersion[] | null> {
  const raw = await store.hGet(`day:${date}:traps`, player.id);
  if (raw === undefined) return null;
  try { return JSON.parse(raw) as StoredVersion[]; } catch { return null; }
}

export async function cacheVersions(store: Store, date: string, player: Player, versions: StoredVersion[]): Promise<void> {
  const key = `day:${date}:traps`;
  await store.hSet(key, { [player.id]: JSON.stringify(versions) });
  await store.expire(key, KEEP);
}

// ── leaving a flake, and taking it back ─────────────────────────────────────

export async function flakeIdOf(store: Store, date: string, player: Player): Promise<string | null> {
  return (await store.hGet(`day:${date}:flake`, player.id)) ?? null;
}

/** Leave one version of a flake as a puzzle. One per player per day: the first choice stands. */
export async function leaveFlake(
  store: Store, date: string, player: Player & { name: string }, v: StoredVersion, flake: Snip[], seed: number,
): Promise<{ id: string; already: boolean }> {
  const byDay = `day:${date}:flake`;
  const claimed = await store.hSetNX(byDay, player.id, 'pending');
  if (!claimed) return { id: (await store.hGet(byDay, player.id)) ?? '', already: true };
  const n = await store.hIncrBy('flakes:seq', date, 1);
  const id = `f${Math.max(0, dayIndex(date))}-${n}`;
  const stored: StoredFlake = { ...v, id, date, seed, maker: { id: player.id, name: player.name }, flake };
  await store.hSet(flakeKey(id), { json: JSON.stringify(stored), tried: '0', solved: '0', matched: '0', beat: '0', status: 'live', reports: '0' });
  await store.hSet(byDay, { [player.id]: id });
  await store.zAdd(LIVE, id, 0);
  await Promise.all([store.expire(flakeKey(id), KEEP), store.expire(byDay, KEEP)]);
  return { id, already: false };
}

export async function readFlake(store: Store, id: string): Promise<{ flake: StoredFlake; status: string } | null> {
  const h = await store.hGetAll(flakeKey(id));
  if (!h.json) return null;
  try { return { flake: JSON.parse(h.json) as StoredFlake, status: h.status ?? 'live' }; } catch { return null; }
}

export async function trapStats(store: Store, id: string | null): Promise<TrapStats | null> {
  if (!id || id === 'pending') return null;
  const h = await store.hGetAll(flakeKey(id));
  if (!h.json || h.status === 'removed') return null;
  let makerSnips = 0;
  try { makerSnips = (JSON.parse(h.json) as StoredFlake).makerSnips; } catch { return null; }
  return { id, tried: Number(h.tried ?? 0), solved: Number(h.solved ?? 0), matched: Number(h.matched ?? 0), beat: Number(h.beat ?? 0), makerSnips };
}

/**
 * The maker takes their flake back: it is no longer served or shown, and its puzzle is erased.
 * They may then leave another version that day, unless the one taken back had been reported.
 */
export async function removeFlake(store: Store, date: string, player: Player): Promise<boolean> {
  const id = await flakeIdOf(store, date, player);
  if (!id || id === 'pending') return false;
  const reported = (await store.hGet(flakeKey(id), 'status')) === 'hidden';
  await store.zRem(LIVE, [id]);
  await store.hSet(flakeKey(id), { json: '', status: 'removed' });
  if (!reported) await store.hDel(`day:${date}:flake`, [player.id]);
  return true;
}

/** Anyone signed in can report a flake. It is hidden at once and waits for a moderator. */
export async function reportFlake(store: Store, id: string, by: Player): Promise<boolean> {
  const found = await readFlake(store, id);
  if (!found) return false;
  await store.zRem(LIVE, [id]);
  await store.hSet(flakeKey(id), { status: 'hidden' });
  await store.hIncrBy(flakeKey(id), 'reports', 1);
  await store.hSetNX('flakes:reported', id, by.id);
  await store.expire('flakes:reported', KEEP);
  return true;
}

// ── serving a flake to try, and counting the try ────────────────────────────

/** The least-tried live flake this player did not make and has not tried. */
export async function nextFlakeFor(store: Store, player: Player | null, skip: string[] = []): Promise<StoredFlake | null> {
  const candidates = await store.zLowest(LIVE, 30);
  for (const { member: id } of candidates) {
    if (skip.includes(id)) continue;
    const found = await readFlake(store, id);
    if (!found) { await store.zRem(LIVE, [id]); continue; }      // expired or erased: forget it
    if (found.status !== 'live') continue;
    if (player && found.flake.maker.id === player.id) continue;
    if (player && (await store.hGet(`${flakeKey(id)}:tries`, player.id)) !== undefined) continue;
    return found.flake;
  }
  return null;
}

/** Count a player's first finished try at a flake. Later tries change nothing. */
export async function countTry(store: Store, f: StoredFlake, player: Player, solved: boolean, snips: number | null): Promise<void> {
  if (f.maker.id === player.id) return;
  const tries = `${flakeKey(f.id)}:tries`;
  if (!(await store.hSetNX(tries, player.id, `${solved ? 1 : 0}|${snips ?? ''}`))) return;
  const tried = await store.hIncrBy(flakeKey(f.id), 'tried', 1);
  if (solved && snips !== null) {
    await store.hIncrBy(flakeKey(f.id), 'solved', 1);
    if (snips === f.makerSnips) await store.hIncrBy(flakeKey(f.id), 'matched', 1);
    if (snips < f.makerSnips) await store.hIncrBy(flakeKey(f.id), 'beat', 1);
  } else {
    await noteStumped(store, f.maker.id);         // the maker's flake beat someone
  }
  await store.zAdd(LIVE, f.id, tried);
  await store.expire(tries, KEEP);
}

/** A stored flake as a sheet to play: the maker's fold, their name on it, nothing of the answer. */
export function flakeDaily(f: StoredFlake): Daily {
  const weekday = weekdayOf(f.date);
  const key: PuzzleKey = { par: f.par, proven: f.proven, parByFold: { [f.fold]: f.par }, solution: { fold: f.fold, snips: f.solution } };
  return {
    puzzle: {
      id: f.id, kind: 'flake', no: 0, date: f.date, weekday, sheet: f.sheet, colour: SHEET_OF_DAY[weekday], seed: f.seed,
      lamps: f.lamps, pins: f.pins, folds: [f.fold], fixedFold: f.fold, ghosts: true, hints: [], guided: false, maker: f.maker.name,
    },
    key,
  };
}
