import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseFold, currentSheet, newGame, replay, toRecord, trySnip } from '../shared/game.ts';
import type { GameRecord } from '../shared/game.ts';
import type { BoardReply, Daily, ResultReply, Snip, TodayReply } from '../shared/types.ts';
import { handleApi } from './core.ts';
import { boardScore, liveStreak, nextStreak } from './records.ts';
import type { Player, Streak } from './records.ts';
import { EPOCH, dailyFor } from './schedule.ts';
import { memoryStore } from './store.ts';
import type { Store } from './store.ts';

const iso = (index: number) => new Date(Date.parse(EPOCH + 'T00:00:00Z') + index * 86_400_000).toISOString().slice(0, 10);
const at = (date: string, hour = 12) => new Date(`${date}T${String(hour).padStart(2, '0')}:00:00Z`);
const who = (name: string): Player => ({ id: `t2_${name}`, name });

/** A record that solves the day: `waste` extra snips first (so the score is par + waste). */
function solving(d: Daily, waste = 0): GameRecord {
  let g = newGame(d.puzzle);
  const f = chooseFold(d.puzzle, g, d.key.solution.fold);
  assert.ok(f.ok);
  g = f.game;
  const fold = d.key.solution.fold;
  // harmless rim nicks that never complete a goal on their own
  const spare: Record<string, Snip[]> = { eighth: [['g5_5', 'g6_4'], ['g6_2', 'g6_3']] };
  for (const s of (spare[fold] ?? []).slice(0, waste)) { const r = trySnip(d.puzzle, g, s); assert.ok(r.ok); g = r.game; }
  for (const s of d.key.solution.snips) { const r = trySnip(d.puzzle, g, s); assert.ok(r.ok, `refused ${s}`); g = r.game; }
  return toRecord(g);
}

const open = (store: Store, date: string, player: Player | null, now = at(date), postDate?: string) =>
  handleApi({ method: 'GET', path: '/api/today', params: new URLSearchParams(), store, player, now, postDate }).then((r) => r.body as TodayReply);
const handIn = (store: Store, date: string, player: Player | null, record: GameRecord, now = at(date, 13)) =>
  handleApi({ method: 'POST', path: '/api/result', params: new URLSearchParams(), store, player, now, body: { puzzleId: `d-${date}`, record } })
    .then((r) => { assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body as ResultReply; });

test('the day counts every finished player once, and who reached par', async () => {
  const store = memoryStore();
  const date = iso(0), d = dailyFor(date);
  await open(store, date, who('ada'));
  const a = await handIn(store, date, who('ada'), solving(d));
  assert.deepEqual(a.day, { played: 1, solved: 1, atPar: 1 });
  assert.deepEqual([a.me?.rank, a.me?.of, a.me?.streak, a.again], [1, 1, 1, false]);

  const b = await handIn(store, date, who('ben'), solving(d, 1));
  assert.deepEqual(b.day, { played: 2, solved: 1 + 1, atPar: 1 });
  assert.equal(b.snips, d.key.par + 1);
  assert.deepEqual([b.me?.rank, b.me?.of], [2, 2]);

  const one = { fold: 'eighth' as const, snips: [['g5_5', 'g6_4']] as Snip[] };
  const c = await handIn(store, date, who('cyd'), { sheets: [one, one, one] });
  assert.deepEqual(c.day, { played: 3, solved: 2, atPar: 1 });
  assert.deepEqual([c.solved, c.me?.rank, c.me?.streak], [false, null, 0]);
});

test('the first hand-in stands: a second try changes nothing', async () => {
  const store = memoryStore();
  const date = iso(0), d = dailyFor(date);
  const first = await handIn(store, date, who('ada'), solving(d, 1));
  assert.equal(first.snips, d.key.par + 1);
  // now knowing par, they send a perfect game
  const second = await handIn(store, date, who('ada'), solving(d));
  assert.equal(second.snips, d.key.par + 1);
  assert.equal(second.again, true);
  assert.deepEqual(second.day, { played: 1, solved: 1, atPar: 0 });
  // and the post shows the result that stands
  const again = await open(store, date, who('ada'));
  assert.equal(again.me?.result?.snips, d.key.par + 1);
});

