/**
 * One door to the asset kit in ../../../assets. The game never redraws paper:
 * geometry, renderer, motion and sound are imported from there as they are.
 */
export * as geo from '../../../assets/materials/flake-geometry.js';
export * as paper from '../../../assets/materials/paper-render.js';
export { createMotion } from '../../../assets/motion/fold-anim.js';
export type { Motion, MotionScene } from '../../../assets/motion/fold-anim.js';
export { default as audio } from '../../../assets/sound/snip-audio.js';
export type { AudioEngine } from '../../../assets/sound/snip-audio.js';
