/** Types for fold-anim.js. The JS file is the source of truth; keep this in step with it. */
import type { Evaluation, FoldId, Pt, PtLike } from '../materials/flake-geometry.js';
import type { LatticeOption } from '../materials/paper-render.js';

export type MotionScene = {
  fold: FoldId;
  snips: [string, string][];
  sheet: string;
  seed: number;
  lamps: PtLike[];
  pins: PtLike[];
  creases?: boolean;
  /** Pencil ghosts of lamps and pins on the folded wedge. Default true. */
  ghosts?: boolean;
  /** Pose of the folded wedge in radians. Leave out for the renderer's own pose. */
  wedgeRotation?: number;
};

export type Cue = { t: number; name: string; data: Record<string, unknown> };
export type Sequence = {
  name: string; duration: number; events: Cue[];
  marks: Record<string, unknown>;
  draw(ctx: CanvasRenderingContext2D, t: number): void;
  moving: ((t: number) => boolean) | null;
};

export type Timeline = {
  load(seq: Sequence): Timeline;
  seek(t: number): Timeline;
  play(): Promise<Sequence | null>;
  pause(): Timeline;
  on(type: string, fn: (payload: any) => void): () => void;
  readonly time: number;
  readonly duration: number;
  readonly playing: boolean;
  readonly sequence: Sequence | null;
  speed: number;
};

export type MotionOptions = {
  width?: number; height?: number; dpr?: number; maxDpr?: number;
  reducedMotion?: boolean;
  scene?: Partial<MotionScene>;
  motionScale?: number; minMotionScale?: number; motionPixels?: number;
  cacheSize?: number; scissorShadow?: boolean;
};

export type PlayOptions = { autoplay?: boolean };
export type LockOptions = { lock?: boolean; text?: string; note?: string; underPar?: boolean };

export type Motion = {
  timeline: Timeline;
  canvas: HTMLCanvasElement;
  width: number; height: number; dpr: number;
  reducedMotion: boolean;
  readonly scene: MotionScene;
  readonly motionScale: number;
  setScene(s: Partial<MotionScene>): Motion;
  prepare(): unknown;
  prepareIdle(): Promise<boolean>;
  sharpen(): Motion;
  evaluation(): Evaluation;
  fold(foldId?: FoldId | null, o?: PlayOptions): Sequence;
  unfold(foldId?: FoldId | null, snips?: [string, string][] | null, o?: PlayOptions & LockOptions & { tail?: boolean }): Sequence;
  snipCut(a: string | Pt, b: string | Pt, layers?: number, o?: PlayOptions & { lattice?: LatticeOption }): Sequence;
  lampsCatch(lamps?: PtLike[], o?: PlayOptions): Sequence;
  pinTick(i?: number, o?: PlayOptions): Sequence;
  pinDrop(i?: number, o?: PlayOptions): Sequence;
  pinsCheck(o?: PlayOptions): Sequence;
  confetti(o?: PlayOptions): Sequence;
  sheetIn(o?: PlayOptions): Sequence;
  scoreLock(o?: PlayOptions & LockOptions): Sequence;
  still(state?: 'unfolded' | 'folded', o?: { lattice?: LatticeOption }): Sequence;
  bindAudio(audio: unknown): () => void;
};

export const EASE: Record<string, (x: number) => number>;
export const TIMING: Record<string, number>;
export function bezier(x1: number, y1: number, x2: number, y2: number): (x: number) => number;
export function createMotion(canvas: HTMLCanvasElement, options?: MotionOptions): Motion;
export default createMotion;