test('signed-out players are checked the same way and nothing is kept', async () => {
  const store = memoryStore();
  const date = iso(0), d = dailyFor(date);
  const r = await handIn(store, date, null, solving(d));
  assert.deepEqual([r.solved, r.snips, r.me], [true, d.key.par, null]);
  assert.deepEqual(r.day, { played: 0, solved: 0, atPar: 0 });
  assert.deepEqual(store.dump(), { hashes: {}, zsets: {} });
});

test('the board orders by snips, then sheet, then the server-timed finish', async () => {
  assert.ok(boardScore(2, 2, 9000) < boardScore(3, 0, 1));
  assert.ok(boardScore(2, 0, 9000) < boardScore(2, 1, 1));
  assert.ok(boardScore(2, 0, 30) < boardScore(2, 0, 31));

  const store = memoryStore();
  const date = iso(0), d = dailyFor(date);
  // both on par; fay opens and finishes within a minute, gus takes an hour
  await open(store, date, who('gus'), at(date, 10));
  await open(store, date, who('fay'), new Date(`${date}T10:30:00Z`));
  await handIn(store, date, who('fay'), solving(d), new Date(`${date}T10:31:00Z`));
  await handIn(store, date, who('gus'), solving(d), at(date, 11));
  await handIn(store, date, who('hal'), solving(d, 1), at(date, 11));
  const out = await handleApi({ method: 'GET', path: '/api/board', params: new URLSearchParams(), store, player: null, now: at(date, 12) });
  const body = out.body as BoardReply;
  assert.deepEqual(body.rows.map((r) => [r.name, r.snips]), [['fay', 2], ['gus', 2], ['hal', 3]]);
  assert.deepEqual([body.rows[0]!.seconds, body.rows[1]!.seconds], [60, 3600]);
});

test('streak: consecutive days add, one missed day a week is forgiven, two break it', () => {
  let s: Streak | null = null;
  s = nextStreak(s, 0); assert.equal(s.streak, 1);
  s = nextStreak(s, 1); assert.equal(s.streak, 2);
  s = nextStreak(s, 1); assert.equal(s.streak, 2);            // same day twice
  s = nextStreak(s, 3); assert.equal(s.streak, 3);            // missed day 2: forgiven
  assert.equal(s.forgivenWeek, 0);
  s = nextStreak(s, 5); assert.equal(s.streak, 1);            // missed day 4, same week: broken
  assert.equal(s.best, 3);
  s = nextStreak(s, 6); s = nextStreak(s, 7); assert.equal(s.streak, 3);
  s = nextStreak(s, 9); assert.equal(s.streak, 4);            // missed day 8, a new week: forgiven again
  s = nextStreak(s, 12); assert.equal(s.streak, 1);           // two missed days: broken
});

test('a streak shows as alive only while it still can be continued', () => {
  const s: Streak = { streak: 5, best: 5, lastDay: 10, forgivenWeek: -1 };
  assert.equal(liveStreak(s, 10), 5);   // played today
  assert.equal(liveStreak(s, 11), 5);   // yesterday
  assert.equal(liveStreak(s, 12), 5);   // one miss, forgiveness unused
  assert.equal(liveStreak(s, 13), 0);   // two misses
  assert.equal(liveStreak({ ...s, forgivenWeek: 1 }, 12), 0);   // the week's forgiveness is spent
  assert.equal(liveStreak(null, 3), 0);
});

test('streaks move through the API, and only for a day solved on the day', async () => {
  const ada = who('ada'), ben = who('ben');
  // three days running, each day's own puzzle
  const store = memoryStore();
  let last: ResultReply | null = null;
  for (const i of [0, 1, 2]) last = await handIn(store, iso(i), ada, solving(dailyFor(iso(i))), at(iso(i)));
  assert.deepEqual([last?.me?.streak, last?.me?.best], [3, 3]);
  // the post shows it the next morning, before playing; two days later it has lapsed
  assert.equal((await open(store, iso(3), ada)).me?.streak, 3);
  assert.equal((await open(store, iso(5), ada)).me?.streak, 0);

  // a week apart each time: never more than one
  const sparse = memoryStore();
  for (const i of [0, 7, 14]) last = await handIn(sparse, iso(i), ada, solving(dailyFor(iso(i))), at(iso(i)));
  assert.equal(last?.me?.streak, 1);

  // No. 1 played a week late from its old post: checked and counted for that day, no streak for it
  const late = await handIn(store, iso(0), ben, solving(dailyFor(iso(0))), at(iso(7)));
  assert.deepEqual([late.solved, late.me?.streak, late.day.played], [true, 0, 2]);
});

