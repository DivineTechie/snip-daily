#!/usr/bin/env node
/**
 * SNIP solver — festive.mjs
 * Festive sheets: the par answer IS the day's motif. For each festive date, search cut sets on
 * the day's fold whose unfolded holes read as the motif (motif.mjs), then build the puzzle around
 * that cut set exactly as the daily generator does (lamps in its holes, guard pins until the cut
 * count is the proven minimum). Of the candidates, keep the one with the fewest distinct snip sets
 * at par, so the answer a player finds is most likely the motif itself.
 *
 *   node solver/festive.mjs            -> solver/out/festive.json
 *   node solver/festive.mjs --only 2026-12-25
 *
 * Festive days are gentler than their weekday: fixed fold, ghost markers on, and more lamps.
 * Par stays inside the weekday's range, so the week still peaks on Saturday.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getFold, unfold, applySnips } from '../assets/materials/flake-geometry.js';
import { RAMP, makeDesign, makePuzzle } from './generate.mjs';
import { rng } from './kit.mjs';
import { scoreMotif } from './motif.mjs';

/** Lamps per motif: a ring of lights wants many, a star fewer. */
const LAMPS = { lights: [6, 10], snowflake: [5, 10], star: [3, 6], burst: [5, 10], trefoil: [3, 6], blossom: [4, 8], heart: [2, 4], leaf: [2, 4], face: [3, 5] };
const PROOF_MS = { mon: 4000, tue: 4000, wed: 6000, thu: 10000, fri: 15000, sat: 20000, sun: 6000 };

/** The festive calendar this file builds for. Dates already played are never rebuilt. */
export const FESTIVE_PLAN = [
  // Winter Lights: eight days, folds that can be cut right in the feed
  { date: '2026-12-09', weekday: 'wed', theme: 'winter-lights', motif: 'lights', fold: 'sixth', k: [4] },
  { date: '2026-12-10', weekday: 'thu', theme: 'winter-lights', motif: 'lights', fold: 'eighth', k: [4] },
  { date: '2026-12-11', weekday: 'fri', theme: 'winter-lights', motif: 'lights', fold: 'sixth', k: [4, 5] },
  { date: '2026-12-12', weekday: 'sat', theme: 'winter-lights', motif: 'lights', fold: 'eighth', k: [5, 6] },
  { date: '2026-12-13', weekday: 'sun', theme: 'winter-lights', motif: 'lights', fold: 'sixth', k: [3, 4] },
  { date: '2026-12-14', weekday: 'mon', theme: 'winter-lights', motif: 'lights', fold: 'eighth', k: [3] },
  { date: '2026-12-15', weekday: 'tue', theme: 'winter-lights', motif: 'lights', fold: 'sixth', k: [3] },
  { date: '2026-12-16', weekday: 'wed', theme: 'winter-lights', motif: 'lights', fold: 'eighth', k: [3, 4] },
  // the year's end: twelfths, which unfold into stars and snowflakes
  { date: '2026-12-24', weekday: 'thu', theme: 'christmas-eve', motif: 'star', fold: 'twelfth', k: [4] },
  { date: '2026-12-25', weekday: 'fri', theme: 'christmas', motif: 'snowflake', fold: 'twelfth', k: [5] },
  { date: '2026-12-31', weekday: 'thu', theme: 'new-years-eve', motif: 'star', fold: 'twelfth', k: [4] },
  { date: '2027-01-01', weekday: 'fri', theme: 'new-year', motif: 'star', fold: 'twelfth', k: [5] },
  // the year's US celebrations (days of remembrance are left plain on purpose; no leaf the solver
  // could prove read as one, so Thanksgiving keeps its dressing on an ordinary sheet)
  { date: '2027-02-14', weekday: 'sun', theme: 'valentines', motif: 'heart', fold: 'half', k: [3, 4, 5] },
  { date: '2027-03-17', weekday: 'wed', theme: 'st-patricks', motif: 'trefoil', fold: 'sixth', k: [3, 4] },
  { date: '2027-03-28', weekday: 'sun', theme: 'easter', motif: 'blossom', fold: 'eighth', k: [4] },
  { date: '2027-05-09', weekday: 'sun', theme: 'mothers-day', motif: 'blossom', fold: 'eighth', k: [4] },
  { date: '2027-06-20', weekday: 'sun', theme: 'fathers-day', motif: 'star', fold: 'twelfth', k: [4] },
  { date: '2027-07-04', weekday: 'sun', theme: 'independence-day', motif: 'burst', fold: 'twelfth', k: [4] },
  { date: '2027-10-31', weekday: 'sun', theme: 'halloween', motif: 'face', fold: 'half', k: [5] },
];

