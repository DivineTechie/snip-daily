/**
 * A result as one line of plain text, for the score comment and the share sheet.
 * Built on the server from the stored, replayed result: a player never types it.
 *
 *   Snip No. 41 · ✂︎✂︎✂︎ · par ✂︎✂︎ · eighth fold · streak 12
 *
 * The scissors carry U+FE0E so they stay a text mark instead of turning into an emoji.
 */
import { FOLD_NAME } from './days.ts';
import type { ResultReply } from './types.ts';

const SNIP = '✂︎';
const marks = (n: number) => (n <= 12 ? SNIP.repeat(n) : `${SNIP}×${n}`);

export function scoreLine(no: number, r: Pick<ResultReply, 'solved' | 'snips' | 'par' | 'parProven' | 'fold' | 'sheet'> & { help?: 0 | 1 | 2 }, streak = 0): string {
  const parts = [`Snip No. ${no}`];
  if (r.solved && r.snips !== null) {
    parts.push(marks(r.snips));
    parts.push(`par ${marks(r.par)}${r.parProven ? '' : ' or fewer'}`);
    if (r.fold) parts.push(`${FOLD_NAME[r.fold].toLowerCase()} fold`);
    if ((r.sheet ?? 0) > 0) parts.push(`sheet ${(r.sheet ?? 0) + 1}`);
  } else {
    parts.push('no flake today');
    parts.push(`par ${marks(r.par)}`);
  }
  if (r.help === 1) parts.push('with a hint');
  if (r.help === 2) parts.push('with a cut shown');
  if (streak > 1) parts.push(`streak ${streak}`);
  return parts.join(' · ');
}
