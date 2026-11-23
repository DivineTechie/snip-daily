import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseFold, currentSheet, newGame, toRecord, trySnip } from '../shared/game.ts';
import type { Game, GameRecord } from '../shared/game.ts';
import { applySnips } from '../../../assets/materials/flake-geometry.js';
import { weekdayOf } from '../shared/days.ts';
import type { Daily, ResultReply, TodayReply } from '../shared/types.ts';
import { handleApi } from './core.ts';
import type { ApiRequest } from './core.ts';
import { memoryStore } from './store.ts';
import { QUEUE } from './queue.ts';
import { EPOCH, dailyFor, dayIndex, extraFor, extraLevel, practiceOrder } from './schedule.ts';

const iso = (index: number) => new Date(Date.parse(EPOCH + 'T00:00:00Z') + index * 86_400_000).toISOString().slice(0, 10);
const at = (date: string) => new Date(date + 'T12:00:00Z');

/** Play a daily's stored solution through the rules. */
function solve(d: Daily): Game {
  let g = newGame(d.puzzle);
  const f = chooseFold(d.puzzle, g, d.key.solution.fold);
  assert.ok(f.ok, `${d.puzzle.id}: fold refused`);
  g = f.game;
  d.key.solution.snips.forEach((s, i) => {
    const r = trySnip(d.puzzle, g, s);
    assert.ok(r.ok, `${d.puzzle.id}: snip ${i} refused (${!r.ok && r.reason})`);
    assert.equal(r.outcome, i === d.key.solution.snips.length - 1 ? 'locked' : 'cut', `${d.puzzle.id}: snip ${i}`);
    g = r.game;
  });
  return g;
}

/** A signed-out request against an empty store, unless told otherwise. */
const ask = (r: Partial<ApiRequest> & Pick<ApiRequest, 'method' | 'path'>) =>
  handleApi({ params: new URLSearchParams(), store: memoryStore(), player: null, ...r });

const post = (date: string, record: GameRecord, puzzleId = `d-${date}`, now = at(date)) =>
  ask({ method: 'POST', path: '/api/result', body: { puzzleId, record }, now });

test('the queue is whole weeks, Monday to Saturday', () => {
  assert.equal(QUEUE.length % 6, 0);
  assert.ok(QUEUE.length >= 36, `only ${QUEUE.length} dailies`);
});

test('every day for ten weeks has a puzzle whose stored solution locks at exactly par', () => {
  for (let i = 0; i < 70; i++) {
    const date = iso(i);
    const d = dailyFor(date);
    assert.equal(d.puzzle.no, i + 1);
    assert.equal(d.puzzle.date, date);
    assert.equal(d.puzzle.weekday, weekdayOf(date));
    assert.equal(d.puzzle.maker, 'house');
    assert.ok(d.key.proven, `${date}: par not proven`);
    assert.ok(d.puzzle.folds.includes(d.key.solution.fold));
    const g = solve(d);
    assert.equal(currentSheet(g).lockedAt, d.key.par, `${date}: locks at ${currentSheet(g).lockedAt}, par ${d.key.par}`);
  }
});

test('Mondays are fixed-fold with a hint; the hint opens a par solution', () => {
  for (let w = 0; w < 7; w++) {
    const d = dailyFor(iso(w * 7));
    assert.ok(d.puzzle.fixedFold, `week ${w + 1} Monday has no fixed fold`);
    assert.equal(d.puzzle.ghosts, true);
    // the hints open a par solution and stop at the snip that frees the first piece
    const h = d.puzzle.hints;
    assert.deepEqual(h, d.key.solution.snips.slice(0, h.length));
    if (w === 0) assert.equal(h.length, d.key.par);                       // No. 1 is walked through whole
    else assert.ok(h.length >= 1 && h.length < d.key.par, `week ${w + 1}: ${h.length} hints for par ${d.key.par}`);
    // nothing is hinted past the snip that frees the first piece
    const freed = applySnips(d.puzzle.fixedFold!, h).log.findIndex((l) => l.effect === 'cut');
    assert.ok(freed < 0 || freed === h.length - 1, `week ${w + 1}: hints run past the first piece`);
  }
  assert.deepEqual(dailyFor(iso(1)).puzzle.hints, []);
});