const keyOf = (snips) => snips.map((x) => x.slice().sort().join('-')).sort().join('|');

/** Cut sets on a fold that read as the motif, best first. */
function motifDesigns(day, used, tries = 12000) {
  const fold = getFold(day.fold), seen = new Set(), out = [];
  for (let s = 1; s <= tries; s++) {
    const k = day.k[s % day.k.length];
    let d = null;
    try { d = makeDesign(fold, k, rng(s * 7919 + k)); } catch { continue; }
    if (!d) continue;
    const key = keyOf(d.snips);
    if (seen.has(key) || used.has(key)) continue;
    seen.add(key);
    const score = scoreMotif(day.motif, d.flake);
    if (score > 0) out.push({ d, score, key });
  }
  return out.sort((a, b) => b.score - a.score);
}

function ruleOf(day) {
  const base = RAMP[day.weekday === 'sun' ? 'wed' : day.weekday];
  const [minLamps, maxLamps] = LAMPS[day.motif];
  return { ...base, k: day.k, ghosts: true, tight: false, fixed: true, minLamps, maxLamps };
}

export function buildFestive(day, used = new Set(), { quiet = false, want = 5, maxMs = 300000 } = {}) {
  const t0 = performance.now();
  const designs = motifDesigns(day, used);
  const rule = ruleOf(day), found = [];
  for (const [i, c] of designs.entries()) {
    if (found.length >= want || performance.now() - t0 > maxMs) break;
    for (let attempt = 0; attempt < 3 && found.length < want; attempt++) {
      let pz = null;
      try { pz = makePuzzle(day.weekday, 1000 + i * 31 + attempt, { ramp: rule, design: c.d, fold: day.fold, sheet: getFold(day.fold).sheet, proofMs: PROOF_MS[day.weekday], budgetMs: PROOF_MS[day.weekday] * 4 }); } catch (err) { if (!quiet) console.error('  ', err.message); }
      if (!pz) continue;
      // the shipped answer must still read as the motif
      const flake = unfold(pz.solution.fold, applySnips(pz.solution.fold, pz.solution.snips));
      if (scoreMotif(day.motif, flake) <= 0) continue;
      found.push({ pz, score: c.score, key: c.key });
      break;
    }
  }
  if (!found.length) return null;
  found.sort((a, b) => a.pz.features.solutionSetsAtPar - b.pz.features.solutionSetsAtPar || b.score - a.score);
  const pick = found[0];
  used.add(pick.key);
  const pz = pick.pz;
  if (!quiet) console.log(`${day.date} ${day.weekday} ${day.theme.padEnd(14)} ${day.motif.padEnd(9)} ${day.fold.padEnd(7)} par ${pz.par} lamps ${pz.lamps.length} pins ${pz.pins.length} ways ${pz.features.solutionSetsAtPar} (${found.length} cand, ${designs.length} designs, ${((performance.now() - t0) / 1000).toFixed(0)}s)`);
  return { id: `f-${day.date}`, date: day.date, theme: day.theme, motif: day.motif, ...pz };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const here = dirname(fileURLToPath(import.meta.url));
  const path = join(here, 'out', 'festive.json');
  const i = process.argv.indexOf('--only'), only = i < 0 ? null : process.argv[i + 1];
  const have = new Map(existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')).map((p) => [p.date, p]) : []);
  const used = new Set([...have.values()].map((p) => keyOf(p.solution.snips)));
  for (const day of FESTIVE_PLAN) {
    if (only ? day.date !== only : have.has(day.date)) continue;
    if (only && have.has(day.date)) used.delete(keyOf(have.get(day.date).solution.snips));
    const pz = buildFestive(day, used);
    if (!pz) { console.log(`${day.date}: no festive sheet found`); continue; }
    have.set(day.date, pz);
  }
  const list = FESTIVE_PLAN.map((d) => have.get(d.date)).filter(Boolean);
  writeFileSync(path, JSON.stringify(list, null, 1) + '\n');
  console.log(`wrote ${list.length} of ${FESTIVE_PLAN.length} festive sheets to solver/out/festive.json`);
}
