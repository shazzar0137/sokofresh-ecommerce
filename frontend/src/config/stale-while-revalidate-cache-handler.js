// @ts-check
/**
 * "use cache" handler that serves an entry until its `expire` time and has
 * Next.js refresh it in the background once its `revalidate` time has passed
 * (stale-while-revalidate). Fixes Phase 4 review PERF-1 (decision D-073).
 *
 * Next.js's built-in in-memory handler deliberately drops an entry at
 * `revalidate` in production, so after 30 s the next visitor waited for
 * Django (measured: 1.6 s behind a 1.5 s-slow backend). The Next.js docs
 * (cacheHandlers: "Past revalidate but within expire, the entry is served and
 * a fresh one is generated in the background"; "Return the entry with
 * revalidate: -1") allow a handler to serve until `expire`.
 *
 * This wraps the built-in handler instead of copying it (memory limit, LRU,
 * tags and streams stay Next.js's own code): an entry is stored with
 * `revalidate` raised to `expire`, so the built-in handler keeps it that long,
 * and handed back with `revalidate: -1` once its real revalidate time has
 * passed, which makes Next.js serve it and refresh it in the background.
 *
 * A failed refresh does not replace a good entry (integration review R-12,
 * PERF-3): the catalogue caches a failure for 1 s only (`cacheLife({ expire: 1 })`
 * in catalogue-api.ts), so an entry that short-lived is treated as a failure.
 * While the previous good entry is within its own `expire`, it is kept and
 * served, and the next background refresh is allowed after 1 s (the same pace
 * as the 1 s failure cache, so a down backend is not asked on every request).
 *
 * Imports an internal Next.js module (pinned version 16.4.6); the unit test
 * fails if a Next.js upgrade changes it.
 */
// Next.js loads cache handlers as CommonJS modules (cacheHandlers docs), so this file uses require().
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createDefaultCacheHandler } = require("next/dist/server/lib/cache-handlers/default");

const MAX_BYTES = 50 * 1024 * 1024; // the built-in handler's default size
const REAL_REVALIDATE = "sokofreshRevalidate";
/** Entries kept this briefly are failures (catalogue-api.ts caches a failure for 1 s). */
const FAILURE_MAX_EXPIRE_SECONDS = 5;
const RETRY_AFTER_FAILURE_MS = 1000;

/** @param {number} [maxBytes] @param {() => number} [now] */
function createStaleWhileRevalidateHandler(maxBytes = MAX_BYTES, now = () => performance.timeOrigin + performance.now()) {
  const inner = createDefaultCacheHandler(maxBytes);
  /** @type {Map<string, number>} when a refresh last failed while a good entry was kept */
  const failedAt = new Map();
  return {
    ...inner,
    /** @param {string} cacheKey @param {string[]} softTags */
    async get(cacheKey, softTags) {
      const entry = await inner.get(cacheKey, softTags);
      if (!entry) return undefined;
      const { [REAL_REVALIDATE]: real, ...rest } = /** @type {any} */ (entry);
      const revalidate = typeof real === "number" ? real : entry.revalidate;
      // A stale tag already set -1 (serve, then refresh); keep that. Right after a
      // failed refresh, wait a moment before trying again.
      const lastFailure = failedAt.get(cacheKey);
      const justFailed = lastFailure !== undefined && now() - lastFailure < RETRY_AFTER_FAILURE_MS;
      const due = entry.revalidate < 0 || (!justFailed && now() > entry.timestamp + revalidate * 1000);
      return { ...rest, revalidate: due ? -1 : revalidate };
    },
    /** @param {string} cacheKey @param {Promise<any>} pendingEntry */
    async set(cacheKey, pendingEntry) {
      // Read the current entry first: the built-in get() waits for a set() in
      // progress on the same key, so it can't be read from inside one.
      const previous = await inner.get(cacheKey, []);
      return inner.set(
        cacheKey,
        pendingEntry.then((entry) => {
          const failed = entry.expire > 0 && entry.expire <= FAILURE_MAX_EXPIRE_SECONDS;
          const previousGood =
            previous && previous.revalidate >= 0 && previous.expire > FAILURE_MAX_EXPIRE_SECONDS && now() < previous.timestamp + previous.expire * 1000;
          if (failed && previousGood) {
            failedAt.set(cacheKey, now());
            return previous; // stored as it was: same value, timestamp and times
          }
          failedAt.delete(cacheKey);
          return { ...entry, [REAL_REVALIDATE]: entry.revalidate, revalidate: Math.max(entry.revalidate, entry.expire) };
        }),
      );
    },
  };
}

module.exports = createStaleWhileRevalidateHandler();
module.exports.createStaleWhileRevalidateHandler = createStaleWhileRevalidateHandler;
