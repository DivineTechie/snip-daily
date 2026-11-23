import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseFold, newGame, replay, currentSheet, toRecord, trySnip } from '../shared/game.ts';
import type { GameRecord } from '../shared/game.ts';
import type { MoreReply, Puzzle, ResultReply, Snip, TodayReply, TrapsReply } from '../shared/types.ts';
import { handleApi } from './core.ts';
import type { Player } from './records.ts';
import { EPOCH, dailyFor } from './schedule.ts';
import { memoryStore } from './store.ts';
import type { GalleryReply, WindowReply } from '../shared/types.ts';
import { dayOf, pickSunday, vetoSunday } from './window.ts';

import type { Store } from './store.ts';

const iso = (index: number) => new Date(Date.parse(EPOCH + 'T00:00:00Z') + index * 86_400_000).toISOString().slice(0, 10);
const at = (date: string, hour = 12) => new Date(`${date}T${String(hour).padStart(2, '0')}:00:00Z`);
const who = (name: string): Player => ({ id: `t2_${name}`, name });
const date = iso(0);
const call = (store: Store, player: Player | null, method: string, path: string, body?: unknown, params: Record<string, string> = {}, now = at(date, 14)) =>
  handleApi({ method, path, params: new URLSearchParams(params), store, player, now, body });

/** No. 1 solved, with `flourish` free snips after the lock (a corner nick makes no hole). */
function solvedNo1(extra: Snip[] = []): GameRecord {
  const d = dailyFor(date);
  let g = newGame(d.puzzle);
  for (const s of [...d.key.solution.snips, ...extra]) { const r = trySnip(d.puzzle, g, s); assert.ok(r.ok, `refused ${s}`); g = r.game; }
  return toRecord(g);
}
const finish = async (store: Store, player: Player, record = solvedNo1()) => {
  const r = await call(store, player, 'POST', '/api/result', { puzzleId: `d-${date}`, record });
  assert.equal(r.status, 200);
  return r.body as ResultReply;
};
const versionsFor = async (store: Store, player: Player) => (await call(store, player, 'POST', '/api/traps', { puzzleId: `d-${date}` })).body as TrapsReply;
const leave = (store: Store, player: Player, version: number) => call(store, player, 'POST', '/api/trap', { puzzleId: `d-${date}`, version });

/** Solve a served flake the way its maker did: the maker's own cuts light every lamp placed in their holes. */
function makerRecord(p: Puzzle, makerSnips: Snip[]): GameRecord {
  let g = newGame(p);
  const f = chooseFold(p, g, p.fixedFold!);
  assert.ok(f.ok);
  g = f.game;
  for (const s of makerSnips) {
    if (currentSheet(g).lockedAt !== null) break;
    const r = trySnip(p, g, s);
    if (r.ok) g = r.game;
  }
  return toRecord(g);
}

test('a finished flake becomes up to three puzzles, each solvable, none giving its answer away', async () => {
  const store = memoryStore();
  const ada = who('ada');
  // not before the day is handed in, and not signed out
  assert.equal((await call(store, ada, 'POST', '/api/traps', { puzzleId: `d-${date}` })).status, 409);
  assert.equal((await call(store, null, 'POST', '/api/traps', { puzzleId: `d-${date}` })).status, 401);

  const mine = await finish(store, ada);
  const t = await versionsFor(store, ada);
  assert.equal(t.reason, null);
  assert.ok(t.versions.length >= 1 && t.versions.length <= 3, `${t.versions.length} versions`);
  assert.deepEqual([t.fold, t.snips], [mine.fold, mine.flake]);
  assert.equal(t.chosen, null);
  assert.ok(!JSON.stringify(t).includes('solution'));
  for (const v of t.versions) {
    assert.ok(v.lamps.length >= 1 && v.par >= 1, `version ${v.version}`);
    // the maker's own flake solves every version of it
    const p = { ...dailyFor(date).puzzle, lamps: v.lamps, pins: v.pins };
    const r = replay(p, { sheets: [{ fold: mine.fold!, snips: mine.flake.slice(0, mine.snips!) }] });
    assert.ok(r.ok && currentSheet(r.game).lockedAt !== null, `version ${v.version} is not solved by its maker's cuts`);
  }
  // asking again gives the same three: they are worked out once and kept
  assert.deepEqual(await versionsFor(store, ada), t);
});

