/**
 * A contact sheet for checking a week of dailies by eye: for each day, the sheet as
 * the player meets it and the flake a par solution leaves, drawn by the real renderer.
 *
 *   node --experimental-strip-types tools/week-sheet.mjs [week=1] [out=/tmp/snip-week.html]
 *
 * It prints the answers, so it is a tool for the maker, never part of the build.
 */
import { writeFileSync } from 'node:fs';
import { flakeSVG } from '../../assets/materials/paper-render.js';
import { dailyFor, EPOCH } from '../src/server/schedule.ts';

const week = Math.max(1, Number(process.argv[2] || 1));
const out = process.argv[3] || '/tmp/snip-week.html';
const iso = (i) => new Date(Date.parse(EPOCH + 'T00:00:00Z') + i * 86_400_000).toISOString().slice(0, 10);

let cells = '';
for (let dow = 0; dow < 7; dow++) {
  const { puzzle: p, key } = dailyFor(iso((week - 1) * 7 + dow));
  const common = { sheetColour: p.colour, seed: p.seed, lamps: p.lamps, pins: p.pins, width: 300, height: 300 };
  const before = flakeSVG({ ...common, fold: key.solution.fold, snips: [], creases: false, state: 'unfolded', idPrefix: `a${dow}` });
  const wedge = flakeSVG({ ...common, fold: key.solution.fold, snips: key.solution.snips, state: 'folded', ghosts: true, idPrefix: `b${dow}` });
  const after = flakeSVG({ ...common, fold: key.solution.fold, snips: key.solution.snips, state: 'unfolded', idPrefix: `c${dow}` });
  const folds = p.folds.map((f) => `${f}${f === key.solution.fold ? '*' : ''}:${key.parByFold[f] ?? '–'}`).join('  ');
  cells += `<section><h2>No. ${p.no} · ${p.weekday} · par ${key.par} · ${p.lamps.length} lamps, ${p.pins.length} pins${p.ghosts ? '' : ' · ghosts off'}</h2><p>${folds}${p.fixedFold ? ' · fixed' : ''}</p><div>${before}${wedge}${after}</div></section>`;
}
writeFileSync(out, `<!doctype html><meta charset="utf-8"><title>Snip week ${week}</title><style>body{margin:16px;background:#1B2330;color:#F6F1E7;font:14px/1.3 system-ui}h2{font-size:15px;margin:14px 0 2px}p{margin:0 0 6px;color:#ACABA9}div{display:flex;gap:8px}svg{width:300px;height:300px}</style><h1>Week ${week}: sheet · par solution on the wedge · the flake it leaves</h1>${cells}`);
console.log(out);
