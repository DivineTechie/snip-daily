/** The cut-paper icons from assets/icons, inlined unchanged so they take currentColor. */
const files = import.meta.glob('../../../assets/icons/*.svg', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

const ICONS: Record<string, string> = {};
for (const [path, svg] of Object.entries(files)) {
  const name = path.slice(path.lastIndexOf('/') + 1, -4);
  ICONS[name] = svg;
}

export type IconName =
  | 'back' | 'calendar' | 'check' | 'close' | 'comment' | 'expand' | 'flair-maker' | 'flair-solver'
  | 'fold-eighth' | 'fold-half' | 'fold-quarter' | 'fold-sixth' | 'fold-twelfth'
  | 'fresh-sheet' | 'gallery' | 'info' | 'lamp-dim' | 'lamp-ghost' | 'lamp-lit' | 'one-more' | 'par-mark'
  | 'pin-dropped' | 'pin-ghost' | 'pin-holding' | 'replay' | 'report' | 'scissors'
  | 'sheet-stack-1' | 'sheet-stack-2' | 'sheet-stack-3' | 'snip-mark' | 'sound-off' | 'sound-on'
  | 'next' | 'streak' | 'unfold' | 'window';

const inner = new Map<string, string>();

/**
 * The icon as an inline SVG string with class "icon" (plus any extra classes).
 * Same treatment as assets/screens/build-screens.mjs: the title is dropped and the
 * icon is hidden from assistive tech, because the control it sits in carries the label.
 */
export function iconSvg(name: IconName, extra = ''): string {
  if (!inner.has(name)) {
    const svg = ICONS[name] ?? '';
    inner.set(name, svg.replace(/<title>.*?<\/title>/s, '').replace(/<svg[^>]*>/, '').replace('</svg>', '').replace(/\s*\n\s*/g, '').trim());
  }
  return `<svg class="icon${extra ? ' ' + extra : ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${inner.get(name)}</svg>`;
}