test('a flake with no hole cannot become a puzzle, and says why', async () => {
  const store = memoryStore();
  const cyd = who('cyd');
  const one = { fold: 'eighth' as const, snips: [['g5_5', 'g6_4']] as Snip[] };
  await finish(store, cyd, { sheets: [one, one, one] });                 // never solved
  assert.equal((await versionsFor(store, cyd)).reason, 'not-solved');
});

test('leaving a flake: one per player per day, attributed, and it shows as left', async () => {
  const store = memoryStore();
  const ada = who('ada');
  await finish(store, ada);
  const t = await versionsFor(store, ada);
  assert.equal((await leave(store, ada, 99)).status, 409);                // not one of the three
  const first = await leave(store, ada, t.versions[0]!.version);
  assert.equal(first.status, 200);
  const id = (first.body as { id: string }).id;
  assert.match(id, /^f\d+-\d+$/);
  // a second choice does not replace the first
  const again = (await leave(store, ada, t.versions[t.versions.length - 1]!.version)).body as { id: string; already: boolean };
  assert.deepEqual(again, { id, already: true });
  assert.equal((await versionsFor(store, ada)).chosen, t.versions[0]!.version);
  // nothing goes out without a name on it
  const anon: Player = { id: 't2_anon', name: null };
  await finish(store, anon);
  await versionsFor(store, anon);
  assert.equal((await leave(store, anon, 0)).status, 409);
  // the maker sees how it is doing
  const today = (await call(store, ada, 'GET', '/api/today')).body as TodayReply;
  assert.deepEqual([today.me?.trap?.id, today.me?.trap?.tried], [id, 0]);
});

test('One more serves another player their flake: never your own, never twice, least tried first', async () => {
  const store = memoryStore();
  const ada = who('ada'), ben = who('ben'), cyd = who('cyd');
  for (const p of [ada, ben]) { await finish(store, p); const t = await versionsFor(store, p); await leave(store, p, t.versions[0]!.version); }

  // the result card says whose flake is waiting
  const benResult = (await call(store, ben, 'POST', '/api/result', { puzzleId: `d-${date}`, record: solvedNo1() })).body as ResultReply;
  assert.deepEqual(benResult.more, { by: 'ada' });

  const served = (await call(store, ben, 'GET', '/api/more')).body as MoreReply;
  const p = served.puzzle!;
  assert.deepEqual([p.kind, p.maker, p.fixedFold, p.folds, p.hints.length, p.guided], ['flake', 'ada', 'eighth', ['eighth'], 0, false]);
  assert.ok(!JSON.stringify(served).includes('solution') && !JSON.stringify(served).includes('"par'));

  // ben solves it with the maker's own cuts
  const out = await call(store, ben, 'POST', '/api/result', { puzzleId: p.id, record: makerRecord(p, dailyFor(date).key.solution.snips) });
  assert.equal(out.status, 200);
  const r = out.body as ResultReply;
  assert.equal(r.solved, true);
  assert.deepEqual([r.trap?.id, r.trap?.tried, r.trap?.solved], [p.id, 1, 1]);
  assert.equal((r.trap?.matched ?? 0) + (r.trap?.beat ?? 0), r.snips! <= r.trap!.makerSnips ? 1 : 0);
  // a flake never touches the day's board, totals or streak
  assert.deepEqual(r.day, { played: 0, solved: 0, atPar: 0 });

  // ben is not handed ada's flake again, nor his own: nothing is left for him
  assert.equal(((await call(store, ben, 'GET', '/api/more')).body as MoreReply).puzzle, null);
  // a second hand-in by ben does not count twice
  await call(store, ben, 'POST', '/api/result', { puzzleId: p.id, record: makerRecord(p, dailyFor(date).key.solution.snips) });
  const adaSees = (await call(store, ada, 'GET', '/api/today')).body as TodayReply;
  assert.equal(adaSees.me?.trap?.tried, 1);
  // cyd, new, gets the one nobody has tried yet (ben's), not the one already tried (ada's)
  assert.equal(((await call(store, cyd, 'GET', '/api/more')).body as MoreReply).puzzle?.maker, 'ben');
  // the next day ada is told how yesterday's flake did
  const next = (await call(store, ada, 'GET', '/api/today', undefined, {}, at(iso(1)))).body as TodayReply;
  assert.deepEqual([next.me?.trap, next.me?.trapBefore?.tried], [null, 1]);
});

