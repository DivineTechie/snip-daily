/** Earned badges, kept with the rest of a player's data (user:<id> → badges), so they expire with it. */
import { isBadge } from '../shared/badges.ts';
import type { BadgeId } from '../shared/badges.ts';
import type { Store } from './store.ts';

const KEEP = 30 * 86_400;
const key = (playerId: string) => `user:${playerId}`;

export async function badgesOf(store: Store, playerId: string): Promise<BadgeId[]> {
  const raw = (await store.hGet(key(playerId), 'badges')) ?? '';
  return raw.split(',').filter(isBadge);
}

/** Give these badges; returns the ones that are new. */
export async function award(store: Store, playerId: string, ids: BadgeId[]): Promise<BadgeId[]> {
  if (!ids.length) return [];
  const have = await badgesOf(store, playerId);
  const fresh = ids.filter((i) => !have.includes(i));
  if (!fresh.length) return [];
  await store.hSet(key(playerId), { badges: [...have, ...fresh].join(',') });
  await store.expire(key(playerId), KEEP);
  return fresh;
}

/** One more person stumped by this maker's flakes: Trapsetter at the first, Stumped ten at ten. */
export async function noteStumped(store: Store, makerId: string): Promise<void> {
  const n = await store.hIncrBy(key(makerId), 'stumped', 1);
  await award(store, makerId, n >= 10 ? ['trapsetter', 'stumped-10'] : ['trapsetter']);
}