test('an old post keeps its own puzzle; a post cannot show a day yet to come', async () => {
  const store = memoryStore();
  const old = await open(store, iso(5), null, at(iso(5)), iso(0));
  assert.equal(old.puzzle.date, iso(0));
  const early = await open(store, iso(0), null, at(iso(0)), iso(3));
  assert.equal(early.puzzle.date, iso(0));
});

// ── the score comment, the share line, the board's "you" ───────────────────

import { scoreLine } from '../shared/score-line.ts';
import type { Actions } from './core.ts';
import type { CommentReply } from '../shared/types.ts';

const SNIP = '✂︎';

function recorder(failTimes = 0) {
  const posted: { date: string; no: number; text: string; name: string | null }[] = [];
  let failures = failTimes;
  const actions: Actions = {
    async postScore(a) {
      if (failures-- > 0) throw new Error('reddit said no');
      posted.push({ date: a.date, no: a.no, text: a.text, name: a.player.name });
    },
    async subscribe() { /* not under test here */ },
    async setFlair() { /* not under test here */ },
  };
  return { posted, actions };
}

const comment = (store: Store, date: string, player: Player | null, actions: Actions | undefined, body: unknown = { puzzleId: `d-${date}` }) =>
  handleApi({ method: 'POST', path: '/api/comment', params: new URLSearchParams(), store, player, actions, now: at(date, 14), body });

test('the score line is plain text built from the result', () => {
  const base = { solved: true, snips: 3, par: 2, parProven: true, fold: 'eighth' as const, sheet: 0 };
  assert.equal(scoreLine(41, base), `Snip No. 41 · ${SNIP.repeat(3)} · par ${SNIP.repeat(2)} · eighth fold`);
  assert.equal(scoreLine(41, { ...base, sheet: 1 }, 12), `Snip No. 41 · ${SNIP.repeat(3)} · par ${SNIP.repeat(2)} · eighth fold · sheet 2 · streak 12`);
  assert.equal(scoreLine(7, { ...base, solved: false, snips: null, fold: null }), `Snip No. 7 · no flake today · par ${SNIP.repeat(2)}`);
  assert.equal(scoreLine(7, { ...base, parProven: false }), `Snip No. 7 · ${SNIP.repeat(3)} · par ${SNIP.repeat(2)} or fewer · eighth fold`);
  // a streak of one is not worth saying
  assert.ok(!scoreLine(7, base, 1).includes('streak'));
});

test('a score comment needs a finished day, is written by the server, and is posted once', async () => {
  const store = memoryStore();
  const date = iso(0), d = dailyFor(date), ada = who('ada');
  const { posted, actions } = recorder();

  // nothing handed in yet
  assert.equal((await comment(store, date, ada, actions)).status, 409);
  // signed out
  assert.equal((await comment(store, date, null, actions)).status, 401);
  assert.equal(posted.length, 0);

  await handIn(store, date, ada, solving(d, 1));
  // whatever text a client sends is ignored: only the puzzle id is read
  const out = await comment(store, date, ada, actions, { puzzleId: `d-${date}`, text: 'I got it in one', snips: 1 });
  assert.equal(out.status, 200);
  assert.deepEqual(out.body as CommentReply, { posted: true, already: false });
  assert.deepEqual(posted, [{ date, no: 1, text: `Snip No. 1 · ${SNIP.repeat(3)} · par ${SNIP.repeat(2)} · eighth fold`, name: 'ada' }]);

  // a second tap posts nothing
  const again = await comment(store, date, ada, actions);
  assert.deepEqual(again.body as CommentReply, { posted: true, already: true });
  assert.equal(posted.length, 1);
  // and the post knows, so the button shows "Score posted" next time
  assert.equal((await open(store, date, ada)).me?.commented, true);
  assert.equal((await open(store, date, who('ben'))).me?.commented, false);
});

test('a comment that fails to post can be tried again', async () => {
  const store = memoryStore();
  const date = iso(0), ada = who('ada');
  const { posted, actions } = recorder(1);
  await handIn(store, date, ada, solving(dailyFor(date)));
  assert.equal((await comment(store, date, ada, actions)).status, 502);
  assert.equal((await open(store, date, ada)).me?.commented, false);
  assert.equal((await comment(store, date, ada, actions)).status, 200);
  assert.equal(posted.length, 1);
});