test('the week ramps: Monday is the easiest par, Saturday the hardest', () => {
  for (let w = 0; w < 7; w++) {
    const pars = [0, 1, 2, 3, 4, 5].map((dow) => dailyFor(iso(w * 7 + dow)).key.par);
    assert.equal(Math.min(...pars), pars[0], `week ${w + 1}: ${pars}`);
    assert.equal(Math.max(...pars), pars[5], `week ${w + 1}: ${pars}`);
  }
});

test('ghosts are off on Friday and Saturday only (festive sheets, built gentler, keep them)', () => {
  for (let i = 0; i < 42; i++) {
    const d = dailyFor(iso(i));
    if (d.puzzle.theme === 'christmas' || d.puzzle.motifSheet) { assert.equal(d.puzzle.ghosts, true); continue; }
    assert.equal(d.puzzle.ghosts, !['fri', 'sat'].includes(d.puzzle.weekday), `${iso(i)} ${d.puzzle.weekday}`);
  }
});

test('GET /api/today gives the puzzle and nothing of the answer', async () => {
  const out = await ask({ method: 'GET', path: '/api/today', now: at(iso(3)) });
  assert.equal(out.status, 200);
  const body = out.body as TodayReply;
  assert.deepEqual(Object.keys(body), ['puzzle', 'day', 'me', 'todayUrl']);
  assert.equal(body.todayUrl, null);
  assert.equal(body.me, null);
  assert.deepEqual(body.day, { played: 0, solved: 0, atPar: 0 });
  assert.equal(body.puzzle.date, iso(3));
  const text = JSON.stringify(body);
  for (const word of ['par"', 'parS', 'solution', 'key', 'role']) assert.ok(!text.includes(`"${word}`), `today's reply mentions ${word}`);
  // choose-a-fold days never hint at a snip
  assert.deepEqual(body.puzzle.hints, []);
});

test('?date= is honoured only by the local harness', async () => {
  const params = new URLSearchParams({ date: iso(20) });
  const real = await ask({ method: 'GET', path: '/api/today', params, now: at(iso(3)) });
  assert.equal((real.body as TodayReply).puzzle.date, iso(3));
  const dev = await ask({ method: 'GET', path: '/api/today', params, now: at(iso(3)), dev: true });
  assert.equal((dev.body as TodayReply).puzzle.date, iso(20));
});

test('POST /api/result replays the record and answers with the score it found', async () => {
  const date = iso(0);
  const d = dailyFor(date);
  // sheet 1: one wasted snip, then the solution; one flourish snip after the lock
  let g = newGame(d.puzzle);
  for (const s of [['g5_5', 'g6_4'], ...d.key.solution.snips, ['g3_3', 'g4_3']] as [string, string][]) {
    const r = trySnip(d.puzzle, g, s);
    assert.ok(r.ok);
    g = r.game;
  }
  const out = await post(date, toRecord(g));
  assert.equal(out.status, 200);
  const body = out.body as ResultReply;
  assert.deepEqual(
    [body.solved, body.snips, body.sheet, body.flourish, body.fold, body.sheetsUsed, body.par, body.parProven],
    [true, 3, 0, 1, 'eighth', 1, 2, true],
  );
  assert.equal(body.flake.length, 4);
  assert.deepEqual(body.parSolution, d.key.solution);
});

test('a record cannot claim a score: only its snips are read', async () => {
  const date = iso(0);
  const d = dailyFor(date);
  const record = { ...toRecord(solve(d)), snips: 1, score: 1, sheets: toRecord(solve(d)).sheets.map((s) => ({ ...s, lockedAt: 1 })) };
  const out = await post(date, record as unknown as GameRecord);
  assert.equal((out.body as ResultReply).snips, d.key.par);
});

