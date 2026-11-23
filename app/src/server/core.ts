/**
 * Request handling that does not depend on Reddit, so the local harness and the
 * Devvit server answer the same way.
 *
 *   GET  /api/today      the sheet for this post without its answer, the day's totals,
 *                        and the player's standing (and their result, if handed in)
 *   POST /api/result     a finished game's record; the server replays every snip
 *                        through the rules and answers with the score it found and,
 *                        only then, par. A day's first result per player is kept.
 *   POST /api/hint       a hint (no cut shown), then at most one revealed cut
 *   GET  /api/extra      "One more": the next extra house sheet at a level
 *   GET  /api/more       "One more": another player's flake to try
 *   POST /api/traps      the three puzzle versions of this player's finished flake
 *   POST /api/trap       leave one of them for everyone else; /api/trap/remove takes it back
 *   POST /api/report     report a player's flake: it is hidden at once
 *   GET  /api/board      the day's best
 *   POST /api/comment    the opt-in score comment, written by the server
 *   POST /api/subscribe  the opt-in subscribe
 *
 * A score is never taken from the client: the record holds snips, not numbers.
 * Only a day's own sheet counts for the board, the totals and a streak; the starter
 * and the extras are checked the same way and kept nowhere.
 * Signed-out players can play and are checked the same way; nothing is kept for them.
 */
import { best, replay, sheetsLeft } from '../shared/game.ts';
import type { GameRecord } from '../shared/game.ts';
import { todayUTC, weekdayOf } from '../shared/days.ts';
import { scoreLine } from '../shared/score-line.ts';
import type {
  BoardReply, CommentReply, Daily, ExtraReply, FoldId, Help, HintReply, Level, MoreReply, ResultReply, Snip, TodayReply, TrapsReply, CalendarDay, CalendarReply, GalleryFlake, GalleryReply, WindowDay, WindowReply, WindowWeek,
} from '../shared/types.ts';
import { derivePuzzles } from '../../../solver/derive.mjs';
import { award, badgesOf } from './badges.ts';
import { topBadge } from '../shared/badges.ts';
import type { BadgeId } from '../shared/badges.ts';
import { dayFlakes, dayOf, forget, paneFor, shiftDays as dayShift, sundayCrown } from './window.ts';
import {
  cacheVersions, cachedVersions, countTry, flakeDaily, flakeIdOf, isFlakeId, leaveFlake, nextFlakeFor, readFlake, removeFlake,
  reportFlake, trapStats,
} from './flakes.ts';
import type { StoredVersion } from './flakes.ts';
import {
  board, claimComment, dayStats, extrasPlayed, helpTaken, keepResult, noteExtra, noteHelp, noteStart, noteSubscribed,
  releaseComment, standing, storedResult,
} from './records.ts';
import type { HelpTaken, Player, Verdict } from './records.ts';
import {
  EPOCH, LEVELS, STARTER_ID, dailyFor, levelOfDay, dateOfPuzzleId, dayIndex, extraFor, extraLevel, extraNumber, extrasAt, extrasOpenAt, practiceOn, isIsoDate, starterDaily,
} from './schedule.ts';
import type { Store } from './store.ts';

export type ApiRequest = {
  method: string;
  path: string;
  params: URLSearchParams;
  body?: unknown;
  store: Store;
  /** The signed-in player, or null. */
  player: Player | null;
  /** The date of the post this request came from, when the server knows it. An old post keeps its own puzzle. */
  postDate?: string | null;
  /** The request came from the subreddit's standing starter post. */
  starter?: boolean;
  /** The request came from a standing practice post: the number of the extra sheet it serves. */
  practice?: number | null;
  /** Where today's own post is, when it is up (shown on the starter and on practice posts). */
  todayUrl?: string | null;
  /** The post made for a day, when there is one (Reddit only). */
  postUrl?: (date: string) => Promise<string | null>;
  /** Things only Reddit can do. Absent in tests that do not need them. */
  actions?: Actions;
  /** Local harness only: lets `?date=` pick any day and `?starter` ask for the starter. Never set on Reddit. */
  dev?: boolean;
  now?: Date;
};
export type ApiResult = { status: number; body: unknown };

export type Actions = {
  /** Post `text` as the player's reply under the day's pinned score comment. Throws if it cannot. */
  postScore(a: { date: string; no: number; text: string; player: Player }): Promise<void>;
  /** Subscribe the asking player to this subreddit. Throws if it cannot. */
  subscribe(): Promise<void>;
  /** Set the player's flair in this subreddit. Best effort: a failure is logged, never shown. */
  setFlair(a: { player: Player; text: string }): Promise<void>;
};