test('the board marks the asking player and says where they are', async () => {
  const store = memoryStore();
  const date = iso(0), d = dailyFor(date);
  await handIn(store, date, who('fay'), solving(d));
  await handIn(store, date, who('gus'), solving(d, 1));
  const ask = (player: Player | null) =>
    handleApi({ method: 'GET', path: '/api/board', params: new URLSearchParams(), store, player, now: at(date, 15) }).then((r) => r.body as BoardReply);
  assert.deepEqual((await ask(who('gus'))).you, { name: 'gus', rank: 2 });
  assert.equal((await ask(who('zed'))).you, null);
  assert.equal((await ask(null)).you, null);
  const b = await ask(who('fay'));
  assert.deepEqual([b.no, b.rows.length, b.day.played, b.day.solved], [1, 2, 2, 2]);
});

// ── subscribe and solver flair ──────────────────────────────────────────────

import { solverFlair } from './core.ts';

function reddit() {
  const calls: string[] = [];
  const actions: Actions = {
    async postScore() { calls.push('comment'); },
    async subscribe() { calls.push('subscribe'); },
    async setFlair(a) { calls.push(`flair ${a.player.name}: ${a.text}`); },
  };
  return { calls, actions };
}

test('subscribe is its own request, needs an account, and is remembered', async () => {
  const store = memoryStore();
  const date = iso(0), ada = who('ada');
  const { calls, actions } = reddit();
  const ask = (player: Player | null) =>
    handleApi({ method: 'POST', path: '/api/subscribe', params: new URLSearchParams(), store, player, actions, now: at(date), body: {} });
  assert.equal((await ask(null)).status, 401);
  assert.equal((await open(store, date, ada)).me?.subscribed, false);
  assert.equal((await ask(ada)).status, 200);
  assert.deepEqual(calls, ['subscribe']);
  assert.equal((await open(store, date, ada)).me?.subscribed, true);
  // handing in a result never subscribes anyone
  await handleApi({ method: 'POST', path: '/api/result', params: new URLSearchParams(), store, player: who('ben'), actions, now: at(date, 13), body: { puzzleId: `d-${date}`, record: solving(dailyFor(date)) } });
  assert.equal(calls.filter((c) => c === 'subscribe').length, 1);
});

test('reaching par sets solver flair with the running count; missing par does not', async () => {
  const store = memoryStore();
  const ada = who('ada'), ben = who('ben');
  const { calls, actions } = reddit();
  const send = (i: number, player: Player, waste = 0) =>
    handleApi({ method: 'POST', path: '/api/result', params: new URLSearchParams(), store, player, actions, now: at(iso(i), 13), body: { puzzleId: `d-${iso(i)}`, record: solving(dailyFor(iso(i)), waste) } });
  await send(0, ada);
  await send(1, ada);
  await send(0, ben, 1);          // one over par
  await send(0, ada);             // a second hand-in changes nothing
  assert.deepEqual(calls, [`flair ada: ${solverFlair(1)}`, `flair ada: ${solverFlair(2)}`]);
  assert.equal(solverFlair(17), '✂︎ par ×17');
});

// ── "One more": extra house sheets ──────────────────────────────────────────

import { EXTRA_COUNT, extraFor, extrasAt, starterDaily } from './schedule.ts';
import type { ExtraReply } from '../shared/types.ts';

const nextExtra = (store: Store, player: Player | null, level = 'easy', seen: number[] = [], now = at(iso(0), 16)) =>
  handleApi({ method: 'GET', path: '/api/extra', params: new URLSearchParams({ level, seen: seen.join(',') }), store, player, now }).then((r) => r.body as ExtraReply);
const handInExtra = (store: Store, player: Player | null, n: number, record: GameRecord, now = at(iso(0), 17)) =>
  handleApi({ method: 'POST', path: '/api/result', params: new URLSearchParams(), store, player, now, body: { puzzleId: `x-${n}`, record } });