test('the answer is not given for an unfinished day, a tampered record or a day yet to come', async () => {
  const date = iso(0);
  const d = dailyFor(date);
  // unfinished: one snip, sheets left
  let g = newGame(d.puzzle);
  const r = trySnip(d.puzzle, g, d.key.solution.snips[0]!);
  assert.ok(r.ok);
  g = r.game;
  let out = await post(date, toRecord(g));
  assert.equal(out.status, 409);
  assert.ok(!JSON.stringify(out.body).includes('parSolution'));
  // tampered: a snip that cuts nothing
  out = await post(date, { sheets: [{ fold: 'eighth', snips: [['g1_0', 'g3_0'], ...d.key.solution.snips] }] });
  assert.equal(out.status, 422);
  // junk
  out = await post(date, { sheets: [] });
  assert.equal(out.status, 422);
  out = await post(date, undefined as unknown as GameRecord);
  assert.equal(out.status, 422);
  // tomorrow's puzzle, asked for today
  const tomorrow = dailyFor(iso(1));
  out = await post(iso(1), toRecord(solve(tomorrow)), tomorrow.puzzle.id, at(iso(0)));
  assert.equal(out.status, 400);
  // yesterday's is fine
  out = await post(iso(0), toRecord(solve(d)), d.puzzle.id, at(iso(1)));
  assert.equal(out.status, 200);
  // not a puzzle id
  out = await post(date, toRecord(solve(d)), 'house-mon-01');
  assert.equal(out.status, 400);
});

test('out of sheets without solving still gets the answer, marked unsolved', async () => {
  const date = iso(0);
  const one = { fold: 'eighth' as const, snips: [['g5_5', 'g6_4']] as [string, string][] };
  const out = await post(date, { sheets: [one, one, one] });
  assert.equal(out.status, 200);
  const body = out.body as ResultReply;
  assert.deepEqual([body.solved, body.snips, body.sheetsUsed, body.par], [false, null, 3, 2]);
});

test('dates before the run get No. 1', () => {
  assert.equal(dayIndex('2026-11-14'), -2);
  assert.equal(dailyFor('2026-11-14').puzzle.no, 1);
  assert.equal(dailyFor('2026-11-14').puzzle.date, EPOCH);
});

test('a practice post serves its own extra sheet, without the answer, and checks it by replay', async () => {
  const store = memoryStore();
  const player = { id: 't2_pat', name: 'pat' };
  const now = at(iso(3));
  const got = await handleApi({ method: 'GET', path: '/api/today', params: new URLSearchParams(), store, player, practice: 5, todayUrl: 'https://example.test/today', now });
  const reply = got.body as TodayReply;
  assert.deepEqual([reply.puzzle.id, reply.puzzle.kind, reply.puzzle.level, reply.todayUrl], ['x-5', 'extra', extraLevel(5), 'https://example.test/today']);
  assert.equal(JSON.stringify(reply).includes('solution'), false);
  assert.equal(reply.me?.result, null);

  // solving it counts for the player's own tally of extras and nothing else
  const daily = extraFor(5, iso(3))!;
  const handed = await handleApi({ method: 'POST', path: '/api/result', params: new URLSearchParams(), store, player, now, body: { puzzleId: 'x-5', record: toRecord(solve(daily)) } });
  const result = handed.body as ResultReply;
  assert.equal(result.solved, true);
  assert.equal(result.extras[extraLevel(5)], result.extrasTotal[extraLevel(5)] - 1);
  assert.deepEqual(result.day, { played: 0, solved: 0, atPar: 0 });

  // a number that is no extra falls back to the day's own sheet; ?practice= is for the harness only
  const none = await handleApi({ method: 'GET', path: '/api/today', params: new URLSearchParams(), store, player, practice: 99, now });
  assert.equal((none.body as TodayReply).puzzle.kind, 'daily');
  const sneaky = await handleApi({ method: 'GET', path: '/api/today', params: new URLSearchParams('practice=5'), store, player, now });
  assert.equal((sneaky.body as TodayReply).puzzle.kind, 'daily');
});

test('practice posts go up one of each level at a time', () => {
  const order = practiceOrder();
  assert.equal(new Set(order).size, order.length);
  assert.deepEqual(order.slice(0, 3).map(extraLevel), ['easy', 'medium', 'hard']);
  assert.deepEqual(order.slice(3, 6).map(extraLevel), ['easy', 'medium', 'hard']);
});

