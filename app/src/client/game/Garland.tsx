/**
 * A cut-paper garland for festive days: paper shapes on a thread, in the sheet colours,
 * each with the kit's contact shadow. Drawn here in code, like everything else.
 * It is decoration only: it never takes a tap and is hidden from assistive tech.
 */
import type { Motif, Theme } from '../../shared/themes.ts';

type P = [number, number];
const rot = ([x, y]: P, a: number): P => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
const poly = (pts: P[]) => 'M' + pts.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join('L') + 'Z';

const HEART: P[] = [[0, -4.5], [3.2, -8.5], [7.5, -8], [9.5, -4], [8, 0.5], [0, 9.5], [-8, 0.5], [-9.5, -4], [-7.5, -8], [-3.2, -8.5]];

/** Shapes about 20 units across, centred on 0,0. */
export const SHAPES: Record<Motif, string> = {
  // a maple leaf, cut with straight snips like everything else in the game
  leaf: poly([[0, -10], [2, -5], [6, -7.5], [5, -2], [10, -1.5], [6.2, 2], [7.5, 6.5], [1.6, 4.2], [0.8, 10], [-0.8, 10], [-1.6, 4.2], [-7.5, 6.5], [-6.2, 2], [-10, -1.5], [-5, -2], [-6, -7.5], [-2, -5]]),
  star: poly(Array.from({ length: 10 }, (_, i): P => rot([0, i % 2 ? -4.2 : -10], (i * Math.PI) / 5))),
  // a heart with straight sides, the way it comes off a folded sheet
  heart: poly(HEART),
  // three small hearts meeting at their points, and a stem
  shamrock: [0, 1, 2].map((k) => poly(HEART.map(([x, y]): P => rot([x * 0.52, (y - 9.5) * 0.52], (k * 2 * Math.PI) / 3)))).join('')
    + poly([[-0.7, 0], [0.7, 0], [2.6, 9.6], [1.3, 10]]),
  // five petals round a centre
  blossom: Array.from({ length: 5 }, (_, k) => poly(([[0, -1.5], [2.8, -5.5], [0, -10], [-2.8, -5.5]] as P[]).map((q) => rot(q, (k * 2 * Math.PI) / 5)))).join('')
    + poly(Array.from({ length: 6 }, (_, i): P => rot([0, -2.4], (i * Math.PI) / 3))),
  // a pumpkin: ribbed body and a stem
  pumpkin: poly([[-1.2, -6.5], [-0.6, -10], [1.6, -10], [1.4, -6.5], [5, -7], [8.5, -5], [10, -0.5], [9, 4.5], [6, 7.5], [2, 8.5], [-2, 8.5], [-6, 7.5], [-9, 4.5], [-10, -0.5], [-8.5, -5], [-5, -7]]),
  // a paper lantern: a cap, a body cut with straight snips, and a tassel point
  lantern: poly([[-3, -10], [3, -10], [3, -8], [6.5, -6], [7.5, 4], [4, 7.5], [0.8, 7.5], [0, 10], [-0.8, 7.5], [-4, 7.5], [-7.5, 4], [-6.5, -6], [-3, -8]]),
  // six arms, each with a pair of side cuts: what a sheet folded in twelfths unfolds into
  snowflake: Array.from({ length: 6 }, (_, k) => {
    const a = (k * Math.PI) / 3;
    const arm: P[] = [[-1.1, 0], [1.1, 0], [1.1, -10], [-1.1, -10]];
    const branch = (side: 1 | -1): P[] => [[0, -5.2], [0, -6.8], [side * 3.6, -9.6], [side * 4.4, -8.4]];
    return [poly(arm.map((q) => rot(q, a))), poly(branch(1).map((q) => rot(q, a))), poly(branch(-1).map((q) => rot(q, a)))].join('');
  }).join('') + poly(Array.from({ length: 6 }, (_, i): P => rot([0, -2.6], (i * Math.PI) / 3))),
};

/** Nine shapes; the narrow screens show fewer (see .garland in styles.css). */
const COUNT = 9;

export function Garland({ theme, className = '' }: { theme: Theme; className?: string }) {
  return (
    <div className={`garland ${className}`} aria-hidden="true">
      <svg className="garland__thread" viewBox="0 0 100 10" preserveAspectRatio="none">
        <path d="M0 2 Q25 9 50 5 Q75 1 100 7" fill="none" />
      </svg>
      <div className="garland__row">
        {Array.from({ length: COUNT }, (_, i) => {
          const colour = theme.garland[i % theme.garland.length]!;
          const tilt = ((i * 37) % 21) - 10;          // a little crooked, the way hand-hung paper is
          const drop = 4 + ((i * 53) % 7);              // and not all at one height
          return (
            <svg key={i} className="garland__item" viewBox="-12 -12 24 34" style={{ ['--drop' as string]: `${drop}px` }}>
              <line x1="0" y1="-12" x2="0" y2={-10 + drop * 0.4} className="garland__string" />
              <g transform={`translate(0 ${drop * 0.6}) rotate(${tilt})`}>
                <path d={SHAPES[theme.motif]} style={{ fill: `var(--sheet-${colour})` }} />
              </g>
            </svg>
          );
        })}
      </div>
    </div>
  );
}