test('there are extra sheets, each with a stored solution that locks at exactly par, easiest first', () => {
  assert.ok(EXTRA_COUNT >= 6, `only ${EXTRA_COUNT} extras`);
  let lastPar = 0;
  const pars: number[] = [];
  for (let n = 1; n <= EXTRA_COUNT; n++) {
    const d = extraFor(n, iso(0))!;
    assert.deepEqual([d.puzzle.id, d.puzzle.kind, d.puzzle.no, d.puzzle.maker, d.puzzle.guided], [`x-${n}`, 'extra', n, 'house', false]);
    assert.deepEqual(d.puzzle.hints, []);
    assert.ok(d.key.proven);
    const r = replay(d.puzzle, { sheets: [{ fold: d.key.solution.fold, snips: d.key.solution.snips }] });
    assert.ok(r.ok, `extra ${n}: solution refused`);
    assert.equal(currentSheet(r.game).lockedAt, d.key.par, `extra ${n}`);
    pars.push(d.key.par);
    lastPar = d.key.par;
  }
  assert.ok(pars[0]! <= lastPar, `extras do not start easy: ${pars}`);
  assert.equal(extraFor(EXTRA_COUNT + 1, iso(0)), null);
});

test('One more serves the next extra at the asked level, never the answer, and counts down', async () => {
  const store = memoryStore();
  const ada = who('ada');
  const easy = extrasAt('easy'), medium = extrasAt('medium'), hard = extrasAt('hard');
  assert.ok(easy.length >= 2 && medium.length >= 2 && hard.length >= 2, `levels: ${easy.length}/${medium.length}/${hard.length}`);
  assert.equal(easy.length + medium.length + hard.length, EXTRA_COUNT);
  // harder levels really are harder on average
  const meanPar = (ns: number[]) => ns.reduce((sum, n) => sum + extraFor(n, iso(0))!.key.par, 0) / ns.length;
  assert.ok(meanPar(easy) < meanPar(hard), `easy ${meanPar(easy)} vs hard ${meanPar(hard)}`);

  const first = await nextExtra(store, ada, 'easy');
  assert.deepEqual([first.puzzle?.id, first.level, first.left], [`x-${easy[0]}`, 'easy', easy.length]);
  assert.ok(!JSON.stringify(first).includes('solution'));
  assert.equal((await nextExtra(store, ada, 'hard')).puzzle?.id, `x-${hard[0]}`);

  const d = extraFor(easy[0]!, iso(0))!;
  const out = await handInExtra(store, ada, easy[0]!, { sheets: [{ fold: d.key.solution.fold, snips: d.key.solution.snips }] });
  assert.equal(out.status, 200);
  const body = out.body as ResultReply;
  assert.deepEqual([body.solved, body.snips, body.par], [true, d.key.par, d.key.par]);
  assert.deepEqual(body.extras, { easy: easy.length - 1, medium: medium.length, hard: hard.length });
  // an extra never touches the day: no totals, no board place, no streak
  assert.deepEqual(body.day, { played: 0, solved: 0, atPar: 0 });
  assert.deepEqual([body.me?.rank, body.me?.streak], [null, 0]);
  assert.deepEqual((await open(store, iso(0), who('ben'))).day, { played: 0, solved: 0, atPar: 0 });

  assert.deepEqual(body.extrasTotal, { easy: easy.length, medium: medium.length, hard: hard.length });
  assert.equal((await nextExtra(store, ada, 'easy')).puzzle?.id, `x-${easy[1]}`);
  // an extra that was not solved stays open: out of sheets on it, and it is served again
  const one = (n: number) => { const x = extraFor(n, iso(0))!; const any = x.key.solution.snips[0]!; return { sheets: [1, 2, 3].map(() => ({ fold: x.key.solution.fold, snips: [any] })) }; };
  const failed = (await handInExtra(store, ada, easy[1]!, one(easy[1]!))).body as ResultReply;
  assert.deepEqual([failed.solved, failed.extras.easy], [false, easy.length - 1]);
  assert.equal((await nextExtra(store, ada, 'easy')).puzzle?.id, `x-${easy[1]}`);
  // and it is each player's own count
  assert.equal((await nextExtra(store, who('ben'), 'easy')).left, easy.length);
  // signed out: the client says which ones it has played
  assert.equal((await nextExtra(store, null, 'medium', [medium[0]!])).puzzle?.id, `x-${medium[1]}`);
  const none = await nextExtra(store, null, 'hard', hard);
  assert.deepEqual([none.puzzle, none.left], [null, 0]);
});

