/**
 * Extra house puzzles for "One more": the same generator and proofs as the dailies,
 * a different seed, written to solver/out/extras.json so the daily queue is untouched.
 *
 *   node solver/extras.mjs [--weeks 2] [--seed 4242] [--out extras.json]
 *
 * Six sheets a week (two easy, two medium, two hard), so --weeks 23 is three a day for about seven weeks.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildQueue } from './generate.mjs';

const arg = (name, def) => { const i = process.argv.indexOf('--' + name); return i < 0 ? def : process.argv[i + 1]; };
const out = join(dirname(fileURLToPath(import.meta.url)), 'out');
mkdirSync(out, { recursive: true });
const t0 = performance.now();
const q = buildQueue({ weeks: Number(arg('weeks', 2)), seed: Number(arg('seed', 4242)), quiet: true });
const file = arg('out', 'extras.json');
writeFileSync(join(out, file), JSON.stringify(q, null, 1) + '\n');
console.log(`wrote ${q.length} extras to solver/out/${file} in ${((performance.now() - t0) / 1000).toFixed(0)}s`);
