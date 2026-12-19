const cache = new Map();
export const clearCache = () => cache.clear();

/** Runs `load` once per key per `ttlMs`; callers in that time share the answer. A failure is not kept. */
export function cached(key, ttlMs, load) {
  const now = Date.now();
  for (const [k, hit] of cache) if (hit.until <= now) cache.delete(k);
  const hit = cache.get(key);
  if (hit) return hit.value;
  const value = load().catch((e) => {
    cache.delete(key);
    throw e;
  });
  cache.set(key, { until: now + ttlMs, value });
  return value;
}

export async function get(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return res;
}

// Showtimes change slowly and one question can need dozens of feed pages, so each is kept for a few minutes.
export const FEED_TTL_MS = 5 * 60_000;
export const getJson = (url, ttlMs = FEED_TTL_MS) => cached(url, ttlMs, async () => (await get(url)).json());

/** A link from a feed is passed on to the user only when it is https on one of the chain's own hosts. */
export function linkOn(url, ...hosts) {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "https:" && hosts.some((h) => hostname === h || hostname.endsWith(`.${h}`)) ? url : undefined;
  } catch {
    return undefined;
  }
}