test('an extra is checked like any other sheet', async () => {
  const store = memoryStore();
  const d1 = extraFor(1, iso(0))!;
  // unfinished
  assert.equal((await handInExtra(store, null, 1, { sheets: [{ fold: d1.key.solution.fold, snips: d1.key.solution.snips.slice(0, 1) }] })).status, 409);
  // not an extra
  assert.equal((await handInExtra(store, null, EXTRA_COUNT + 5, { sheets: [] })).status, 400);
});

// ── the starter: a demo, kept and counted nowhere ───────────────────────────

test('the starter post serves the guided sheet and nothing about it is kept', async () => {
  const store = memoryStore();
  const ada = who('ada');
  const now = at(iso(3));
  const t = await handleApi({ method: 'GET', path: '/api/today', params: new URLSearchParams(), store, player: ada, now, starter: true, postDate: iso(0), todayUrl: 'https://example.test/today' })
    .then((r) => r.body as TodayReply);
  assert.deepEqual([t.puzzle.id, t.puzzle.kind, t.puzzle.guided, t.puzzle.hints.length, t.todayUrl], ['s-1', 'starter', true, 2, 'https://example.test/today']);
  assert.equal(t.me?.result, null);

  const d = starterDaily(iso(3));
  const send = () => handleApi({ method: 'POST', path: '/api/result', params: new URLSearchParams(), store, player: ada, now, body: { puzzleId: 's-1', record: { sheets: [{ fold: d.key.solution.fold, snips: d.key.solution.snips }] } } });
  const first = (await send()).body as ResultReply;
  assert.deepEqual([first.solved, first.snips, first.par, first.again], [true, 2, 2, false]);
  assert.deepEqual(first.day, { played: 0, solved: 0, atPar: 0 });
  assert.deepEqual([first.me?.rank, first.me?.streak], [null, 0]);
  // it can be played again, and No. 1's own day is untouched by it
  assert.equal(((await send()).body as ResultReply).again, false);
  assert.deepEqual((await open(store, iso(0), who('ben'), at(iso(0)))).day, { played: 0, solved: 0, atPar: 0 });
  // a day's own post is never the starter
  assert.equal((await open(store, iso(3), ada, now)).puzzle.kind, 'daily');
});

// ── hint, then one revealed cut ─────────────────────────────────────────────

import type { HintReply } from '../shared/types.ts';

const askHint = (store: Store, date: string, player: Player | null, want: 1 | 2, extra: object = {}, puzzleId = `d-${date}`) =>
  handleApi({ method: 'POST', path: '/api/hint', params: new URLSearchParams(), store, player, now: at(date, 12), body: { puzzleId, want, ...extra } });

test('the hint names par and a fold that cannot reach it, and never a cut', async () => {
  const store = memoryStore();
  const date = iso(1), d = dailyFor(date), ada = who('ada');       // Tuesday: choose a fold
  const out = await askHint(store, date, ada, 1);
  assert.equal(out.status, 200);
  const h = out.body as HintReply;
  assert.deepEqual([h.level, h.par, h.reveal], [1, d.key.par, null]);
  assert.ok(h.badFold && d.puzzle.folds.includes(h.badFold) && h.badFold !== d.key.solution.fold, `bad fold ${h.badFold}`);
  assert.ok((d.key.parByFold[h.badFold] ?? null) === null || d.key.parByFold[h.badFold]! > d.key.par);
  assert.ok(!JSON.stringify(h).includes('g') || h.reveal === null);
  // a fixed-fold day has no fold to rule out
  assert.equal(((await askHint(store, iso(7), ada, 1)).body as HintReply).badFold, null);
  // the post remembers the hint was taken
  assert.equal((await open(store, date, ada)).me?.help, 1);
});

test('the reveal needs the hint first, shows one snip of a par solution, and stays the same snip', async () => {
  const store = memoryStore();
  const date = iso(1), d = dailyFor(date), ada = who('ada');
  assert.equal((await askHint(store, date, ada, 2)).status, 409);
  await askHint(store, date, ada, 1);
  const first = (await askHint(store, date, ada, 2)).body as HintReply;
  assert.equal(first.level, 2);
  assert.equal(first.reveal?.fold, d.key.solution.fold);
  assert.deepEqual(first.reveal?.snip, d.key.solution.snips[0]);
  // asking again, even claiming other cuts are made, never gives a second snip
  const again = (await askHint(store, date, ada, 2, { fold: d.key.solution.fold, have: [d.key.solution.snips[0]] })).body as HintReply;
  assert.deepEqual(again.reveal, first.reveal);
  assert.equal((await open(store, date, ada)).me?.help, 2);
});

