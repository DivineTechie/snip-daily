/** Types for paper-render.js. The JS file is the source of truth; keep this in step with it. */
import type { Evaluation, Flake, Fold, FoldRef, LatticeKind, Pt, PtLike, SnipRef, Wedge } from './flake-geometry.js';

export type SheetColour = 'oat' | 'marigold' | 'poppy' | 'sage' | 'sky' | 'blush' | 'lilac';
export type SceneNode = { t: 'path' | 'group' | 'shadow' | 'texture'; [key: string]: unknown };

export type View = {
  cx: number; cy: number; scale: number; rotation: number;
  toPx(p: Pt): Pt;
  toSheet(q: Pt): Pt;
};

export type LatticeOption = boolean | { selected?: string[]; hover?: string | null };

export type FlakeSceneOptions = {
  fold: FoldRef;
  snips?: readonly SnipRef[];
  sheetColour?: SheetColour | string;
  lamps?: readonly PtLike[];
  pins?: readonly PtLike[];
  seed?: number;
  state?: 'folded' | 'unfolded';
  width?: number; height?: number; padding?: number; rotation?: number;
  view?: View;
  board?: boolean; grid?: number;
  creases?: boolean; creaseStrength?: number;
  texture?: boolean; shadow?: boolean;
  ghosts?: boolean;
  lattice?: LatticeOption;
  lampRadius?: number; pinRadius?: number;
  clearance?: { lampClearance?: number; pinClearance?: number };
  wedge?: Wedge; flake?: Flake;
};

export type FlakeScene = {
  nodes: SceneNode[]; view: View; width: number; height: number; fold: Fold; wedge: Wedge;
  state: 'folded' | 'unfolded';
  flake?: Flake; evaluation?: Evaluation;
  lattice?: { id: string; kind: LatticeKind; x: number; y: number }[];
  ghosts?: { lamps: { x: number; y: number; count: number }[]; pins: { x: number; y: number; count: number }[] };
};

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export const TOKENS: Readonly<Record<
  'board' | 'boardRaised' | 'ink' | 'label' | 'labelShade' | 'lampCore' | 'lampHalo' | 'pin' | 'accent' | 'brass' | 'ok' | 'warn', string>>;
export const SHEETS: Readonly<Record<SheetColour, string>>;
export const SIZES: Readonly<{ lamp: number; pin: number }>;
export const SVG_FILTER_DEFS: string;

export function sheetColour(ref?: string | null): string;
export function makeView(o: {
  width: number; height: number; points: Pt[]; padding?: number; rotation?: number; scale?: number; cx?: number; cy?: number;
}): View;

/** Pre-rendered 256-unit texture tile. In a browser this is an HTMLCanvasElement. */
export function makeTile(kind: 'paper' | 'board', seed?: number, res?: number): HTMLCanvasElement;

export function buildFlakeScene(opts: FlakeSceneOptions): FlakeScene;
export function paintScene(ctx: Ctx2D, nodes: SceneNode[]): void;
export function renderFlake(ctx: Ctx2D, opts: FlakeSceneOptions): FlakeScene;
export function sceneToSVG(
  nodes: SceneNode[], o?: { width?: number; height?: number; idPrefix?: string; title?: string; desc?: string; metadata?: string },
): string;
export function flakeSVG(opts: FlakeSceneOptions & { idPrefix?: string; title?: string; desc?: string }): string;
export function svgFilterDefs(o?: { prefix?: string; seed?: number }): string;

export function boardNodes(x: number, y: number, w: number, h: number, o?: { seed?: number; scale?: number; grid?: number }): SceneNode[];
export function lampNodes(x: number, y: number, r: number, state?: 'lit' | 'dim' | 'covered'): SceneNode[];
export function lampSpillNodes(x: number, y: number, r: number): SceneNode[];
export function pinNodes(x: number, y: number, r: number, state?: 'holding' | 'dropped' | 'ghost'): SceneNode[];
export function offcutNodes(ring: Pt[], o: { colour: string; seed?: number; unit?: number }): SceneNode[];
export function scissorsNodes(x: number, y: number, size: number, o?: { open?: number; angle?: number; shadow?: boolean }): SceneNode[];
export function latticeNodes(
  fold: FoldRef | { wedge: Pt[]; lattice: { id: string; x: number; y: number; kind: LatticeKind }[] },
  view: View, o?: { selected?: string[]; hover?: string | null },
): SceneNode[];
export function previewNodes(a: Pt, b: Pt): SceneNode[];
