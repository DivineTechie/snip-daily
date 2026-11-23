/** The Store interface on Devvit's Redis. Only imported by the Reddit server entry. */
import { redis } from '@devvit/web/server';
import type { Store } from './store.ts';

export const redisStore: Store = {
  hGet: (k, f) => redis.hGet(k, f),
  async hSet(k, fields) { await redis.hSet(k, fields); },
  async hSetNX(k, f, v) { return (await redis.hSetNX(k, f, v)) > 0; },
  hGetAll: (k) => redis.hGetAll(k),
  hIncrBy: (k, f, by) => redis.hIncrBy(k, f, by),
  async hDel(k, fields) { await redis.hDel(k, fields); },
  async zAdd(k, member, score) { await redis.zAdd(k, { member, score }); },
  zRank: (k, member) => redis.zRank(k, member),
  zCard: (k) => redis.zCard(k),
  zLowest: (k, count) => redis.zRange(k, 0, Math.max(0, count - 1), { by: 'rank' }),
  async zRem(k, members) { await redis.zRem(k, members); },
  async setBit(k, offset) { await redis.bitfield(k, 'set', 'u1', offset, 1); },
  async getBit(k, offset) { return ((await redis.bitfield(k, 'get', 'u1', offset))[0] ?? 0) === 1; },
  async expire(k, seconds) { await redis.expire(k, seconds); },
};
