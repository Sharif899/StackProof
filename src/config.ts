// Configuration from environment with safe local defaults. No secret is
// required to run StackProof, which keeps the free tier story honest.

import type { AppConfig } from "./types.ts";

function readInt(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) return fallback;
  return value;
}

function readString(name: string, fallback: string): string {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  return raw.trim();
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const base: AppConfig = {
    host: readString("STACKPROOF_HOST", "127.0.0.1"),
    port: readInt("STACKPROOF_PORT", 4173, 0, 65535),
    databasePath: readString("STACKPROOF_DB", "stackproof.db"),
    sessionTtlHours: readInt("STACKPROOF_SESSION_HOURS", 72, 1, 720),
    rateLimitPerMinute: readInt("STACKPROOF_RATE_LIMIT", 600, 10, 100000),
    authRateLimitPerMinute: readInt("STACKPROOF_AUTH_RATE_LIMIT", 30, 3, 10000),
    bodyLimitBytes: readInt("STACKPROOF_BODY_LIMIT", 262144, 1024, 5242880),
    corsOrigin: readString("STACKPROOF_CORS_ORIGIN", "http://127.0.0.1:4173"),
  };
  return { ...base, ...overrides };
}

export function describeConfig(config: AppConfig): Record<string, unknown> {
  return {
    host: config.host,
    port: config.port,
    databasePath: config.databasePath,
    sessionTtlHours: config.sessionTtlHours,
    rateLimitPerMinute: config.rateLimitPerMinute,
    authRateLimitPerMinute: config.authRateLimitPerMinute,
    bodyLimitBytes: config.bodyLimitBytes,
  };
}
