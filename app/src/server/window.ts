/**
 * Today's flakes, the Window and Sunday's Snip.
 *
 *   Today's flakes  every flake left on a day, with its numbers
 *   The Window      one pane a day, for good: the flake that stumped the most people (at least
 *                   MIN_PANE tries). A pane is provisional for two days, so late tries count, then
 *                   frozen: a copy is kept and the flake leaves One more, so it can't be spoiled.
 *                   A day with no flake that qualifies says so. Nothing is invented.
 *   Sunday's Snip   on Saturday afternoon (UTC), the week's panes with at least MIN_SUNDAY tries put
 *                   up their best; it becomes Sunday's daily, credited to its maker. A moderator can
 *                   veto it until Sunday starts. With no candidate, Sunday stays a house sheet.
 *
 * Keys (per subreddit):
 *   window:panes    hash   date -> flake id of the frozen pane, or "" for none
 *   window:art      hash   date -> json copy of the pane (fold, snips, maker, numbers), kept for good
 *   sunday:picks    hash   Sunday's date -> json copy of the picked flake, or "house"
 * When a maker takes a flake back, its pane and any Sunday not yet begun let go of it (forget()).
 */
import { weekdayOf } from '../shared/days.ts';
import type { Daily, FoldId, Snip } from '../shared/types.ts';
import { flakeDaily } from './flakes.ts';
import type { StoredFlake } from './flakes.ts';
import { dailyFor, dayIndex } from './schedule.ts';
import type { Store } from './store.ts';
import { award } from './badges.ts';

export const MIN_PANE = 3;
export const MIN_SUNDAY = 5;
const PANES = 'window:panes', ART = 'window:art', PICKS = 'sunday:picks';

export const shiftDays = (date: string, by: number): string => new Date(Date.parse(date + 'T00:00:00Z') + by * 86_400_000).toISOString().slice(0, 10);

export type FlakeRow = { flake: StoredFlake; status: string; tried: number; solved: number; matched: number; beat: number };
/** Share of the people who tried it that it beat. */
export const stumpOf = (r: { tried: number; solved: number }): number => (r.tried ? (r.tried - r.solved) / r.tried : 0);
const rank = (a: FlakeRow, b: FlakeRow) => stumpOf(b) - stumpOf(a) || b.tried - a.tried;

async function rowOf(store: Store, id: string): Promise<FlakeRow | null> {
  const h = await store.hGetAll(`flake:${id}`);
  if (!h.json) return null;
  try {
    return { flake: JSON.parse(h.json) as StoredFlake, status: h.status ?? 'live', tried: Number(h.tried ?? 0), solved: Number(h.solved ?? 0), matched: Number(h.matched ?? 0), beat: Number(h.beat ?? 0) };
  } catch { return null; }
}

/** Every flake left on a day that is still up (not taken back, not hidden by a report). */
export async function dayFlakes(store: Store, date: string): Promise<FlakeRow[]> {
  const n = Number((await store.hGet('flakes:seq', date)) ?? 0);
  const rows: FlakeRow[] = [];
  for (let k = 1; k <= Math.min(n, 200); k++) {
    const r = await rowOf(store, `f${Math.max(0, dayIndex(date))}-${k}`);
    if (r && (r.status === 'live' || r.status === 'window' || r.status === 'sunday')) rows.push(r);
  }
  return rows.sort(rank);
}

/** What a pane shows: enough to draw the flake and say whose it is and how it did. */
export type PaneArt = { id: string; fold: FoldId; snips: Snip[]; maker: string; tried: number; solved: number };
export type Pane = { date: string; art: PaneArt | null; final: boolean };

const artOf = (r: FlakeRow): PaneArt => ({ id: r.flake.id, fold: r.flake.fold, snips: r.flake.flake, maker: r.flake.maker.name, tried: r.tried, solved: r.solved });

async function retire(store: Store, id: string, as: 'window' | 'sunday'): Promise<void> {
  await store.zRem('flakes:live', [id]);
  await store.hSet(`flake:${id}`, { status: as });
}

/** A day's pane. Today and later: none yet. Yesterday and the day before: the leader so far. Older: frozen. */
export async function paneFor(store: Store, date: string, today: string): Promise<Pane> {
  if (date >= today) return { date, art: null, final: false };
  const frozen = await store.hGet(ART, date);
  if (frozen !== undefined) {
    try { return { date, art: frozen ? (JSON.parse(frozen) as PaneArt) : null, final: true }; } catch { return { date, art: null, final: true }; }
  }
  const best = (await dayFlakes(store, date)).filter((r) => r.tried >= MIN_PANE)[0] ?? null;
  const settled = shiftDays(date, 2) <= today;
  if (settled) {
    await store.hSet(PANES, { [date]: best?.flake.id ?? '' });
    await store.hSet(ART, { [date]: best ? JSON.stringify(artOf(best)) : '' });
    if (best && best.status === 'live') await retire(store, best.flake.id, 'window');
    if (best) await award(store, best.flake.maker.id, ['window']);
  }
  return { date, art: best ? artOf(best) : null, final: settled };
}

// ── Sunday's Snip ────────────────────────────────────────────────────────────

export type SundayPick = { flake: StoredFlake; tried: number; solved: number; from: string };