test('the reveal skips a par snip the player has already made', async () => {
  const store = memoryStore();
  const date = iso(1), d = dailyFor(date), ada = who('ada');
  await askHint(store, date, ada, 1);
  const out = (await askHint(store, date, ada, 2, { fold: d.key.solution.fold, have: [[d.key.solution.snips[0]![1], d.key.solution.snips[0]![0]]] })).body as HintReply;
  assert.deepEqual(out.reveal?.snip, d.key.solution.snips[1]);
});

test('a hint shows on the result and ranks below an unhinted score; a revealed cut keeps the result off the board', async () => {
  const store = memoryStore();
  const date = iso(0), d = dailyFor(date);
  const { calls, actions } = reddit();
  const send = (player: Player, hour: number) =>
    handleApi({ method: 'POST', path: '/api/result', params: new URLSearchParams(), store, player, actions, now: at(date, hour), body: { puzzleId: `d-${date}`, record: solving(d) } })
      .then((r) => r.body as ResultReply);

  await askHint(store, date, who('hinted'), 1);
  const hinted = await send(who('hinted'), 13);               // first to finish, with a hint
  const clean = await send(who('clean'), 14);                 // later, without
  await askHint(store, date, who('shown'), 1);
  await askHint(store, date, who('shown'), 2);
  const shown = await send(who('shown'), 15);

  assert.deepEqual([hinted.help, clean.help, shown.help], [1, 0, 2]);
  // where each stands once all three are in: unhinted first, hinted second, shown not on the board
  const rankOf = async (name: string) => (await open(store, date, who(name), at(date, 16))).me?.rank;
  assert.deepEqual([await rankOf('clean'), await rankOf('hinted'), await rankOf('shown')], [1, 2, null]);
  assert.deepEqual(shown.day, { played: 3, solved: 3, atPar: 2 });      // solved, but a shown cut is not "reached par"
  // flair for the two who found it themselves, not for the one who was shown
  assert.deepEqual(calls.filter((c) => c.startsWith('flair')).map((c) => c.split(':')[0]), ['flair hinted', 'flair clean']);
  const rows = (await handleApi({ method: 'GET', path: '/api/board', params: new URLSearchParams(), store, player: null, now: at(date, 16) })).body as BoardReply;
  assert.deepEqual(rows.rows.map((r) => [r.name, r.hinted]), [['clean', false], ['hinted', true]]);
  assert.ok(scoreLine(1, hinted).endsWith('with a hint'));
  assert.ok(scoreLine(1, shown).endsWith('with a cut shown'));
});

test('help cannot be taken after the day is handed in, costs nothing on the starter or an extra, and is not kept for the signed out', async () => {
  const store = memoryStore();
  const date = iso(0), ada = who('ada');
  await handIn(store, date, ada, solving(dailyFor(date)));
  assert.equal((await askHint(store, date, ada, 1)).status, 409);
  // starter and extras: straight to a reveal, nothing recorded
  const s = (await askHint(store, date, ada, 2, {}, 's-1')).body as HintReply;
  assert.deepEqual([s.level, s.reveal?.snip], [2, starterDaily(date).key.solution.snips[0]]);
  const x = (await askHint(store, date, who('ben'), 1, {}, 'x-1')).body as HintReply;
  assert.equal(x.par, extraFor(1, date)!.key.par);
  // signed out
  const before = JSON.stringify(store.dump());
  assert.equal((await askHint(store, iso(1), null, 1)).status, 200);
  assert.equal(JSON.stringify(store.dump()), before);
  // a day yet to come gives nothing
  const early = await handleApi({ method: 'POST', path: '/api/hint', params: new URLSearchParams(), store, player: ada, now: at(iso(0), 12), body: { puzzleId: `d-${iso(5)}`, want: 1 } });
  assert.equal(early.status, 400);
});

test('scores kept before hints existed still sort correctly beside new ones', () => {
  const old = 2 * 1_000_000 + 1 * 100_000 + 40;     // 2 snips, second sheet, 40 s, as first stored
  assert.equal(boardScore(2, 1, 40), old);
  assert.ok(boardScore(2, 2, 10) < boardScore(2, 0, 10, true));    // any unhinted before any hinted at the same snips
  assert.ok(boardScore(2, 2, 99_999, true) < boardScore(3, 0, 0));
});
