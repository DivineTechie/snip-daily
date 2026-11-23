import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applySnips, unfold } from '../../../assets/materials/flake-geometry.js';
import { scoreMotif } from '../../../solver/motif.mjs';
import { themeFor } from '../shared/themes.ts';
import { weekdayOf } from '../shared/days.ts';
import { FESTIVE } from './festive.ts';
import { dailyFor } from './schedule.ts';
import { memoryStore } from './store.ts';
import { dayOf, pickSunday } from './window.ts';

const dates = Object.keys(FESTIVE);

test('there is a festive sheet for Winter Lights and the year-end days', () => {
  for (const d of ['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01']) {
    assert.ok(FESTIVE[d], `no festive sheet for ${d}`);
  }
});

test('each festive sheet is served on its own day, dressed for it, on its fold, ghosts on', () => {
  for (const date of dates) {
    const e = FESTIVE[date]!, d = dailyFor(date);
    assert.equal(d.puzzle.motifSheet, true, date);
    assert.equal(d.puzzle.theme, themeFor(date)?.id, `${date}: theme`);
    assert.equal(e.theme, themeFor(date)?.id, `${date}: built for the wrong day`);
    assert.equal(e.weekday, weekdayOf(date), `${date}: weekday`);
    assert.equal(d.puzzle.fixedFold, d.key.solution.fold, date);
    assert.equal(d.puzzle.ghosts, true, date);
    assert.deepEqual(d.puzzle.lamps, e.lamps);
  }
});

test('the par answer of every festive sheet unfolds into its motif', () => {
  for (const date of dates) {
    const { key } = dailyFor(date), e = FESTIVE[date]!;
    const flake = unfold(key.solution.fold, applySnips(key.solution.fold, key.solution.snips));
    assert.ok(flake.connected, date);
    assert.ok(scoreMotif(e.motif, flake) > 0, `${date}: the par answer is not a ${e.motif}`);
  }
});

test('an ordinary day, and a festive day already played (Thanksgiving 2026), keep their sheets', () => {
  assert.equal(dailyFor('2026-11-26').puzzle.motifSheet, undefined);
  assert.equal(dailyFor('2026-11-26').puzzle.theme, 'thanksgiving');
  assert.equal(dailyFor('2026-12-17').puzzle.motifSheet, undefined);
});

test('a festival on a Sunday keeps its own sheet: no Sunday’s Snip that week', async () => {
  const sunday = '2026-12-13';
  assert.equal(weekdayOf(sunday), 'sun');
  const store = memoryStore();
  assert.equal(await pickSunday(store, sunday, '2026-12-12'), 'house');
  const d = await dayOf(store, sunday, new Date('2026-12-13T12:00:00Z'));
  assert.equal(d.puzzle.motifSheet, true);
  assert.equal(d.puzzle.sundaySnip, undefined);
});