/** Solver flair: how many days this player has reached par. */
/** Solver flair: days at par, and the player's best badge when it says more than that. */
export const solverFlair = (pars: number, badges: BadgeId[] = []): string => {
  const top = topBadge(badges.filter((b) => b !== 'on-par' && b !== 'par-10' && b !== 'first-flake'));
  return `✂︎ par ×${pars}${top ? ` · ${top.name}` : ''}`;
};

const fail = (status: number, error: string, extra: object = {}): ApiResult => ({ status, body: { error, ...extra } });
const nowOf = (req: ApiRequest) => req.now ?? new Date();
const isStarter = (req: ApiRequest) => req.starter === true || (req.dev === true && req.params.has('starter'));
/** The extra a practice post serves, or null for any other post. */
const practiceOf = (req: ApiRequest): number | null =>
  extraNumber(`x-${req.practice ?? (req.dev === true ? req.params.get('practice') : null) ?? ''}`);

function dateFor(req: ApiRequest): string {
  const asked = req.params.get('date');
  if (req.dev && isIsoDate(asked)) return asked;
  const today = todayUTC(req.now);
  // a post never shows a day that has not happened
  if (isIsoDate(req.postDate) && dayIndex(req.postDate) <= dayIndex(today)) return req.postDate;
  return today;
}

/** Extra sheets still waiting for whoever is asking, by level. `seen` is what a signed-out client says it has played. */
async function extrasLeftFor(req: ApiRequest, seen: number[] = []): Promise<Record<Level, number>> {
  const today = todayUTC(nowOf(req));
  const played = new Set([...(req.player ? await extrasPlayed(req.store, req.player) : []), ...seen]);
  const left = { easy: 0, medium: 0, hard: 0 };
  for (const level of LEVELS) left[level] = extrasOpenAt(level, today).filter((n) => !played.has(n)).length;
  return left;
}

/** How many practice sheets are open at each level today: it grows by one a level a day. */
function extrasTotalFor(req: ApiRequest): Record<Level, number> {
  const today = todayUTC(nowOf(req));
  return { easy: extrasOpenAt('easy', today).length, medium: extrasOpenAt('medium', today).length, hard: extrasOpenAt('hard', today).length };
}

/** Today's new practice sheet at each level, still to be solved by this player. */
async function extrasNewFor(req: ApiRequest, seen: number[] = []): Promise<Record<Level, boolean>> {
  const played = new Set([...(req.player ? await extrasPlayed(req.store, req.player) : []), ...seen]);
  const today = practiceOn(todayUTC(nowOf(req)));
  return { easy: today.easy !== null && !played.has(today.easy), medium: today.medium !== null && !played.has(today.medium), hard: today.hard !== null && !played.has(today.hard) };
}

/** Flakes a signed-out client says it has already tried this session. */
const skipOf = (req: ApiRequest): string[] => (req.params.get('skip') ?? '').split(',').filter(isFlakeId).slice(0, 64);

/** Whose flake is waiting for this player, if any. */
async function moreFor(req: ApiRequest, skip: string[] = []): Promise<{ by: string } | null> {
  const f = await nextFlakeFor(req.store, req.player, [...skipOf(req), ...skip]);
  return f ? { by: f.maker.name } : null;
}

const yesterdayOf = (date: string): string => new Date(Date.parse(date + 'T00:00:00Z') - 86_400_000).toISOString().slice(0, 10);

const seenOf = (req: ApiRequest): number[] =>
  (req.params.get('seen') ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 64);

// ── today ───────────────────────────────────────────────────────────────────