test('a reported flake is hidden at once; a maker can take theirs back', async () => {
  const store = memoryStore();
  const ada = who('ada'), ben = who('ben'), cyd = who('cyd');
  for (const p of [ada, ben]) { await finish(store, p); const t = await versionsFor(store, p); await leave(store, p, t.versions[0]!.version); }
  const adas = ((await call(store, cyd, 'GET', '/api/more')).body as MoreReply).puzzle!;

  assert.equal((await call(store, null, 'POST', '/api/report', { id: adas.id })).status, 401);
  assert.equal((await call(store, cyd, 'POST', '/api/report', { id: 'not-a-flake' })).status, 400);
  assert.deepEqual((await call(store, cyd, 'POST', '/api/report', { id: adas.id })).body, { reported: true });
  // it is no longer served to anyone
  const after = ((await call(store, cyd, 'GET', '/api/more')).body as MoreReply).puzzle;
  assert.notEqual(after?.id, adas.id);

  // the other maker takes theirs back: gone from serving, and its puzzle erased
  const other = who(after!.maker);
  assert.deepEqual((await call(store, other, 'POST', '/api/trap/remove', { puzzleId: `d-${date}` })).body, { removed: true });
  assert.equal(((await call(store, cyd, 'GET', '/api/more')).body as MoreReply).puzzle, null);
  assert.equal((await call(store, cyd, 'POST', '/api/result', { puzzleId: after!.id, record: { sheets: [] } })).status, 410);
  assert.equal(((await call(store, other, 'GET', '/api/today')).body as TodayReply).me?.trap, null);

  // having taken it back, they may leave a version again; the maker of the reported one may not
  const again = await versionsFor(store, other);
  assert.equal(again.chosen, null);
  assert.equal(((await leave(store, other, again.versions[0]!.version)).body as { already: boolean }).already, false);
  assert.equal(((await call(store, cyd, 'GET', '/api/more')).body as MoreReply).puzzle?.maker, other.name);
  const reportedMaker = who(adas.maker);
  await call(store, reportedMaker, 'POST', '/api/trap/remove', { puzzleId: `d-${date}` });
  assert.equal(((await leave(store, reportedMaker, 1)).body as { already: boolean }).already, true);
});

// ── today's flakes, the Window, Sunday's Snip ────────────────────────────────


/** ada leaves No. 1's flake; `n` others try it and solve it with ada's own cuts (or fail, from `fails` on). */
async function flakeTriedBy(store: Store, n: number, fails = n) {
  const ada = who('ada');
  const mine = await finish(store, ada);
  const t = await versionsFor(store, ada);
  await leave(store, ada, t.versions[0]!.version);
  const id = ((await call(store, who('x0'), 'GET', '/api/more')).body as MoreReply).puzzle!.id;
  const puzzle = ((await call(store, who('x0'), 'GET', '/api/more')).body as MoreReply).puzzle!;
  for (let k = 1; k <= n; k++) {
    const p = who(`try${k}`);
    // stumped: three sheets, one cut each, none solved (the game is over, so it counts)
    const one = { fold: puzzle.fixedFold!, snips: [mine.flake[0]!] as Snip[] };
    const record = k <= fails ? { sheets: [one, one, one] } : makerRecord(puzzle, mine.flake);
    await call(store, p, 'POST', '/api/result', { puzzleId: id, record });
  }
  return { id, mine, puzzle };
}

test('today’s flakes stay folded until you have cut the day, and each opens once you have tried it', async () => {
  const store = memoryStore();
  const { id, mine, puzzle } = await flakeTriedBy(store, 0);
  const ben = who('ben');
  let g = (await call(store, ben, 'GET', '/api/flakes')).body as GalleryReply;
  assert.deepEqual([g.open, g.flakes.length, g.flakes[0]!.snips], [false, 1, null]);
  assert.equal(JSON.stringify(g).includes(JSON.stringify(mine.flake)), false);
  assert.equal((await call(store, ben, 'GET', '/api/flake', undefined, { id })).status, 403);   // not before cutting the day
  await finish(store, ben);
  g = (await call(store, ben, 'GET', '/api/flakes')).body as GalleryReply;
  assert.deepEqual([g.open, g.flakes[0]!.snips], [true, null]);                 // open, but not tried yet: still folded
  assert.equal(((await call(store, ben, 'GET', '/api/flake', undefined, { id })).body as MoreReply).puzzle!.id, id);
  await call(store, ben, 'POST', '/api/result', { puzzleId: id, record: makerRecord(puzzle, mine.flake) });
  g = (await call(store, ben, 'GET', '/api/flakes')).body as GalleryReply;
  assert.deepEqual([g.flakes[0]!.triedByMe, g.flakes[0]!.snips], [true, mine.flake]);
  // its maker sees their own
  assert.deepEqual(((await call(store, who('ada'), 'GET', '/api/flakes')).body as GalleryReply).flakes[0]!.snips, mine.flake);
});