test('only folds with a proven solution are offered; one left means the sheet starts on it', () => {
  for (let i = 0; i < 49; i++) {
    const d = dailyFor(iso(i));
    for (const f of d.puzzle.folds) assert.ok(f === d.key.solution.fold || (d.key.parByFold[f] ?? null) !== null, `${iso(i)}: ${f} offered without a solution`);
    assert.ok(d.puzzle.folds.includes(d.key.solution.fold), `${iso(i)}: the par fold is offered`);
    if (d.puzzle.folds.length === 1) assert.equal(d.puzzle.fixedFold, d.puzzle.folds[0]);
    // walked-through first cuts stay a Monday thing
    if (d.puzzle.hints.length) assert.equal(weekdayOf(iso(i)), 'mon', `${iso(i)}: hints only on Mondays`);
  }
  for (let n = 1; n <= 12; n++) {
    const d = extraFor(n, iso(3))!;
    for (const f of d.puzzle.folds) assert.ok((d.key.parByFold[f] ?? null) !== null || f === d.key.solution.fold, `extra ${n}: ${f}`);
  }
});

test('the calendar shows the week ahead without a lamp or a pin in it', async () => {
  const store = memoryStore();
  const player = { id: 't2_cal', name: 'cal' };
  const now = at(iso(10));
  const r = await handleApi({ method: 'GET', path: '/api/calendar', params: new URLSearchParams(), store, player, now });
  const reply = r.body as { days: { state: string; date: string }[]; today: string };
  assert.equal(reply.today, iso(10));
  assert.deepEqual(reply.days.map((d) => d.state), [...Array(6).fill('past'), 'today', ...Array(7).fill('soon')]);
  const text = JSON.stringify(reply.days.filter((d) => d.state === 'soon'));
  for (const word of ['lamps', 'pins', 'solution', 'snips":[', 'folds', 'hints']) assert.equal(text.includes(word), false, `a day to come gives away ${word}`);
  // the first days: nothing before No. 1
  const early = (await handleApi({ method: 'GET', path: '/api/calendar', params: new URLSearchParams(), store, player, now: at(iso(1)) })).body as { days: { date: string }[] };
  assert.equal(early.days[0]!.date, iso(0));
});

test('three new practice sheets a day; none before its day; Christmas is a snowflake', async () => {
  const { practiceOn, extrasOpenAt, PRACTICE_START, CHRISTMAS_POOL_INDEX } = await import('./schedule.ts');
  const { DAILY_EXTRAS } = await import('./extras-daily.ts');
  if (!DAILY_EXTRAS.length) return;                        // the pool not imported yet: nothing to deal
  const day0 = practiceOn(PRACTICE_START), day1 = practiceOn('2026-11-24');
  for (const level of ['easy', 'medium', 'hard'] as const) {
    assert.ok(day0[level] !== null && day1[level] !== null, `${level}: a sheet each day`);
    assert.notEqual(day0[level], day1[level]);
    assert.equal(extraLevel(day0[level]!), level);
    // tomorrow's is not open today, and the open list leads with today's
    assert.equal(extraFor(day1[level]!, PRACTICE_START), null);
    assert.ok(extraFor(day1[level]!, '2026-11-24'));
    assert.equal(extrasOpenAt(level, '2026-11-24')[0], day1[level]);
  }
  // the day's sheet a player hands in before it opens is refused
  const early = await handleApi({ method: 'POST', path: '/api/result', params: new URLSearchParams(), store: memoryStore(), player: null, now: at(PRACTICE_START), body: { puzzleId: `x-${day1.easy}`, record: { sheets: [] } } });
  assert.equal(early.status, 404);
  // Christmas Day: folded in twelfths, and that sheet is never handed out as practice
  assert.ok(CHRISTMAS_POOL_INDEX >= 0);
  const xmas = dailyFor('2026-12-25');
  assert.equal(xmas.key.solution.fold, 'twelfth');
  assert.equal(xmas.puzzle.theme, 'christmas');
  const kept = 100 + CHRISTMAS_POOL_INDEX + 1;
  assert.equal(extraFor(kept, '2027-06-01'), null);
});
