/**
 * Простое ограничение частоты запросов в памяти процесса.
 *
 * На Vercel Serverless экземпляры не общаются памятью, поэтому лимит
 * действует «на экземпляр». Для строгого глобального лимита нужен Redis
 * (Upstash и т.п.) — это опциональное улучшение, не требующее платного
 * тарифа для запуска.
 */

const buckets = new Map();
const MAX_TRACKED_KEYS = 5000;

export function resetRateLimiter() {
  buckets.clear();
}

/**
 * @param {string} key
 * @param {{limit?: number, windowMs?: number, now?: number}} options
 */
export function checkRateLimit(key, { limit = 30, windowMs = 60000, now = Date.now() } = {}) {
  const id = String(key || "anonymous");
  let bucket = buckets.get(id);

  if (!bucket || now - bucket.start >= windowMs) {
    bucket = { start: now, count: 0 };
    buckets.set(id, bucket);
  }

  bucket.count += 1;

  if (buckets.size > MAX_TRACKED_KEYS) {
    for (const [id, value] of buckets) {
      if (now - value.start >= windowMs) buckets.delete(id);
    }
  }

  return {
    allowed: bucket.count <= limit,
    remaining: Math.max(0, limit - bucket.count),
    retryAfterSec: Math.max(1, Math.ceil((bucket.start + windowMs - now) / 1000))
  };
}

export default checkRateLimit;