async function today(req: ApiRequest): Promise<ApiResult> {
  const now = nowOf(req);
  const todayDate = todayUTC(now), todayIdx = dayIndex(todayDate);
  if (isStarter(req)) {
    const { puzzle } = starterDaily(todayDate);
    const me: TodayReply['me'] = req.player ? { ...(await standing(req.store, todayDate, req.player, todayIdx)), result: null, help: 0, trap: null, trapBefore: null } : null;
    const reply: TodayReply = { puzzle, day: { played: 0, solved: 0, atPar: 0 }, me, todayUrl: req.todayUrl ?? null };
    return { status: 200, body: reply };
  }
  const practice = practiceOf(req);
  const extra = practice !== null ? extraFor(practice, todayDate) : null;
  if (extra) {
    // a practice post: one extra house sheet, checked like any sheet and counted nowhere but the player's own tally
    const me: TodayReply['me'] = req.player ? { ...(await standing(req.store, todayDate, req.player, todayIdx)), result: null, help: 0, trap: null, trapBefore: null } : null;
    const reply: TodayReply = { puzzle: extra.puzzle, day: { played: 0, solved: 0, atPar: 0 }, me, todayUrl: req.todayUrl ?? null };
    return { status: 200, body: reply };
  }
  const { puzzle } = await dayOf(req.store, dateFor(req), now);
  let me: TodayReply['me'] = null;
  if (req.player) {
    await noteStart(req.store, puzzle.date, req.player, now.getTime());
    const [mine, result, help] = await Promise.all([
      standing(req.store, puzzle.date, req.player, todayIdx),
      storedResult(req.store, puzzle.date, req.player),
      helpTaken(req.store, puzzle.date, req.player),
    ]);
    me = {
      ...mine, name: req.player.name ?? null, help: help.level,
      trap: await trapStats(req.store, await flakeIdOf(req.store, puzzle.date, req.player)),
      trapBefore: await trapStats(req.store, await flakeIdOf(req.store, yesterdayOf(puzzle.date), req.player)),
      result: result ? {
        ...result, help: result.help ?? 0, day: await dayStats(req.store, puzzle.date), me: mine, again: true,
        extras: await extrasLeftFor(req), extrasTotal: extrasTotalFor(req), extrasNew: await extrasNewFor(req), more: await moreFor(req), trap: null,
        badges: await badgesOf(req.store, req.player.id),
      } : null,
    };
  }
  const reply: TodayReply = { puzzle, day: await dayStats(req.store, puzzle.date), me, todayUrl: null };
  return { status: 200, body: reply };
}

// ── results ─────────────────────────────────────────────────────────────────

type Checked = { verdict: Verdict } | { refused: ApiResult };

/** Replay a record against a sheet. Nothing is believed except the snips. */
function check(daily: Daily, record: unknown, help: Help): Checked {
  const { puzzle, key } = daily;
  const played = replay(puzzle, record as GameRecord);
  if (!played.ok) return { refused: fail(422, 'record refused', { reason: played.reason, sheet: played.sheet, snip: played.snip }) };
  const top = best(played.game);
  // the answer is only for a sheet that is over: solved, or out of sheets
  if (!top && sheetsLeft(played.game) > 0) return { refused: fail(409, 'not finished') };
  return {
    verdict: {
      puzzleId: puzzle.id,
      solved: top !== null,
      snips: top?.snips ?? null,
      sheet: top?.sheet ?? null,
      flourish: top?.flourish ?? 0,
      fold: top?.fold ?? null,
      flake: top?.allSnips ?? [],
      sheetsUsed: played.game.sheets.filter((s) => s.snips.length > 0).length,
      par: key.par,
      parProven: key.proven,
      parSolution: key.solution,
      help,
    },
  };
}

/** The starter or an extra handed in: checked by replay like any sheet, kept off the day's totals, board and streak. */
async function practiceResult(req: ApiRequest, daily: Daily, record: unknown, extraN: number | null): Promise<ApiResult> {
  const now = nowOf(req);
  const body = (req.body ?? {}) as { help?: unknown };
  const help: Help = body.help === 2 ? 2 : body.help === 1 ? 1 : 0;   // nothing rides on it here, so the client's word will do
  const checked = check(daily, record, help);
  if ('refused' in checked) return checked.refused;
  const seen = seenOf(req);
  // an extra counts as done once it is solved; until then it stays open and comes round again
  if (extraN !== null && checked.verdict.solved) { if (req.player) await noteExtra(req.store, req.player, extraN); else seen.push(extraN); }
  const reply: ResultReply = {
    ...checked.verdict,
    day: { played: 0, solved: 0, atPar: 0 },
    me: req.player ? await standing(req.store, todayUTC(now), req.player, dayIndex(todayUTC(now))) : null,
    again: false,
    extras: await extrasLeftFor(req, seen),
    extrasTotal: extrasTotalFor(req),
    extrasNew: await extrasNewFor(req, seen),
    more: await moreFor(req),
    trap: null,
  };
  return { status: 200, body: reply };
}

/**
 * Another player's flake handed in: checked by replay like any sheet. A signed-in
 * player's first finished try is counted for the flake's maker; nothing else is kept.
 */
