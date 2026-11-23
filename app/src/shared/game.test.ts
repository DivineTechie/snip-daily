import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MAX_FLOURISH, best, chooseFold, currentSheet, finish, flourishLeft, freshSheet, look, newGame, outOfMoves,
  replay, sheetsLeft, toRecord, trySnip,
} from './game.ts';
import type { Game } from './game.ts';
import { MONDAY_01, THURSDAY_DEV } from '../server/house.ts';
import type { Puzzle, Snip } from './types.ts';

const mon = MONDAY_01.puzzle;
const thu = THURSDAY_DEV.puzzle;

function play(puzzle: Puzzle, game: Game, snips: Snip[]): Game {
  for (const s of snips) {
    const r = trySnip(puzzle, game, s);
    assert.ok(r.ok, `snip ${s.join('-')} refused: ${!r.ok && r.reason}`);
    game = r.game;
  }
  return game;
}

test('Monday starts folded on its fixed fold', () => {
  const g = newGame(mon);
  assert.equal(currentSheet(g).fold, 'eighth');
  assert.equal(sheetsLeft(g), 2);
  assert.deepEqual(chooseFold(mon, g, 'half'), { ok: false, reason: 'fold-fixed' });
});

test('Monday: the stored solution locks the score at par', () => {
  let g = newGame(mon);
  const first = trySnip(mon, g, MONDAY_01.key.solution.snips[0]!);
  assert.ok(first.ok);
  assert.equal(first.outcome, 'cut');
  g = first.game;
  const second = trySnip(mon, g, MONDAY_01.key.solution.snips[1]!);
  assert.ok(second.ok);
  assert.equal(second.outcome, 'locked');
  assert.equal(currentSheet(second.game).lockedAt, MONDAY_01.key.par);
  assert.deepEqual(best(second.game), {
    sheet: 0, snips: 2, flourish: 0, fold: 'eighth', allSnips: MONDAY_01.key.solution.snips,
  });
});

test('Monday No. 1: the hints walk the whole two-snip solution', () => {
  assert.deepEqual(mon.hints, MONDAY_01.key.solution.snips);
});

test('a snip that cuts nothing is refused and does not count', () => {
  const g = newGame(mon);
  // along the folded edge: the layers do not separate
  assert.deepEqual(trySnip(mon, g, ['g1_0', 'g3_0']), { ok: false, reason: 'no-effect' });
  // the same slit twice
  const once = play(mon, g, [['g2_0', 'g3_1']]);
  assert.deepEqual(trySnip(mon, once, ['g3_1', 'g2_0']), { ok: false, reason: 'no-effect' });
  assert.deepEqual(trySnip(mon, g, ['g2_0', 'g2_0']), { ok: false, reason: 'bad-point' });
  assert.deepEqual(trySnip(mon, g, ['g2_0', 'nope']), { ok: false, reason: 'bad-point' });
});

test('flourish: five free snips, none may undo a goal', () => {
  let g = play(mon, newGame(mon), MONDAY_01.key.solution.snips);
  assert.equal(flourishLeft(currentSheet(g)), MAX_FLOURISH);
  // cutting the tip off drops the centre pin
  assert.deepEqual(trySnip(mon, g, ['g1_0', 'g1_1']), { ok: false, reason: 'breaks-goal' });
  // cutting the corner by a pin drops it
  assert.deepEqual(trySnip(mon, g, ['g5_0', 'g6_1']), { ok: false, reason: 'breaks-goal' });
  const free: Snip[] = [['g5_5', 'g6_4'], ['g3_3', 'g4_3'], ['g4_3', 'g4_4'], ['g2_1', 'g2_2'], ['g5_2', 'g5_3']];
  for (const s of free) {
    const r = trySnip(mon, g, s);
    assert.ok(r.ok, `flourish ${s.join('-')} refused`);
    assert.equal(r.outcome, 'flourish');
    g = r.game;
  }
  assert.equal(currentSheet(g).lockedAt, 2);
  assert.deepEqual([best(g)!.snips, best(g)!.flourish], [2, MAX_FLOURISH]);
  assert.ok(look(mon, currentSheet(g))!.evaluation.solved);
  assert.equal(flourishLeft(currentSheet(g)), 0);
  assert.deepEqual(trySnip(mon, g, ['g5_3', 'g6_3']), { ok: false, reason: 'flourish-used' });
});

test('a flake that falls apart ends its sheet', () => {
  // a cut parallel to one folded edge, rim to the other edge: what is left only touches one mirror line
  const r = trySnip(mon, newGame(mon), ['g1_0', 'g6_5']);
  assert.ok(r.ok);
  assert.equal(r.outcome, 'apart');
  assert.equal(currentSheet(r.game).apart, true);
  assert.deepEqual(trySnip(mon, r.game, ['g5_5', 'g6_4']), { ok: false, reason: 'sheet-over' });
});

