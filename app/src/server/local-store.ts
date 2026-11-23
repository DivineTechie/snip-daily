/** The local harness's records: one in-memory store for as long as the dev server runs. */
import { memoryStore } from './store.ts';

export const localStore = memoryStore();
