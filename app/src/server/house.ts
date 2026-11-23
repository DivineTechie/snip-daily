/**
 * Hand-made house puzzles. SERVER ONLY: they carry their answers.
 * MONDAY_01 opens the run as No. 1; the generated queue (queue.ts) supplies the rest.
 */
import type { Daily } from '../shared/types.ts';

/**
 * Monday, the tutorial. Eighth fold, fixed. The four lamps fold onto one spot on
 * the wedge's lower edge; one V-notch (two snips) lights all four.
 * Par 2, proven twice: by brute force over all 378 single snips (none solve it; 93 pairs do)
 * and by solver/par.mjs (lower bound 2).
 */
export const MONDAY_01: Daily = {
  puzzle: {
    id: 'house-mon-01',
    kind: 'daily',
    no: 1,
    date: '2026-11-16',
    weekday: 'mon',
    sheet: 'square',
    colour: 'oat',
    seed: 38,
    lamps: [[0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5]],
    pins: [[0, 0], [0.85, 0], [-0.85, 0], [0, 0.85], [0, -0.85]],
    folds: ['eighth'],
    fixedFold: 'eighth',
    ghosts: true,
    hints: [['g2_0', 'g3_1'], ['g3_1', 'g4_0']],
    guided: true,
    maker: 'house',
  },
  key: {
    par: 2,
    proven: true,
    parByFold: { eighth: 2 },
    solution: { fold: 'eighth', snips: [['g2_0', 'g3_1'], ['g3_1', 'g4_0']] },
  },
};

/**
 * The board the design mockups tell their story on. Used by the rule tests only:
 * its par is the mockup's figure and is NOT proven, and it is never served.
 */
export const THURSDAY_DEV: Daily = {
  puzzle: {
    id: 'dev-thu-41',
    kind: 'daily',
    no: 41,
    date: '2026-12-03',
    weekday: 'thu',
    sheet: 'square',
    colour: 'sage',
    seed: 41,
    lamps: [[-0.2778, -0.5556], [0.2778, 0.5556], [0.5556, -0.2778], [-0.5556, 0.2778], [0, 0]],
    pins: [[0.86, 0.6], [-0.103, 0.731], [0.317, -0.889], [-0.883, -0.289]],
    folds: ['half', 'quarter', 'eighth'],
    fixedFold: null,
    ghosts: true,
    hints: [],
    guided: false,
    maker: 'house',
  },
  key: {
    par: 4,
    proven: false,
    parByFold: { eighth: 4 },
    solution: { fold: 'eighth', snips: [['g4_3', 'g2_1'], ['g2_1', 'g4_1'], ['g4_1', 'g4_3'], ['g1_0', 'g1_1']] },
  },
};