async function flakeResult(req: ApiRequest, id: string, record: unknown): Promise<ApiResult> {
  const now = nowOf(req);
  const found = await readFlake(req.store, id);
  if (!found || found.status === 'removed') return fail(410, 'flake gone');
  const body = (req.body ?? {}) as { help?: unknown };
  const help: Help = body.help === 2 ? 2 : body.help === 1 ? 1 : 0;
  const checked = check(flakeDaily(found.flake), record, help);
  if ('refused' in checked) return checked.refused;
  if (req.player && found.status === 'live') await countTry(req.store, found.flake, req.player, checked.verdict.solved, checked.verdict.snips);
  const reply: ResultReply = {
    ...checked.verdict,
    day: { played: 0, solved: 0, atPar: 0 },
    me: req.player ? await standing(req.store, todayUTC(now), req.player, dayIndex(todayUTC(now))) : null,
    again: false,
    extras: await extrasLeftFor(req),
    extrasTotal: extrasTotalFor(req),
    extrasNew: await extrasNewFor(req),
    more: await moreFor(req, [id]),
    trap: await trapStats(req.store, id),
  };
  return { status: 200, body: reply };
}

async function result(req: ApiRequest): Promise<ApiResult> {
  const body = (req.body ?? {}) as { puzzleId?: unknown; record?: unknown };
  const now = nowOf(req);
  if (body.puzzleId === STARTER_ID) return practiceResult(req, starterDaily(todayUTC(now)), body.record, null);
  const xn = extraNumber(body.puzzleId);
  if (xn !== null) {
    const x = extraFor(xn, todayUTC(now));
    if (!x) return fail(404, 'not open yet');           // a practice sheet before its day
    return practiceResult(req, x, body.record, xn);
  }
  if (isFlakeId(body.puzzleId)) return flakeResult(req, body.puzzleId, body.record);

  const date = dateOfPuzzleId(body.puzzleId);
  if (!date) return fail(400, 'unknown puzzle');
  const todayIdx = dayIndex(todayUTC(now));
  // answers for days that have not happened are never given out
  if (!req.dev && dayIndex(date) > todayIdx) return fail(400, 'unknown puzzle');
  const daily = await dayOf(req.store, date, now);
  const { puzzle } = daily;
  if (puzzle.id !== body.puzzleId) return fail(400, 'unknown puzzle');

  // a player who has already handed in gets the result that stands, whatever they send now
  if (req.player) {
    const kept = await storedResult(req.store, puzzle.date, req.player);
    if (kept) {
      const reply: ResultReply = {
        ...kept, help: kept.help ?? 0,
        day: await dayStats(req.store, puzzle.date), me: await standing(req.store, puzzle.date, req.player, todayIdx), again: true,
        extras: await extrasLeftFor(req), extrasTotal: extrasTotalFor(req), extrasNew: await extrasNewFor(req), more: await moreFor(req), trap: null,
      };
      return { status: 200, body: reply };
    }
  }

  // help taken is the server's own record for a signed-in player; nothing is kept for anyone else
  const help: Help = req.player ? (await helpTaken(req.store, puzzle.date, req.player)).level : 0;
  const checked = check(daily, body.record, help);
  if ('refused' in checked) return checked.refused;
  let again = false, stored = checked.verdict;
  let badges: BadgeId[] | undefined, badgesNew: BadgeId[] | undefined;
  if (req.player) {
    const kept = await keepResult(req.store, puzzle.date, dayIndex(puzzle.date), req.player, checked.verdict, now.getTime(), dayIndex(puzzle.date) === todayIdx,
      !!puzzle.sundaySnip && !!req.player.name && req.player.name === puzzle.maker);
    again = kept.again; stored = kept.stored;
    // badges for what this result did: only on the first hand-in, which is the one that counts
    if (!kept.again) {
      const st = await standing(req.store, puzzle.date, req.player, todayIdx);
      const earned: BadgeId[] = [];
      if (stored.solved) earned.push('first-flake');
      if (stored.solved && stored.help < 2 && (stored.snips ?? 99) <= stored.par) earned.push('on-par');
      if ((kept.pars ?? 0) >= 10) earned.push('par-10');
      if (st.streak >= 3) earned.push('streak-3');
      if (st.streak >= 7) earned.push('streak-7');
      if (st.streak >= 30) earned.push('streak-30');
      badgesNew = await award(req.store, req.player.id, earned);
    }
    badges = await badgesOf(req.store, req.player.id);
    if (kept.pars !== null && req.player.name && req.actions) {
      try { await req.actions.setFlair({ player: req.player, text: solverFlair(kept.pars, badges) }); } catch (err) { console.error('flair failed', err); }
    }
  }
  const reply: ResultReply = {
    ...stored,
    day: await dayStats(req.store, puzzle.date),
    me: req.player ? await standing(req.store, puzzle.date, req.player, todayIdx) : null,
    again,
    extras: await extrasLeftFor(req),
    extrasTotal: extrasTotalFor(req),
    extrasNew: await extrasNewFor(req),
    more: await moreFor(req),
    trap: null,
    badges, badgesNew,
  };
  return { status: 200, body: reply };
}

