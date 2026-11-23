/** Types for flake-geometry.js. The JS file is the source of truth; keep this in step with it. */

export type Pt = [number, number];
export type PtLike = Pt | { x: number; y: number };
export type Ring = Pt[];
export type Poly = { outer: Ring; holes: Ring[] };
export type Matrix = [number, number, number, number, number, number];

export type FoldId = 'half' | 'quarter' | 'eighth' | 'sixth' | 'twelfth';
export type SheetShape = 'square' | 'round';
export type LatticeKind = 'tip' | 'fold' | 'rim' | 'corner' | 'interior';
export type LatticePoint = { id: string; x: number; y: number; kind: LatticeKind };

export type Crease = { a: Pt; b: Pt; angle: number; step: number; type: 'valley' | 'mountain' };
export type Sector = { index: number; mirrored: boolean; matrix: Matrix; angle0: number; angle1: number; stages: Matrix[] };
export type FoldStep = {
  index: number; angle: number; dir: Pt; normal: Pt; moves: number[];
  crease: { a: Pt; b: Pt }; layersBefore: number; layersAfter: number;
};

export type Fold = {
  id: FoldId; name: string; glyph: string; sheet: SheetShape;
  mirrors: number; layers: number; wedgeAngle: number; a0: number; a1: number;
  wedge: Ring; outline: Ring; sectors: Sector[]; steps: FoldStep[]; creases: Crease[];
  lattice: LatticePoint[]; latticeById: Map<string, LatticePoint>;
};
export type FoldRef = FoldId | Fold;

/** A snip: two lattice ids. Raw wedge points are accepted too (previews). */
export type SnipRef = readonly [string, string] | readonly [Pt, Pt] | { a: string | Pt; b: string | Pt };
export type SnipEffect = 'cut' | 'slit' | 'none' | 'invalid';

export type Wedge = {
  fold: FoldId;
  polys: Poly[];
  slits: [Pt, Pt][];
  offcuts: { snip: number; outer: Ring; holes: Ring[]; area: number }[];
  log: { snip: number; a: Pt | null; b: Pt | null; effect: SnipEffect; fell: number }[];
  area: number;
};

export type Flake = {
  fold: FoldId; sheet: SheetShape;
  polygons: Poly[]; slits: [Pt, Pt][]; creases: Crease[];
  pieces: number; connected: boolean; area: number;
};

/** lit: shining through an enclosed hole. An uncovered lamp in a notch or outside the outline has through 'open' and is not lit. */
export type LampResult = { x: number; y: number; lit: boolean; covered: boolean; margin: number; through: 'hole' | 'open' | null };
export type PinResult = { x: number; y: number; holding: boolean; covered: boolean; margin: number };
export type Evaluation = {
  lamps: LampResult[]; pins: PinResult[];
  connected: boolean; pieces: number; litCount: number; holdingCount: number; solved: boolean;
};

export const EPS: number;
export const TOL: number;
export const IDENTITY: Matrix;
export const DEFAULT_CLEARANCE: { lamp: number; pin: number };
export const FOLDS: Fold[];

export function compose(m: Matrix, n: Matrix): Matrix;
export function applyMatrix(m: Matrix, p: Pt): Pt;
export function ringArea(ring: Ring): number;
export function ringCentroid(ring: Ring): Pt;
export function pointInRing(p: Pt, ring: Ring): boolean;

export function getFold(ref: FoldRef | string): Fold;
export function lattice(ref: FoldRef): LatticePoint[];
export function nearestLatticePoint(ref: FoldRef, p: Pt): { point: LatticePoint; distance: number };
export function edgeKind(ref: FoldRef, a: Pt, b: Pt): 'fold' | 'rim' | 'cut';
export function mapToWedge(ref: FoldRef, point: PtLike): { x: number; y: number; sector: number; mirrored: boolean };
export function wedgeToSheet(ref: FoldRef, point: PtLike): Pt[];
export function stageMatrix(ref: FoldRef, sectorIndex: number, progress: number): { matrix: Matrix; lift: number; moving: boolean };

export function applySnips(ref: FoldRef, snips?: readonly SnipRef[]): Wedge;
export function unfold(ref: FoldRef, wedge: Wedge | Poly[]): Flake;
export function flakeContains(flake: Flake, point: PtLike): boolean;
export function flakeEdgeDistance(flake: Flake, point: PtLike): number;
export function evaluate(
  flake: Flake, lamps?: readonly PtLike[], pins?: readonly PtLike[],
  opts?: { lampClearance?: number; pinClearance?: number; /** Loose reading: an uncovered lamp counts as lit even in the open. The game does not use it. */ allowOpen?: boolean },
): Evaluation;
export function foldConflicts(
  ref: FoldRef, lamps?: readonly PtLike[], pins?: readonly PtLike[], tol?: number,
): { legal: boolean; conflicts: { lamp: number; pin: number }[]; stacks: { x: number; y: number; lamps: number[] }[] };
export function cutAndUnfold(
  ref: FoldRef, snips: readonly SnipRef[], lamps?: readonly PtLike[], pins?: readonly PtLike[],
  opts?: { lampClearance?: number; pinClearance?: number },
): { wedge: Wedge; flake: Flake; evaluation: Evaluation };
