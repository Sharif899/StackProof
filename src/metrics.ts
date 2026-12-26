// Process metrics kept in memory and exposed to admins. Counts are real
// counts from this process, labelled as such, never invented uptime claims.

export class Metrics {
  startedAt: string;
  requests: number;
  errors: number;
  byStatus: Map<number, number>;
  totalDurationMs: number;
  slowestMs: number;

  constructor() {
    this.startedAt = new Date().toISOString();
    this.requests = 0;
    this.errors = 0;
    this.byStatus = new Map();
    this.totalDurationMs = 0;
    this.slowestMs = 0;
  }

  record(status: number, durationMs: number): void {
    this.requests += 1;
    if (status >= 400) this.errors += 1;
    this.byStatus.set(status, (this.byStatus.get(status) ?? 0) + 1);
    this.totalDurationMs += durationMs;
    if (durationMs > this.slowestMs) this.slowestMs = durationMs;
  }

  snapshot(): Record<string, unknown> {
    const byStatus: Record<string, number> = {};
    for (const [status, count] of [...this.byStatus.entries()].sort((a, b) => a[0] - b[0])) {
      byStatus[String(status)] = count;
    }
    return {
      startedAt: this.startedAt,
      requests: this.requests,
      errors: this.errors,
      byStatus,
      averageDurationMs:
        this.requests === 0
          ? 0
          : Math.round((this.totalDurationMs / this.requests) * 100) / 100,
      slowestMs: Math.round(this.slowestMs * 100) / 100,
      memoryRssBytes: process.memoryUsage().rss,
      nodeVersion: process.version,
    };
  }
}