// ── hint and reveal ─────────────────────────────────────────────────────────

/** A fold on offer that cannot reach par: one with no solution if there is one, else the dearest. */
function badFold(daily: Daily): FoldId | null {
  const { puzzle, key } = daily;
  if (puzzle.folds.length < 2) return null;
  const others = puzzle.folds.filter((f) => f !== key.solution.fold);
  const dead = others.find((f) => (key.parByFold[f] ?? null) === null);
  if (dead) return dead;
  const dearer = others.filter((f) => (key.parByFold[f] ?? 0) > key.par).sort((a, b) => (key.parByFold[b] ?? 0) - (key.parByFold[a] ?? 0));
  return dearer[0] ?? null;
}

const sameSnip = (a: readonly string[], b: readonly string[]) => (a[0] === b[0] && a[1] === b[1]) || (a[0] === b[1] && a[1] === b[0]);

/**
 * The hint names nothing to cut: par, and a fold that cannot reach it. The reveal is
 * one snip of a par solution: the first one the player has not already made, on the
 * par fold. A day's sheet allows one reveal, and only after the hint; for a signed-in
 * player both are recorded before anything is said, and show on the result.
 */
async function hint(req: ApiRequest): Promise<ApiResult> {
  const body = (req.body ?? {}) as { puzzleId?: unknown; want?: unknown; fold?: unknown; have?: unknown };
  const now = nowOf(req);
  const xn = extraNumber(body.puzzleId);
  const date = dateOfPuzzleId(body.puzzleId);
  const flake = isFlakeId(body.puzzleId) ? await readFlake(req.store, body.puzzleId) : null;
  const daily = body.puzzleId === STARTER_ID ? starterDaily(todayUTC(now))
    : xn !== null ? extraFor(xn, todayUTC(now))
    : flake && flake.status !== 'removed' ? flakeDaily(flake.flake)
    : date && (req.dev || dayIndex(date) <= dayIndex(todayUTC(now))) ? await dayOf(req.store, date, now) : null;
  if (!daily || daily.puzzle.id !== body.puzzleId) return fail(400, 'unknown puzzle');
  const want = body.want === 2 ? 2 : 1;
  const counts = daily.puzzle.kind === 'daily' && req.player !== null;

  let taken: HelpTaken = counts ? await helpTaken(req.store, daily.puzzle.date, req.player!) : { level: 0, reveal: null };
  if (counts && (await storedResult(req.store, daily.puzzle.date, req.player!))) return fail(409, 'already finished');
  if (want === 2 && counts && taken.level < 1) return fail(409, 'hint first');

  let reveal = taken.reveal;
  if (want === 2 && !reveal) {
    const have = Array.isArray(body.have) && body.fold === daily.key.solution.fold
      ? (body.have as unknown[]).filter((s): s is Snip => Array.isArray(s) && s.length === 2 && typeof s[0] === 'string' && typeof s[1] === 'string').slice(0, 64)
      : [];
    const snip = daily.key.solution.snips.find((s) => !have.some((h) => sameSnip(h, s))) ?? daily.key.solution.snips[0]!;
    reveal = { fold: daily.key.solution.fold, snip };
  }
  const level: 1 | 2 = want === 2 || taken.level === 2 ? 2 : 1;
  if (counts && level > taken.level) {
    taken = { level, reveal: level === 2 ? reveal : null };
    await noteHelp(req.store, daily.puzzle.date, req.player!, taken);
  }
  const reply: HintReply = { level, par: daily.key.par, badFold: badFold(daily), reveal: level === 2 ? reveal : null };
  return { status: 200, body: reply };
}

// ── one more ────────────────────────────────────────────────────────────────

/** "One more": the next extra house sheet at the asked level that this player has not handed in. */
async function extra(req: ApiRequest): Promise<ApiResult> {
  const asked = req.params.get('level');
  const level: Level = asked === 'medium' || asked === 'hard' ? asked : 'easy';
  const played = new Set([...(req.player ? await extrasPlayed(req.store, req.player) : []), ...seenOf(req)]);
  // today's new sheet first, then the days before, then the first twelve
  const open = extrasOpenAt(level, todayUTC(nowOf(req))).filter((n) => !played.has(n));
  const next = open.length ? extraFor(open[0]!, todayUTC(nowOf(req))) : null;
  const reply: ExtraReply = { puzzle: next?.puzzle ?? null, level, left: open.length };
  return { status: 200, body: reply };
}