test('the Window: a pane goes to the most stumping flake, is provisional for two days, then kept for good', async () => {
  const store = memoryStore();
  const { id } = await flakeTriedBy(store, 3, 2);                               // 3 tried, 2 stumped
  const win = async (day: number) => ((await call(store, who('ben'), 'GET', '/api/window', undefined, {}, at(iso(day)))).body as WindowReply).weeks[0]!.days[0]!;
  const soon = await win(1);
  assert.deepEqual([soon.art?.id, soon.final], [id, false]);
  assert.equal(((await call(store, who('cyd'), 'GET', '/api/more', undefined, {}, at(iso(1)))).body as MoreReply).puzzle?.id, id);   // still in One more
  const kept = await win(2);
  assert.deepEqual([kept.art?.id, kept.art?.tried, kept.art?.solved, kept.final], [id, 3, 1, true]);
  assert.equal(((await call(store, who('cyd'), 'GET', '/api/more', undefined, {}, at(iso(2)))).body as MoreReply).puzzle, null);    // retired
});

test('Sunday’s Snip: picked on Saturday from the week’s panes, credited, vetoable until Sunday begins', async () => {
  const store = memoryStore();
  const { id } = await flakeTriedBy(store, 5, 4);
  const sunday = iso(6);
  assert.equal((await dayOf(store, sunday, at(iso(5), 9))).puzzle.maker, 'house');       // Saturday morning: not yet
  const pick = await pickSunday(store, sunday, iso(5));
  assert.ok(pick !== 'house' && pick.flake.id === id);
  const d = await dayOf(store, sunday, at(sunday, 9));
  assert.deepEqual([d.puzzle.maker, d.puzzle.id, d.puzzle.kind, !!d.puzzle.sundaySnip], ['ada', `d-${sunday}`, 'daily', true]);
  assert.equal(JSON.stringify(d.puzzle).includes('solution'), false);
  // a moderator can veto it on Saturday, not once Sunday has begun
  const store2 = memoryStore();
  await flakeTriedBy(store2, 5, 4);
  await pickSunday(store2, sunday, iso(5));
  assert.equal(await vetoSunday(store2, sunday, iso(5)), 'vetoed');
  assert.equal((await dayOf(store2, sunday, at(sunday, 9))).puzzle.maker, 'house');
  assert.equal(await vetoSunday(store, sunday, sunday), 'started');
  // too few tries: Sunday stays a house sheet
  const store3 = memoryStore();
  await flakeTriedBy(store3, 4, 4);
  assert.equal(await pickSunday(store3, sunday, iso(5)), 'house');
});

test('badges are earned for what was done, once, and the best goes into flair', async () => {
  const store = memoryStore();
  const r = await finish(store, who('zed'));
  assert.deepEqual(r.badgesNew, ['first-flake', 'on-par']);
  assert.deepEqual(r.badges, ['first-flake', 'on-par']);
  // a second hand-in earns nothing more
  const again = (await call(store, who('zed'), 'POST', '/api/result', { puzzleId: `d-${date}`, record: solvedNo1() })).body as ResultReply;
  assert.equal(again.badgesNew, undefined);
  // a flake that stumps people makes its maker a Trapsetter; the Window adds its own
  const s2 = memoryStore();
  await flakeTriedBy(s2, 3, 2);
  const { badgesOf } = await import('./badges.ts');
  assert.deepEqual(await badgesOf(s2, 't2_ada'), ['first-flake', 'on-par', 'trapsetter']);
  await call(s2, who('ben'), 'GET', '/api/window', undefined, {}, at(iso(2)));
  assert.ok((await badgesOf(s2, 't2_ada')).includes('window'));
  const { solverFlair } = await import('./core.ts');
  assert.equal(solverFlair(4, await badgesOf(s2, 't2_ada')), '✂︎ par ×4 · In the Window');
});
