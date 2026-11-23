/**
 * The small slice of Redis the game uses, as an interface, so the same record
 * keeping runs on Reddit (redis-store.ts) and in the local harness and tests
 * (the in-memory store below). Devvit's Redis has hashes, sorted sets and
 * bitfields; no lists, no plain sets, no key listing. Nothing here needs more.
 */
export interface Store {
  hGet(key: string, field: string): Promise<string | undefined>;
  hSet(key: string, fields: Record<string, string>): Promise<void>;
  /** Sets the field only if it is absent. True when this call set it. */
  hSetNX(key: string, field: string, value: string): Promise<boolean>;
  hGetAll(key: string): Promise<Record<string, string>>;
  hIncrBy(key: string, field: string, by: number): Promise<number>;
  hDel(key: string, fields: string[]): Promise<void>;
  zAdd(key: string, member: string, score: number): Promise<void>;
  /** 0-based position, lowest score first. */
  zRank(key: string, member: string): Promise<number | undefined>;
  zCard(key: string): Promise<number>;
  /** The `count` lowest-scoring members, lowest first. */
  zLowest(key: string, count: number): Promise<{ member: string; score: number }[]>;
  zRem(key: string, members: string[]): Promise<void>;
  /** Sets one bit of a bitfield. */
  setBit(key: string, offset: number): Promise<void>;
  getBit(key: string, offset: number): Promise<boolean>;
  expire(key: string, seconds: number): Promise<void>;
}

/** For the local harness and tests. Not durable, not shared between processes. */
export function memoryStore(): Store & { dump(): Record<string, unknown> } {
  const hashes = new Map<string, Map<string, string>>();
  const zsets = new Map<string, Map<string, number>>();
  const bits = new Map<string, Set<number>>();
  const hash = (k: string) => hashes.get(k) ?? hashes.set(k, new Map()).get(k)!;
  const zset = (k: string) => zsets.get(k) ?? zsets.set(k, new Map()).get(k)!;
  const sorted = (k: string) => [...(zsets.get(k) ?? [])].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1));
  return {
    async hGet(k, f) { return hashes.get(k)?.get(f); },
    async hSet(k, fields) { for (const [f, v] of Object.entries(fields)) hash(k).set(f, v); },
    async hSetNX(k, f, v) { if (hash(k).has(f)) return false; hash(k).set(f, v); return true; },
    async hGetAll(k) { return Object.fromEntries(hashes.get(k) ?? []); },
    async hIncrBy(k, f, by) { const n = Number(hash(k).get(f) ?? 0) + by; hash(k).set(f, String(n)); return n; },
    async hDel(k, fields) { for (const f of fields) hashes.get(k)?.delete(f); },
    async zAdd(k, member, score) { zset(k).set(member, score); },
    async zRank(k, member) { const i = sorted(k).findIndex((e) => e[0] === member); return i < 0 ? undefined : i; },
    async zCard(k) { return zsets.get(k)?.size ?? 0; },
    async zLowest(k, count) { return sorted(k).slice(0, count).map(([member, score]) => ({ member, score })); },
    async zRem(k, members) { for (const m of members) zsets.get(k)?.delete(m); },
    async setBit(k, offset) { (bits.get(k) ?? bits.set(k, new Set()).get(k)!).add(offset); },
    async getBit(k, offset) { return bits.get(k)?.has(offset) ?? false; },
    async expire() { /* nothing ages in memory */ },
    dump() {
      return {
        hashes: Object.fromEntries([...hashes].map(([k, v]) => [k, Object.fromEntries(v)])),
        zsets: Object.fromEntries([...zsets].map(([k, v]) => [k, Object.fromEntries(v)])),
      };
    },
  };
}