// ── player flakes: leave one, try one, report one ───────────────────────────

/** A seed that is the same every time for one player and day, so the three versions do not change on a reload. */
function seedFor(date: string, player: { id: string }): number {
  let h = 2166136261;
  for (const ch of date + player.id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return (h >>> 0) % 1_000_000;
}

/**
 * The three puzzle versions of this player's finished flake for a day: the same cuts,
 * with lamps and pins placed three ways, each with par proven where the proof fits in
 * the time. Worked out once and kept, so choosing one does not mean working it out again.
 */
async function traps(req: ApiRequest): Promise<ApiResult> {
  if (!req.player) return fail(401, 'signed out');
  const date = dateOfPuzzleId((req.body as { puzzleId?: unknown } | undefined)?.puzzleId);
  if (!date) return fail(400, 'unknown puzzle');
  const kept = await storedResult(req.store, date, req.player);
  if (!kept) return fail(409, 'not finished');
  const none = (reason: TrapsReply['reason']): ApiResult => {
    const reply: TrapsReply = { fold: kept.fold, snips: kept.flake, versions: [], reason, chosen: null };
    return { status: 200, body: reply };
  };
  if (!kept.solved || !kept.fold) return none('not-solved');

  let versions = await cachedVersions(req.store, date, req.player);
  let reason: TrapsReply['reason'] = null;
  if (!versions) {
    const made = derivePuzzles(kept.fold, kept.flake, seedFor(date, req.player), { budgetMs: 6000 });
    reason = made.reason;
    versions = made.puzzles.map((p): StoredVersion => ({
      version: p.version, fold: p.fold, sheet: p.sheet, lamps: p.lamps, pins: p.pins,
      par: p.proven && p.par !== null ? p.par : p.parUpper, proven: p.proven, makerSnips: p.parUpper, solution: p.solution.snips,
    }));
    await cacheVersions(req.store, date, req.player, versions);
  }
  if (!versions.length) return none(reason ?? 'no-holes');
  const leftId = await flakeIdOf(req.store, date, req.player);
  const left = leftId && leftId !== 'pending' ? await readFlake(req.store, leftId) : null;
  const reply: TrapsReply = {
    fold: kept.fold, snips: kept.flake, reason: null,
    versions: versions.map((v) => ({ version: v.version, lamps: v.lamps, pins: v.pins, par: v.par, proven: v.proven })),
    chosen: left && left.status !== 'removed' ? left.flake.version : null,
  };
  return { status: 200, body: reply };
}

/** Leave one version for everyone else, with the maker's name on it. One per player per day. */
async function leaveTrap(req: ApiRequest): Promise<ApiResult> {
  if (!req.player) return fail(401, 'signed out');
  if (!req.player.name) return fail(409, 'no name');     // nothing goes out unattributed
  const body = (req.body ?? {}) as { puzzleId?: unknown; version?: unknown };
  const date = dateOfPuzzleId(body.puzzleId);
  if (!date) return fail(400, 'unknown puzzle');
  const kept = await storedResult(req.store, date, req.player);
  const versions = await cachedVersions(req.store, date, req.player);
  const v = versions?.find((x) => x.version === body.version);
  if (!kept || !kept.solved || !v) return fail(409, 'nothing to leave');
  const out = await leaveFlake(req.store, date, { id: req.player.id, name: req.player.name }, v, kept.flake, dailyFor(date).puzzle.seed);
  return { status: 200, body: { id: out.id, already: out.already } };
}

async function takeBack(req: ApiRequest): Promise<ApiResult> {
  if (!req.player) return fail(401, 'signed out');
  const date = dateOfPuzzleId((req.body as { puzzleId?: unknown } | undefined)?.puzzleId);
  if (!date) return fail(400, 'unknown puzzle');
  const id = await flakeIdOf(req.store, date, req.player);
  const removed = await removeFlake(req.store, date, req.player);
  if (removed && id) await forget(req.store, id, todayUTC(nowOf(req)));      // its pane, and a Sunday not yet begun, let go too
  return { status: 200, body: { removed } };
}

/** "One more": another player's flake, the least tried first. Null when none is waiting. */
async function more(req: ApiRequest): Promise<ApiResult> {
  const f = await nextFlakeFor(req.store, req.player, skipOf(req));
  const reply: MoreReply = { puzzle: f ? flakeDaily(f).puzzle : null };
  return { status: 200, body: reply };
}

async function report(req: ApiRequest): Promise<ApiResult> {
  if (!req.player) return fail(401, 'signed out');
  const id = (req.body as { id?: unknown } | undefined)?.id;
  if (!isFlakeId(id)) return fail(400, 'unknown flake');
  return { status: 200, body: { reported: await reportFlake(req.store, id, req.player) } };
}

// ── the calendar: the week behind and the week ahead ─────────────────────────

const shiftDays = (date: string, by: number): string => new Date(Date.parse(date + 'T00:00:00Z') + by * 86_400_000).toISOString().slice(0, 10);

async function calendar(req: ApiRequest): Promise<ApiResult> {
  const today = todayUTC(nowOf(req));
  const days: CalendarDay[] = [];
  for (let k = -6; k <= 7; k++) {
    const date = shiftDays(today, k);
    if (dayIndex(date) < 0) continue;                      // nothing before No. 1
    const { puzzle, key } = await dayOf(req.store, date, nowOf(req));
    const state: CalendarDay['state'] = k < 0 ? 'past' : k === 0 ? 'today' : 'soon';
    let mine: CalendarDay['mine'] = null;
    if (state !== 'soon' && req.player) {
      const r = await storedResult(req.store, date, req.player);
      if (r) mine = { solved: r.solved, snips: r.snips, par: key.par };
    }
    days.push({
      date, no: puzzle.no, weekday: puzzle.weekday, colour: puzzle.colour, sheet: puzzle.sheet,
      level: levelOfDay(puzzle.weekday), theme: puzzle.theme ?? null, state,
      opensAt: state === 'soon' ? Date.parse(date + 'T00:00:00Z') : null,
      url: state !== 'soon' && req.postUrl ? await req.postUrl(date) : null,
      mine,
    });
  }
  const reply: CalendarReply = { days, today };
  return { status: 200, body: reply };
}

// ── today's flakes, one flake, the Window ───────────────────────────────────

/** Has this player finished a day's sheet? Every flake left that day is an answer to it. */
const finished = async (req: ApiRequest, date: string) => !!req.player && !!(await storedResult(req.store, date, req.player));

async function gallery(req: ApiRequest): Promise<ApiResult> {
  const date = dateFor(req);
  const day = await dayOf(req.store, date, nowOf(req));
  const open = await finished(req, date);
  const flakes: GalleryFlake[] = [];
  for (const r of (await dayFlakes(req.store, date)).slice(0, 40)) {
    const mine = !!req.player && r.flake.maker.id === req.player.id;
    const triedByMe = !!req.player && (await req.store.hGet(`flake:${r.flake.id}:tries`, req.player.id)) !== undefined;
    flakes.push({
      id: r.flake.id, maker: r.flake.maker.name, mine, triedByMe, tried: r.tried, solved: r.solved,
      fold: r.flake.fold, sheet: r.flake.sheet, seed: r.flake.seed, lamps: r.flake.lamps, pins: r.flake.pins,
      snips: open && (mine || triedByMe) ? r.flake.flake : null,
    });
  }
  const reply: GalleryReply = { date, no: day.puzzle.no, colour: day.puzzle.colour, open, flakes };
  return { status: 200, body: reply };
}

/** One flake to play, from the gallery. A flake left today only for someone who has finished today's sheet. */
async function oneFlake(req: ApiRequest): Promise<ApiResult> {
  const id = req.params.get('id');
  if (!isFlakeId(id)) return fail(400, 'unknown flake');
  const found = await readFlake(req.store, id);
  if (!found || (found.status !== 'live' && found.status !== 'window')) return fail(410, 'flake gone');
  if (!(await finished(req, found.flake.date)) && !req.dev) return fail(403, 'cut that day first');
  const reply: MoreReply = { puzzle: flakeDaily(found.flake).puzzle };
  return { status: 200, body: reply };
}

async function windowOf(req: ApiRequest): Promise<ApiResult> {
  const today = todayUTC(nowOf(req));
  const weeks: WindowWeek[] = [];
  // newest week first, back to the week of No. 1, at most eight
  let monday = dayShift(today, -(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].indexOf(weekdayOf(today))));
  for (let w = 0; w < 8 && dayShift(monday, 6) >= EPOCH; w++, monday = dayShift(monday, -7)) {
    const days: WindowDay[] = [];
    for (let k = 0; k < 6; k++) {
      const date = dayShift(monday, k);
      if (date < EPOCH) continue;
      const pane = await paneFor(req.store, date, today);
      days.push({ date, weekday: weekdayOf(date), colour: dailyFor(date).puzzle.colour, state: date < today ? 'past' : date === today ? 'today' : 'later', art: pane.art, final: pane.final });
    }
    const sunday = dayShift(monday, 6);
    const crown = await sundayCrown(req.store, sunday, today);
    weeks.push({ from: monday < EPOCH ? EPOCH : monday, to: sunday, days, sunday: { date: sunday, colour: dailyFor(sunday).puzzle.colour, ...crown } });
  }
  const reply: WindowReply = { weeks };
  return { status: 200, body: reply };
}

