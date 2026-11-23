#!/usr/bin/env node
/**
 * SNIP screens: build-screens.mjs
 * Assembles the screen HTML from ./_src. It only does three substitutions, so the
 * output stays plain, standalone HTML that opens from disk:
 *
 *   {{head Title}}          the shared <head> (./_src/_head.html)
 *   {{ic name [classes]}}   the icon ../icons/name.svg, inlined as-is. Inline because
 *                           file:// blocks CSS masks and external <use>, and <img>
 *                           cannot take currentColor.
 *   {{post W note}}         the inline post (choose-a-fold day) at container width W (01 only)
 *   {{postwedge W note}}    the inline post on a fixed-fold day, folded wedge in the feed (01 only)
 *
 *   node build-art.mjs && node build-screens.mjs
 */
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, '_src');
const read = (f) => readFileSync(join(src, f), 'utf8');
const head = read('_head.html').trim();
const post = read('_post.html').replace(/\n$/, '');
const postWedge = read('_post-wedge.html').replace(/\n$/, '');
const icons = new Map();
const icon = (name, cls) => {
  if (!icons.has(name)) {
    const svg = readFileSync(join(here, '..', 'icons', name + '.svg'), 'utf8');
    icons.set(name, svg.replace(/<title>.*?<\/title>/s, '').replace(/<svg[^>]*>/, '').replace('</svg>', '').replace(/\s*\n\s*/g, '').trim());
  }
  return `<svg class="icon${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${icons.get(name)}</svg>`;
};
const expand = (html) => html
  .replace(/\{\{head (.+?)\}\}/g, (_, t) => head.replace('{{title}}', t))
  .replace(/\{\{post (\d+) (.+?)\}\}/g, (_, w, what) => post.replaceAll('{{w}}', w).replace('{{what}}', what))
  .replace(/\{\{postwedge (\d+) (.+?)\}\}/g, (_, w, what) => postWedge.replaceAll('{{w}}', w).replace('{{what}}', what))
  .replace(/\{\{ic ([a-z0-9-]+)(?: ([^}]+))?\}\}/g, (_, n, c) => icon(n, c));

for (const f of readdirSync(src).filter((f) => f.endsWith('.html') && !f.startsWith('_'))) {
  const out = expand(read(f));
  const left = out.match(/\{\{[^}]*\}\}/);
  if (left) throw new Error(`${f}: unexpanded ${left[0]}`);
  writeFileSync(join(here, f), out);
  console.log(f.padEnd(26), out.length, 'bytes');
}
