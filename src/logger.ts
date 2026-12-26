// Structured JSON logging to stdout. Request logs carry ids and timings,
// never tokens, passwords or request bodies.

export type LogLevel = "info" | "warn" | "error";

export function log(level: LogLevel, event: string, fields: Record<string, unknown> = {}): void {
  if (process.env.STACKPROOF_QUIET === "1") return;
  const line = JSON.stringify({
    time: new Date().toISOString(),
    level,
    event,
    ...fields,
  });
  if (level === "error") {
    process.stderr.write(`${line}\n`);
  } else {
    process.stdout.write(`${line}\n`);
  }
}

export function logRequest(fields: {
  requestId: string;
  method: string;
  path: string;
  status: number;
  durationMs: number;
}): void {
  log("info", "request", { ...fields });
}

export function logError(requestId: string, error: unknown): void {
  const message = error instanceof Error ? error.message : "unknown error";
  log("error", "request_failed", { requestId, message });
}
