/**
 * In-memory sliding-window rate limits.
 *
 * Best effort: counts are per server instance and reset on restart. If the app
 * ever runs on several instances, move the counters to a shared store.
 */
const WINDOW_MS = 60_000;
const MAX_KEYS = 10_000;

/** Requests per minute per client, enforced in `src/proxy.ts`. */
export const REQUEST_LIMITS = {
  /** /api/v1/* and /api/mcp */
  api: 60,
  /** PDOK, NWB and NDW lookups; the address search calls these while typing. */
  geo: 180,
  /** BAG area queries: slow, and they load PDOK and OpenStreetMap. */
  bag: 20,
} as const;

/**
 * Simulations per minute, shared by REST and MCP. A simulation blocks the
 * server for a second or two, so there is also a cap for all clients together.
 * That cap still holds when a client fakes its IP address.
 */
export const SIMULATIONS_PER_CLIENT = 10;
export const SIMULATIONS_TOTAL = 20;

export const MAX_MCP_BATCH = 20;

// On globalThis: Next bundles routes separately, and REST and MCP must share counts.
const store = ((globalThis as { __rateLimitHits?: Map<string, number[]> }).__rateLimitHits ??=
  new Map<string, number[]>());

export function clientKey(headers: Headers): string {
  const ip = headers.get('x-forwarded-for')?.split(',')[0]?.trim() || headers.get('x-real-ip') || 'unknown';
  return ip.slice(0, 64);
}

function activeHits(key: string, now: number): number[] {
  return (store.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
}

function prune(now: number) {
  for (const [key, hits] of store) {
    if (now - (hits[hits.length - 1] ?? 0) >= WINDOW_MS) store.delete(key);
  }
  // Still full: drop the oldest keys, never everything, so a flood cannot reset all limits.
  for (const key of store.keys()) {
    if (store.size <= MAX_KEYS) break;
    if (key !== 'sim:all') store.delete(key);
  }
}

/**
 * Count one hit against every given limit. Returns 0 when allowed, otherwise
 * the seconds to wait. A refused hit is not counted.
 */
function hit(limits: Array<[key: string, max: number]>): number {
  const now = Date.now();
  const current = limits.map(([key, max]) => ({ key, max, hits: activeHits(key, now) }));
  const full = current.filter((c) => c.hits.length >= c.max);
  if (full.length > 0) {
    return Math.max(...full.map((c) => Math.ceil((c.hits[0] + WINDOW_MS - now) / 1000)), 1);
  }
  for (const c of current) store.set(c.key, [...c.hits, now]);
  if (store.size > MAX_KEYS) prune(now);
  return 0;
}

export function limitRequest(kind: keyof typeof REQUEST_LIMITS, client: string): number {
  return hit([[`${kind}:${client}`, REQUEST_LIMITS[kind]]]);
}

export function limitSimulation(client: string): number {
  return hit([
    [`sim:${client}`, SIMULATIONS_PER_CLIENT],
    ['sim:all', SIMULATIONS_TOTAL],
  ]);
}
