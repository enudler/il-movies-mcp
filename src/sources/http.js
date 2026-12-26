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

/** Rows of every cinema that answers; each that fails goes to `skip`. Throws the first error when none answers. */
export async function perCinema(cinemas, load, skip) {
  const results = await Promise.allSettled(cinemas.map((c) => load(c)));
  if (results.length && results.every((r) => r.status === "rejected")) throw results[0].reason;
  return results.flatMap((r, i) => {
    if (r.status === "fulfilled") return r.value;
    skip?.(cinemas[i].name, String(r.reason?.message ?? r.reason));
    return [];
  });
}

const MAX_BYTES = 5 * 1024 * 1024;

/** The body as bytes; an answer larger than any real feed page is refused instead of read into memory. */
export async function get(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  const host = new URL(url).host;
  if (!res.ok) throw new Error(`${host} answered ${res.status}`);
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error(`${host} sent more than ${MAX_BYTES / 1024 / 1024} MB`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// Showtimes change slowly and one question can need dozens of feed pages, so each is kept for a few minutes.
export const FEED_TTL_MS = 5 * 60_000;
export const getJson = (url, ttlMs = FEED_TTL_MS) => cached(url, ttlMs, async () => JSON.parse(await get(url)));

/** A link from a feed is passed on only when it is https on one of the named hosts, and in its normalised form. */
export function linkOn(url, ...hosts) {
  try {
    const { protocol, hostname, username, password, href } = new URL(url);
    const known = hosts.some((h) => hostname === h || hostname.endsWith(`.${h}`));
    return protocol === "https:" && known && !username && !password ? href : undefined;
  } catch {
    return undefined;
  }
}
