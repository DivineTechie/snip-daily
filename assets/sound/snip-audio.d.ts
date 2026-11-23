/** Types for snip-audio.js. The JS file is the source of truth; keep this in step with it. */

export type CueOptions = { when?: number; gain?: number };
export type AudioState = {
  ready: boolean; contextState: string; muted: boolean; volume: number; reduced: boolean; visible: boolean; key: number;
};

export type AudioEngine = {
  init(): boolean;
  unlockOn(target?: EventTarget): () => void;
  setMuted(muted: boolean): void;
  toggleMuted(): boolean;
  setMasterVolume(v: number): void;
  setVisible(v: boolean): void;
  observeVisibility(element: Element, o?: { threshold?: number }): () => void;
  setReducedSound(r: boolean): void;
  setKey(semitones: number): void;
  getState(): AudioState;
  onChange(fn: () => void): () => void;
  dispose(): void;
  buzz(name: string): boolean;

  snip(layers?: number, o?: CueOptions): number;
  foldCrease(step?: number, o?: CueOptions): number;
  unfoldRustle(steps?: number, o?: CueOptions & { duration?: number }): number;
  offcutFlutter(o?: CueOptions): number;
  lampCatch(index: number, total: number, o?: CueOptions & { perfect?: boolean }): number;
  perfectChord(o?: CueOptions): number;
  pinTick(o?: CueOptions): number;
  pinDrop(o?: CueOptions): number;
  confetti(o?: CueOptions): number;
  freshSheet(o?: CueOptions): number;
  tap(second?: boolean, o?: CueOptions): number;
  parChime(o?: CueOptions): number;
  underParFlourish(o?: CueOptions): number;
  streakTick(count?: number, o?: CueOptions): number;
};

export const MAX_VOICES: number;
export const CUE_NAMES: string[];
export function createEngine(options?: Record<string, unknown>): AudioEngine;

declare const engine: AudioEngine;
export default engine;