async function readPick(store: Store, sunday: string): Promise<SundayPick | 'house' | null> {
  const raw = await store.hGet(PICKS, sunday);
  if (raw === undefined) return null;
  if (raw === 'house') return 'house';
  try { return JSON.parse(raw) as SundayPick; } catch { return 'house'; }
}

/** Pick Sunday's Snip from the week's panes, once. Safe to call again: the first pick stands. */
export async function pickSunday(store: Store, sunday: string, today: string): Promise<SundayPick | 'house'> {
  const known = await readPick(store, sunday);
  if (known) return known;
  // a festival on a Sunday keeps its own sheet, built around the day's motif: no Sunday's Snip that week
  if (dailyFor(sunday).puzzle.motifSheet) return 'house';
  let best: { row: FlakeRow; date: string } | null = null;
  for (let k = 6; k >= 1; k--) {
    const date = shiftDays(sunday, -k);
    if (dayIndex(date) < 0) continue;
    const top = (await dayFlakes(store, date)).filter((r) => r.tried >= MIN_SUNDAY && r.status !== 'sunday')[0];
    if (top && (!best || rank(top, best.row) < 0)) best = { row: top, date };
  }
  const pick: SundayPick | 'house' = best ? { flake: best.row.flake, tried: best.row.tried, solved: best.row.solved, from: best.date } : 'house';
  const claimed = await store.hSetNX(PICKS, sunday, pick === 'house' ? 'house' : JSON.stringify(pick));
  if (!claimed) return (await readPick(store, sunday)) ?? 'house';
  if (pick !== 'house') { await retire(store, pick.flake.id, 'sunday'); await award(store, pick.flake.maker.id, ['sunday']); }
  return pick;
}

/** A moderator's veto: Sunday goes back to a house sheet. Only before that Sunday has begun. */
export async function vetoSunday(store: Store, sunday: string, today: string): Promise<'vetoed' | 'started' | 'nothing'> {
  if (sunday <= today) return 'started';
  const known = await readPick(store, sunday);
  if (known === 'house') return 'nothing';
  await store.hSet(PICKS, { [sunday]: 'house' });
  if (known) await store.hSet(`flake:${known.flake.id}`, { status: 'live' });   // back into One more
  return 'vetoed';
}

/** The coming Sunday: today if today is Sunday, else the next one. */
export function comingSunday(today: string): string {
  const back = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].indexOf(weekdayOf(today));
  return shiftDays(today, 6 - back);
}

/** Is it time to pick this Sunday's Snip? From Saturday 12:00 UTC on. */
export function pickTime(sunday: string, now: Date): boolean {
  return now.getTime() >= Date.parse(shiftDays(sunday, -1) + 'T12:00:00Z');
}

/**
 * A day's puzzle, with Sunday's Snip in place where one was picked. Every route that serves,
 * checks or names a day's sheet goes through here, so a Sunday is the same sheet everywhere.
 */
export async function dayOf(store: Store, date: string, now: Date): Promise<Daily> {
  const house = dailyFor(date);
  if (weekdayOf(date) !== 'sun' || dayIndex(date) <= 0 || house.puzzle.motifSheet) return house;
  const pick = pickTime(date, now) ? await pickSunday(store, date, now.toISOString().slice(0, 10)) : await readPick(store, date);
  if (!pick || pick === 'house') return house;
  const f = flakeDaily(pick.flake);
  return {
    puzzle: {
      ...f.puzzle, id: house.puzzle.id, kind: 'daily', no: house.puzzle.no, date, weekday: house.puzzle.weekday,
      colour: house.puzzle.colour, theme: house.puzzle.theme, maker: pick.flake.maker.name, hints: [], guided: false,
      sundaySnip: { from: pick.from, tried: pick.tried, solved: pick.solved },
    },
    key: f.key,
  };
}

/** A maker took their flake back: its pane and any Sunday not yet begun let go of it. */
export async function forget(store: Store, id: string, today: string): Promise<void> {
  const panes = await store.hGetAll(PANES);
  for (const [date, pid] of Object.entries(panes)) {
    if (pid === id) { await store.hSet(PANES, { [date]: '' }); await store.hSet(ART, { [date]: '' }); }
  }
  const picks = await store.hGetAll(PICKS);
  for (const [sunday, raw] of Object.entries(picks)) {
    if (sunday > today && raw.includes(`"id":"${id}"`)) await store.hSet(PICKS, { [sunday]: 'house' });
  }
}

/** Sunday's crown in the Window: still to come, being picked, a house Sunday, or a player's flake. */
export async function sundayCrown(store: Store, sunday: string, today: string): Promise<{ state: 'later' | 'pending' | 'house' | 'snip'; art: (PaneArt & { from: string }) | null }> {
  const pick = await readPick(store, sunday);
  if (pick && pick !== 'house') {
    return { state: 'snip', art: { id: pick.flake.id, fold: pick.flake.fold, snips: pick.flake.flake, maker: pick.flake.maker.name, tried: pick.tried, solved: pick.solved, from: pick.from } };
  }
  if (pick === 'house' || sunday <= today) return { state: sunday <= today ? 'house' : 'later', art: null };
  return { state: shiftDays(sunday, -1) <= today ? 'pending' : 'later', art: null };
}