// ── board, comment, subscribe ───────────────────────────────────────────────

async function boardOf(req: ApiRequest): Promise<ApiResult> {
  const date = dateFor(req);
  const now = nowOf(req);
  let you: BoardReply['you'] = null;
  if (req.player) {
    const mine = await standing(req.store, date, req.player, dayIndex(todayUTC(now)));
    if (mine.rank !== null) you = { name: req.player.name ?? 'you', rank: mine.rank };
  }
  const reply: BoardReply = { date, no: dailyFor(date).puzzle.no, rows: await board(req.store, date, 10), day: await dayStats(req.store, date), you };
  return { status: 200, body: reply };
}

/**
 * The opt-in score comment. Only ever after an explicit tap on its own button; the
 * text is built here from the stored result, never taken from the client; one a day.
 */
async function comment(req: ApiRequest): Promise<ApiResult> {
  if (!req.player) return fail(401, 'signed out');
  if (!req.actions) return fail(501, 'comments unavailable');
  const date = dateOfPuzzleId((req.body as { puzzleId?: unknown } | undefined)?.puzzleId);
  if (!date) return fail(400, 'unknown puzzle');
  const kept = await storedResult(req.store, date, req.player);
  if (!kept) return fail(409, 'not finished');
  if (!(await claimComment(req.store, date, req.player))) {
    const done: CommentReply = { posted: true, already: true };
    return { status: 200, body: done };
  }
  const now = nowOf(req);
  const { puzzle } = await dayOf(req.store, date, nowOf(req));
  const mine = await standing(req.store, date, req.player, dayIndex(todayUTC(now)));
  try {
    await req.actions.postScore({ date, no: puzzle.no, text: scoreLine(puzzle.no, kept, mine.streak), player: req.player });
  } catch (err) {
    await releaseComment(req.store, date, req.player);   // let them try again
    console.error('score comment failed', err);
    return fail(502, 'comment failed');
  }
  const reply: CommentReply = { posted: true, already: false };
  return { status: 200, body: reply };
}

