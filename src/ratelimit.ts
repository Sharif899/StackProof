// In memory token bucket rate limiting. Honest limit: one process holds the
// buckets, so a multi instance deployment needs a shared limiter. The README
// says so plainly instead of pretending otherwise.

export interface RateDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

interface Bucket {
  tokens: number;
  updatedAtMs: number;
}

export class RateLimiter {
  capacity: number;
  refillPerSecond: number;
  buckets: Map<string, Bucket>;

  constructor(limitPerMinute: number) {
    this.capacity = limitPerMinute;
    this.refillPerSecond = limitPerMinute / 60;
    this.buckets = new Map();
  }

  check(key: string, nowMs: number = Date.now()): RateDecision {
    if (this.buckets.size > 10000) this.prune(nowMs);
    const existing = this.buckets.get(key);
    if (!existing) {
      this.buckets.set(key, { tokens: this.capacity - 1, updatedAtMs: nowMs });
      return { allowed: true, remaining: this.capacity - 1, retryAfterSeconds: 0 };
    }
    const elapsedSeconds = Math.max(0, (nowMs - existing.updatedAtMs) / 1000);
    const refilled = Math.min(
      this.capacity,
      existing.tokens + elapsedSeconds * this.refillPerSecond,
    );
    if (refilled >= 1) {
      existing.tokens = refilled - 1;
      existing.updatedAtMs = nowMs;
      return {
        allowed: true,
        remaining: Math.floor(existing.tokens),
        retryAfterSeconds: 0,
      };
    }
    const missing = 1 - refilled;
    const retryAfterSeconds = Math.max(1, Math.ceil(missing / this.refillPerSecond));
    existing.tokens = refilled;
    existing.updatedAtMs = nowMs;
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }

  prune(nowMs: number = Date.now()): number {
    let removed = 0;
    for (const [key, bucket] of this.buckets.entries()) {
      if (nowMs - bucket.updatedAtMs > 10 * 60 * 1000) {
        this.buckets.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  get size(): number {
    return this.buckets.size;
  }
}