test('fresh sheet: free while uncut, costs a sheet after a snip', () => {
  let g = newGame(thu);
  assert.equal(currentSheet(g).fold, null);
  assert.deepEqual(trySnip(thu, g, ['g1_0', 'g1_1']), { ok: false, reason: 'no-fold' });

  let f = chooseFold(thu, g, 'quarter');
  assert.ok(f.ok);
  f = chooseFold(thu, f.game, 'eighth');   // still free
  assert.ok(f.ok);
  g = f.game;
  assert.equal(currentSheet(g).fold, 'eighth');
  assert.equal(g.sheets.length, 1);

  const free = freshSheet(thu, g);
  assert.ok(free.ok);
  assert.equal(free.cost, false);
  assert.equal(free.game.sheets.length, 1);
  assert.equal(currentSheet(free.game).fold, null);

  g = play(thu, g, [['g4_3', 'g2_1']]);
  assert.deepEqual(chooseFold(thu, g, 'half'), { ok: false, reason: 'fold-committed' });
  const paid = freshSheet(thu, g);
  assert.ok(paid.ok);
  assert.equal(paid.cost, true);
  assert.equal(paid.game.sheets.length, 2);
  assert.equal(sheetsLeft(paid.game), 1);
  assert.deepEqual(chooseFold(thu, paid.game, 'sixth'), { ok: false, reason: 'fold-not-offered' });
});

test('three sheets, then no more', () => {
  let g = newGame(mon);
  for (let i = 0; i < 2; i++) {
    g = play(mon, g, [['g5_5', 'g6_4']]);
    const r = freshSheet(mon, g);
    assert.ok(r.ok);
    g = r.game;
  }
  g = play(mon, g, [['g5_5', 'g6_4']]);
  assert.deepEqual(freshSheet(mon, g), { ok: false, reason: 'no-sheets-left' });
  assert.equal(outOfMoves(g), false);
  const end = finish(g);
  assert.ok(end.ok);
  assert.equal(best(end.game), null);
});

test('best sheet: fewest snips, then the earlier sheet', () => {
  // sheet 1: a wasted snip first, so it locks at 3
  let g = play(mon, newGame(mon), [['g5_5', 'g6_4'], ...MONDAY_01.key.solution.snips]);
  assert.equal(best(g)!.snips, 3);
  let r = freshSheet(mon, g);
  assert.ok(r.ok);
  g = play(mon, r.game, MONDAY_01.key.solution.snips);
  assert.deepEqual([best(g)!.sheet, best(g)!.snips], [1, 2]);
  r = freshSheet(mon, g);
  assert.ok(r.ok);
  g = play(mon, r.game, MONDAY_01.key.solution.snips);
  assert.deepEqual([best(g)!.sheet, best(g)!.snips], [1, 2]);   // a tie keeps the earlier sheet
});

test('finish needs a locked sheet while sheets remain', () => {
  const g = play(mon, newGame(mon), [['g5_5', 'g6_4']]);
  assert.deepEqual(finish(g), { ok: false, reason: 'nothing-to-finish' });
  const solved = play(mon, newGame(mon), MONDAY_01.key.solution.snips);
  const end = finish(solved);
  assert.ok(end.ok);
  assert.equal(end.game.done, true);
  assert.deepEqual(trySnip(mon, end.game, ['g5_5', 'g6_4']), { ok: false, reason: 'done' });
});

test('replay rebuilds exactly the game that was played', () => {
  let g = play(mon, newGame(mon), [['g5_5', 'g6_4'], ...MONDAY_01.key.solution.snips, ['g3_3', 'g4_3']]);
  const r = freshSheet(mon, g);
  assert.ok(r.ok);
  g = play(mon, r.game, MONDAY_01.key.solution.snips);
  const again = replay(mon, toRecord(g));
  assert.ok(again.ok);
  assert.deepEqual(again.game, g);
});

test('replay refuses records the rules would not allow', () => {
  const solution = MONDAY_01.key.solution.snips;
  // a snip that cuts nothing, smuggled in
  assert.equal(replay(mon, { sheets: [{ fold: 'eighth', snips: [['g1_0', 'g3_0'], ...solution] }] }).ok, false);
  // the wrong fold on a fixed-fold day
  assert.equal(replay(mon, { sheets: [{ fold: 'half', snips: [] }] }).ok, false);
  // four sheets
  const one = { fold: 'eighth' as const, snips: [['g5_5', 'g6_4']] as Snip[] };
  assert.equal(replay(mon, { sheets: [one, one, one, one] }).ok, false);
  // a second sheet after an uncut first
  assert.equal(replay(mon, { sheets: [{ fold: 'eighth', snips: [] }, one] }).ok, false);
  // six flourish snips
  const six: Snip[] = [['g5_5', 'g6_4'], ['g3_3', 'g4_3'], ['g4_3', 'g4_4'], ['g2_1', 'g2_2'], ['g5_2', 'g5_3'], ['g5_3', 'g6_3']];
  assert.equal(replay(mon, { sheets: [{ fold: 'eighth', snips: [...solution, ...six.slice(0, 5)] }] }).ok, true);
  assert.deepEqual(replay(mon, { sheets: [{ fold: 'eighth', snips: [...solution, ...six] }] }), { ok: false, reason: 'flourish-used', sheet: 0, snip: 7 });
  // junk
  assert.equal(replay(mon, { sheets: [] }).ok, false);
  assert.equal(replay(mon, { sheets: [{ fold: 'eighth', snips: [['g2_0'] as unknown as Snip] }] }).ok, false);
});

test('the dev Thursday board solves with its stored snips', () => {
  const f = chooseFold(thu, newGame(thu), 'eighth');
  assert.ok(f.ok);
  const g = play(thu, f.game, THURSDAY_DEV.key.solution.snips);
  assert.equal(currentSheet(g).lockedAt, 4);
});

