#!/usr/bin/env node
/**
 * SNIP — export-flakes.mjs
 * Generates the static flake art in ../flakes from the geometry + renderer.
 *
 *   node export-flakes.mjs            write 14 flakes, 5 folded wedges, a contact sheet and manifest.json
 *   node export-flakes.mjs --size 512 change the square export size (default 800)
 *   node export-flakes.mjs --check    validate fixtures only, write nothing
 *   node export-flakes.mjs --embed    also refresh the file:// snapshot inside materials-sheet.html
 *
 * No dependencies. Every fixture must be a solved board (all lamps lit, all
 * pins holding, one piece) or the script exits non-zero.
 */
import { writeFileSync, readFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FOLDS } from './flake-geometry.js';
import { flakeSVG, buildFlakeScene, sceneToSVG, SHEETS, TOKENS } from './paper-render.js';
import { getFixtures } from './flake-fixtures.js';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', 'flakes');
const args = process.argv.slice(2);
const sizeArg = args.indexOf('--size');
const SIZE = sizeArg >= 0 ? parseInt(args[sizeArg + 1], 10) : 800;
const checkOnly = args.includes('--check');

const fixtures = getFixtures();
let bad = 0;
for (const f of fixtures) {
  const flags = [f.solved ? 'solved' : 'NOT SOLVED', `${f.snipCount} snips`, `${f.lamps.length} lamps`, `${f.pins.length} pins`];
  if (!f.solved || f.log.includes('invalid') || f.log.includes('none')) { bad++; flags.push('log=' + f.log.join(',')); }
  console.log(`${f.solved ? 'ok ' : 'BAD'} ${f.name.padEnd(28)} ${f.fold.padEnd(8)} ${flags.join(' · ')}`);
}
if (bad) { console.error(`${bad} fixture(s) are not valid solved boards`); process.exit(1); }
if (checkOnly) process.exit(0);

mkdirSync(outDir, { recursive: true });
const manifest = { generatedBy: 'assets/materials/export-flakes.mjs', size: SIZE, units: 'sheet units: origin at centre, y down, sheet spans [-1,1]', flakes: [], wedges: [] };

fixtures.forEach((f, i) => {
  const file = `${String(i + 1).padStart(2, '0')}-${f.name}.svg`;
  const meta = { name: f.name, fold: f.fold, sheet: f.sheet, sheetColour: SHEETS[f.sheet], seed: f.seed, snips: f.snips, lamps: f.lamps, pins: f.pins, maker: f.maker };
  const svg = flakeSVG({
    fold: f.fold, snips: f.snips, sheetColour: f.sheet, lamps: f.lamps, pins: f.pins, seed: f.seed, state: 'unfolded',
    width: SIZE, height: SIZE, idPrefix: 'f' + (i + 1),
    title: `SNIP flake: ${f.name.replace(/-/g, ' ')}`,
    desc: `${f.fold} fold, ${f.snipCount} snips, ${f.lamps.length} lamps lit, ${f.pins.length} pins holding. Sample maker ${f.maker}.`,
    metadata: meta,
  });
  writeFileSync(join(outDir, file), svg);
  manifest.flakes.push({ file, ...meta, bytes: svg.length });
});

// folded wedges, one per fold, each carrying the first fixture that uses that fold
FOLDS.forEach((fold, i) => {
  const f = fixtures.find((x) => x.fold === fold.id);
  const file = `wedge-${i + 1}-${fold.id}.svg`;
  const svg = flakeSVG({
    fold: fold.id, snips: f.snips, sheetColour: f.sheet, lamps: f.lamps, pins: f.pins, seed: f.seed, state: 'folded',
    width: SIZE, height: SIZE, idPrefix: 'w' + (i + 1),
    title: `SNIP folded wedge: ${fold.name} (${fold.layers} layers)`,
    desc: `The ${f.name} flake before unfolding, with ghost markers for its lamps and pins.`,
    metadata: { fold: fold.id, layers: fold.layers, from: f.name, snips: f.snips },
  });
  writeFileSync(join(outDir, file), svg);
  manifest.wedges.push({ file, fold: fold.id, layers: fold.layers, from: f.name, bytes: svg.length });
});

// contact sheet: all fourteen on one board (review + marketing strip)
{
  const cols = 5, cell = 360, gap = 18, rows = Math.ceil(fixtures.length / cols);
  const W = cols * cell + (cols + 1) * gap, H = rows * cell + (rows + 1) * gap;
  const nodes = buildFlakeScene({ fold: 'half', snips: [], sheetColour: 'oat', state: 'unfolded', width: W, height: H }).nodes.slice(0, 2); // board only
  fixtures.forEach((f, i) => {
    const cx = gap + (i % cols) * (cell + gap), cy = gap + Math.floor(i / cols) * (cell + gap);
    const scene = buildFlakeScene({ fold: f.fold, snips: f.snips, sheetColour: f.sheet, lamps: f.lamps, pins: f.pins, seed: f.seed, state: 'unfolded', width: cell, height: cell, board: false });
    nodes.push({ t: 'group', dx: cx, dy: cy, children: scene.nodes });
  });
  const svg = sceneToSVG(nodes, { width: W, height: H, idPrefix: 'cs', title: 'SNIP flakes contact sheet', desc: 'All fourteen fixture flakes on the board.' });
  writeFileSync(join(outDir, 'contact-sheet.svg'), svg);
  manifest.contactSheet = { file: 'contact-sheet.svg', bytes: svg.length };
}

manifest.tokens = TOKENS; manifest.sheets = SHEETS;
writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`wrote ${manifest.flakes.length} flakes, ${manifest.wedges.length} wedges, contact sheet and manifest.json to ${outDir}`);

// optional: refresh the embedded module snapshot used when materials-sheet.html is opened from file://
if (args.includes('--embed')) {
  const sheet = join(here, 'materials-sheet.html');
  if (existsSync(sheet)) {
    const html = readFileSync(sheet, 'utf8');
    const START = '<!-- SNIP:EMBED:START -->', END = '<!-- SNIP:EMBED:END -->';
    const a = html.indexOf(START), b = html.indexOf(END);
    if (a < 0 || b < 0) { console.error('materials-sheet.html has no embed markers'); process.exit(1); }
    const block = ['flake-geometry.js', 'paper-render.js', 'flake-fixtures.js'].map((name) => {
      const src = readFileSync(join(here, name), 'utf8');
      return `<script type="application/json" data-snip-module="${name}">${JSON.stringify(src).replace(/</g, '\\u003c')}</script>`;
    }).join('\n');
    writeFileSync(sheet, html.slice(0, a + START.length) + '\n' + block + '\n' + html.slice(b));
    console.log('refreshed embedded module snapshot in materials-sheet.html');
  }
}
