#!/usr/bin/env node
/**
 * SNIP screens: build-art.mjs
 * Renders the specific paper states the screen mockups need, using the real
 * geometry and renderer in ../materials. Writes SVG into ./art and prints the
 * lattice positions the HTML overlays rely on.
 *
 *   node build-art.mjs
 *
 * Nothing here redraws paper: every file comes out of paper-render.js.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applySnips, unfold, evaluate } from '../materials/flake-geometry.js';
import { buildFlakeScene, sceneToSVG, latticeNodes, previewNodes } from '../materials/paper-render.js';
import { getFixtures, placeGoals } from '../materials/flake-fixtures.js';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, 'art');
mkdirSync(out, { recursive: true });
const fixtures = getFixtures();
const byKey = Object.fromEntries(fixtures.map((f) => [f.name.split('-').pop(), f]));
let n = 0;
const write = (file, scene, title) => {
  const svg = sceneToSVG(scene.nodes, { width: scene.width, height: scene.height, idPrefix: 'a' + (++n), title });
  writeFileSync(join(out, file), svg);
  return svg.length;
};

/* ---- No. 41, Thursday, Sage. One puzzle told across the screens ---------- */
const TODAY = {
  fold: 'eighth', sheetColour: 'sage', seed: 41,
  lamps: [[-0.2778, -0.5556], [0.2778, 0.5556], [0.5556, -0.2778], [-0.5556, 0.2778], [0, 0]],
  pins: [[0.86, 0.6], [-0.103, 0.731], [0.317, -0.889], [-0.883, -0.289]],
};
const TRI = [['g4_3', 'g2_1'], ['g2_1', 'g4_1'], ['g4_1', 'g4_3']];   // lights the four outer lamps
const TIP = ['g1_0', 'g1_1'];                                        // lights the middle lamp: score locks at 4
const FLOURISH = [['g5_5', 'g6_4'], ['g5_0', 'g6_1']];               // two free snips
const GREEDY = ['g4_4', 'g6_2'];                                     // sheet 1's mistake: takes a pin with it
const FINAL = [...TRI, TIP, ...FLOURISH];

const report = (label, snips) => {
  const fl = unfold(TODAY.fold, applySnips(TODAY.fold, snips));
  const ev = evaluate(fl, TODAY.lamps, TODAY.pins);
  console.log(label.padEnd(12), 'lit', ev.lamps.map((l) => +l.lit).join(''), 'pins', ev.pins.map((p) => +p.holding).join(''), 'one piece', fl.connected, 'solved', ev.solved);
};
report('sheet 1', [...TRI, GREEDY]);
report('score lock', [...TRI, TIP]);
report('final', FINAL);

const folded = (file, { base = TODAY, w, h = w, snips = [], selected, hover, pad = 0.075, ghosts = true, rotation, title }) => {
  const scene = buildFlakeScene({ ...base, snips, state: 'folded', width: w, height: h, board: false, lattice: false, ghosts, rotation, padding: Math.min(w, h) * pad });
  if (!selected) return write(file, scene, title);
  const px = (id) => { const p = scene.fold.lattice.find((q) => q.id === id); return scene.view.toPx([p.x, p.y]); };
  scene.nodes.push(...previewNodes(px(selected[0]), px(hover || selected[1])));
  scene.nodes.push(...latticeNodes(scene.fold, scene.view, { selected, hover }));
  write(file, scene, title);
  const pct = (id) => { const q = px(id); return (100 * q[0] / w).toFixed(2) + '% ' + (100 * q[1] / h).toFixed(2) + '%'; };
  console.log(file, [...selected, hover].filter(Boolean).map((id) => id + ' @ ' + pct(id)).join(' | '));
};
// inline post: untouched wedge, the opening pair marked. Square box, renderer's default pose.
folded('today-wedge-fresh.svg', { w: 520, selected: ['g4_3', 'g2_1'], title: 'Today\'s sheet folded in eighths, first snip marked' });
// inline post, Monday (fixed fold): the same opening pair on an oat sheet.
folded('monday-wedge-fresh.svg', { base: { ...TODAY, sheetColour: 'oat', seed: 38 }, w: 520, selected: ['g4_3', 'g2_1'], title: 'Monday\'s sheet folded in eighths, first snip marked' });
// play: portrait box, so the wedge stands on its tip (the round folds' pose) and fills the phone.
// One snip made, first tap of the second placed, preview to the candidate point.
const tipDown = -Math.PI / 2 - Math.PI / 8;
folded('today-wedge-play.svg', { w: 780, h: 1096, snips: [TRI[0]], selected: ['g2_1'], hover: 'g4_1', pad: 0.05, rotation: tipDown, title: 'Folded wedge with one slit and a snip being placed' });
// gallery gate: the same sheet, still folded, nothing given away
folded('today-wedge-plain.svg', { w: 240, pad: 0.1, ghosts: false, title: 'A folded sheet' });

