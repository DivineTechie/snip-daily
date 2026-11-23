import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dayBefore, highlightUntil, rotateDailyHighlight } from './highlight.ts';
import type { Highlights } from './highlight.ts';

/** A fake subreddit: the highlight list in order, plus the app's own record. */
function fake(start: string[] = [], last: string | null = null, fail: Partial<Record<'highlight' | 'unhighlight', boolean>> = {}) {
  const shown = [...start];
  const calls: string[] = [];
  const until = new Map<string, Date>();
  let rec = last;
  const h: Highlights = {
    async highlight(id, u) { calls.push(`up ${id}`); if (fail.highlight) throw new Error('no'); if (!shown.includes(id)) shown.push(id); until.set(id, u); },
    async unhighlight(id) { calls.push(`down ${id}`); if (fail.unhighlight) throw new Error('no'); const i = shown.indexOf(id); if (i >= 0) shown.splice(i, 1); },
    async last() { return rec; },
    async setLast(id) { rec = id; },
  };
  return { h, shown, calls, until, rec: () => rec };
}

test('the new daily goes up and the one the app put up last comes down first', async () => {
  const f = fake(['starter', 'd7'], 'd7');
  assert.equal(await rotateDailyHighlight(f.h, 'd8', '2026-11-24'), true);
  assert.deepEqual(f.calls, ['down d7', 'up d8']);
  assert.deepEqual(f.shown, ['starter', 'd8']);
  assert.equal(f.rec(), 'd8');
});

test('on the first run, yesterday’s daily highlighted by hand comes down too; the starter stays', async () => {
  const f = fake(['starter', 'd8', 'video'], null);
  await rotateDailyHighlight(f.h, 'd9', '2026-11-24', ['d8']);
  assert.deepEqual(f.shown, ['starter', 'video', 'd9']);
});

test('the highlight runs out two days after its own midnight, so a missed day never leaves it up', async () => {
  const f = fake();
  await rotateDailyHighlight(f.h, 'd9', '2026-11-24');
  assert.equal(f.until.get('d9')?.toISOString(), '2026-11-26T00:00:00.000Z');
  assert.equal(highlightUntil('2026-12-31').toISOString(), '2027-01-02T00:00:00.000Z');
});

test('running twice for the same post never takes it down', async () => {
  const f = fake(['d9'], 'd9');
  await rotateDailyHighlight(f.h, 'd9', '2026-11-24', ['d9']);
  assert.deepEqual(f.calls, ['up d9']);
  assert.deepEqual(f.shown, ['d9']);
});

test('a refused highlight is reported, not thrown, and is not recorded', async () => {
  const f = fake(['d8'], 'd8', { highlight: true });
  assert.equal(await rotateDailyHighlight(f.h, 'd9', '2026-11-24'), false);
  assert.equal(f.rec(), 'd8');
});

test('a refused take-down does not stop the new highlight', async () => {
  const f = fake(['d8'], 'd8', { unhighlight: true });
  assert.equal(await rotateDailyHighlight(f.h, 'd9', '2026-11-24'), true);
  assert.ok(f.shown.includes('d9'));
});

test('dayBefore crosses months and years', () => {
  assert.equal(dayBefore('2027-01-01'), '2026-12-31');
  assert.equal(dayBefore('2026-03-01'), '2026-02-28');
});
