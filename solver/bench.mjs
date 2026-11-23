#!/usr/bin/env node
/**
 * SNIP solver — bench.mjs
 * What the proofs cost on real puzzles.
 *
 *   node solver/bench.mjs            re-solve every fold of every daily in out/dailies.json
 *   node solver/bench.mjs --deep     also push each fold to "no solution within 7 snips" where it has none
 *
 * Prints, per fold: how many proofs, the largest par proven, the deepest exhaustion
 * ("nothing within N snips"), and median / worst time and search nodes.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { solvePar } from './par.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const dailies = JSON.parse(readFileSync(join(here, 'out', 'dailies.json'), 'utf8'));
const deep = process.argv.includes('--deep');
const rows = {};
const med = (a) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };

for (const d of dailies) {
  const ids = d.sheet === 'square' ? ['half', 'quarter', 'eighth'] : ['sixth', 'twelfth'];
  for (const id of ids) {
    const res = solvePar({ fold: id, lamps: d.lamps, pins: d.pins }, { maxPar: deep ? 7 : d.par + 2, timeLimitMs: 120000 });
    const row = (rows[id] ||= { n: 0, maxPar: 0, maxNone: 0, illegal: 0, unproven: 0, ms: [], nodes: [], worst: null });
    row.n++;
    if (res.illegal || res.lowerBound === Infinity) { row.illegal++; continue; }
    if (!res.proven) { row.unproven++; continue; }
    if (res.par != null) row.maxPar = Math.max(row.maxPar, res.par); else row.maxNone = Math.max(row.maxNone, res.lowerBound - 1);
    row.ms.push(res.ms); row.nodes.push(res.nodes);
    if (!row.worst || res.ms > row.worst.ms) row.worst = { ms: res.ms, id: d.id, par: res.par, none: res.par == null ? res.lowerBound - 1 : null, nodes: res.nodes };
  }
}

console.log(`Proof cost on ${dailies.length} dailies${deep ? ' (deep: searched to 7 snips)' : ' (searched to par + 2)'}\n`);
console.log('fold      proofs  impossible  largest par  deepest "none within"  median ms  worst ms  median nodes  worst nodes  unproven');
for (const [id, r] of Object.entries(rows)) {
  console.log(`${id.padEnd(9)} ${String(r.n).padStart(6)} ${String(r.illegal).padStart(11)} ${String(r.maxPar).padStart(12)} ${String(r.maxNone || '-').padStart(22)} ${med(r.ms).toFixed(1).padStart(10)} ${Math.max(0, ...r.ms).toFixed(0).padStart(9)} ${String(med(r.nodes)).padStart(13)} ${String(Math.max(0, ...r.nodes)).padStart(12)} ${String(r.unproven).padStart(9)}`);
  if (r.worst) console.log(`          worst: ${r.worst.id} ${r.worst.par != null ? 'par ' + r.worst.par : 'none within ' + r.worst.none}, ${r.worst.ms.toFixed(0)} ms, ${r.worst.nodes} nodes`);
}