// Identity rule: a covered lamp is an ink ring. The renderer paints a warm bloom
// through the paper; the hollow ink ring is added on top so the state is a shape.
const ring = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
const flat = (file, size, snips, extra = {}, title = 'Flake') => {
  const scene = buildFlakeScene({ ...TODAY, snips, state: 'unfolded', width: size, height: size, board: false, ...extra });
  const lamps = extra.lamps || TODAY.lamps;
  scene.evaluation.lamps.forEach((l, i) => {
    if (l.lit) return;
    const [x, y] = scene.view.toPx(lamps[i]), r = scene.view.scale * 0.062;
    scene.nodes.push({ t: 'path', d: ring(x, y, r), stroke: '#1B2330', w: r * 0.42 });
  });
  const pct = (p) => scene.view.toPx(p).map((v) => (100 * v / size).toFixed(1) + '%').join(' ');
  if (file === 'today-check.svg') console.log('check: dropped pin @', pct(TODAY.pins[0]), '| covered lamp @', pct(TODAY.lamps[4]));
  return write(file, scene, title);
};
// uncut and unfolded, so no creases: showing them would give away which fold the lamps suit.
flat('today-sheet.svg', 680, [], { creases: false }, 'Today\'s sheet, uncut: five lamps under it, four pins through it');
flat('today-mini.svg', 220, [TRI[0]], { padding: 10 }, 'The sheet so far, unfolded');
flat('today-check.svg', 720, [...TRI, GREEDY], { padding: 720 * 0.085 }, 'Sheet 1 unfolded: four lamps lit, one covered, one pin dropped');
flat('today-final.svg', 720, FINAL, {}, 'The finished flake');

// leave your trap: same cuts, three samplings of lamps and pins
const finalFlake = unfold(TODAY.fold, applySnips(TODAY.fold, FINAL));
[[3, 4, 5], [5, 3, 9], [4, 4, 23]].forEach(([lamps, pins, seed], i) => {
  const g = placeGoals(finalFlake, lamps, pins, seed);
  const ev = evaluate(finalFlake, g.lamps, g.pins);
  console.log('trap', i + 1, g.lamps.length, 'lamps', g.pins.length, 'pins', 'solved', ev.solved);
  flat(`trap-${i + 1}.svg`, 300, FINAL, { lamps: g.lamps, pins: g.pins, padding: 14 }, `Your flake as puzzle ${i + 1}`);
});

/* ---- community flakes: the 14 fixture designs on the weekday's sheet ------ */
const thumb = (key, sheet) => {
  const f = byKey[key];
  const file = `f-${key}-${sheet}.svg`;
  write(file, buildFlakeScene({ fold: f.fold, snips: f.snips, lamps: f.lamps, pins: f.pins, seed: f.seed, sheetColour: sheet, state: 'unfolded', width: 240, height: 240, board: false, padding: 12 }), `${sheet} ${key}`);
  return file;
};
const WINDOW = [
  ['oat', ['rosette', 'lantern', 'daisy', 'kite', 'star']],
  ['marigold', ['star', 'gear', 'window', 'trefoil', 'sunburst']],
  ['poppy', ['mask', 'compass', 'scallop', 'lantern', 'fern', 'star']],
  ['sage', ['fern', 'trefoil', 'scallop', 'gear', 'lantern', 'window', 'compass', 'mask', 'kite', 'star']],
  ['sky', ['kite', 'rosette', 'tile', 'mask']],
  ['blush', ['sunburst', 'star', 'daisy', 'window']],
];
let count = 0;
for (const [sheet, keys] of WINDOW) for (const k of keys) { thumb(k, sheet); count++; }
console.log(count, 'community flakes written');