/** The subscribe button: its own tap, never tied to anything else, never needed to play. */
async function subscribe(req: ApiRequest): Promise<ApiResult> {
  if (!req.player) return fail(401, 'signed out');
  if (!req.actions) return fail(501, 'subscribe unavailable');
  try { await req.actions.subscribe(); } catch (err) { console.error('subscribe failed', err); return fail(502, 'subscribe failed'); }
  await noteSubscribed(req.store, req.player);
  return { status: 200, body: { subscribed: true } };
}

export async function handleApi(req: ApiRequest): Promise<ApiResult> {
  if (req.path === '/api/today' && req.method === 'GET') return today(req);
  if (req.path === '/api/result' && req.method === 'POST') return result(req);
  if (req.path === '/api/hint' && req.method === 'POST') return hint(req);
  if (req.path === '/api/extra' && req.method === 'GET') return extra(req);
  if (req.path === '/api/calendar' && req.method === 'GET') return calendar(req);
  if (req.path === '/api/flakes' && req.method === 'GET') return gallery(req);
  if (req.path === '/api/flake' && req.method === 'GET') return oneFlake(req);
  if (req.path === '/api/window' && req.method === 'GET') return windowOf(req);
  // the guided sheet, from any post: "How to play" offers it again. Its two snips are its hints, shown to everyone.
  if (req.path === '/api/starter' && req.method === 'GET') return { status: 200, body: { puzzle: starterDaily(todayUTC(nowOf(req))).puzzle } };
  if (req.path === '/api/more' && req.method === 'GET') return more(req);
  if (req.path === '/api/traps' && req.method === 'POST') return traps(req);
  if (req.path === '/api/trap' && req.method === 'POST') return leaveTrap(req);
  if (req.path === '/api/trap/remove' && req.method === 'POST') return takeBack(req);
  if (req.path === '/api/report' && req.method === 'POST') return report(req);
  if (req.path === '/api/board' && req.method === 'GET') return boardOf(req);
  if (req.path === '/api/comment' && req.method === 'POST') return comment(req);
  if (req.path === '/api/subscribe' && req.method === 'POST') return subscribe(req);
  return fail(404, 'not found');
}
