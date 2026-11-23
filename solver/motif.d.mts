/** Types for motif.mjs (TypeScript pairs a .mjs file with a .d.mts one). The .mjs file is the source of truth; keep this in step with it. */
import type { Flake } from '../assets/materials/flake-geometry.js';

/** How much an unfolded flake looks like a festive motif: higher is better, -1 means not this motif. */
export function scoreMotif(motif: string, flake: Flake): number;
export const MOTIFS: string[];
