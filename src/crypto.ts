// Cryptography from Node builtins only. Passwords use scrypt with a per user
// salt. Session tokens are random, shown once, and stored only as hashes.

import {
  createHash,
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";

const SCRYPT_KEY_LENGTH = 64;
const SCRYPT_COST = 16384;
const SCRYPT_BLOCK = 8;
const SCRYPT_PARALLEL = 1;

export function newId(): string {
  return randomUUID();
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function isoAfterHours(hours: number): string {
  return new Date(Date.now() + hours * 3600 * 1000).toISOString();
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, SCRYPT_KEY_LENGTH, {
    N: SCRYPT_COST,
    r: SCRYPT_BLOCK,
    p: SCRYPT_PARALLEL,
  }).toString("hex");
  return `scrypt$${SCRYPT_COST}$${SCRYPT_BLOCK}$${SCRYPT_PARALLEL}$${salt}$${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const cost = Number(parts[1]);
  const block = Number(parts[2]);
  const parallel = Number(parts[3]);
  const salt = parts[4] ?? "";
  const expectedHex = parts[5] ?? "";
  if (!Number.isInteger(cost) || cost < 1024 || cost > 1048576) return false;
  let derived: Buffer;
  try {
    derived = scryptSync(password, salt, SCRYPT_KEY_LENGTH, {
      N: cost,
      r: block,
      p: parallel,
    });
  } catch {
    return false;
  }
  const expected = Buffer.from(expectedHex, "hex");
  if (expected.length !== derived.length) return false;
  return timingSafeEqual(derived, expected);
}

export interface IssuedToken {
  token: string;
  tokenHash: string;
}

export function issueSessionToken(): IssuedToken {
  const token = `sp_${randomBytes(32).toString("base64url")}`;
  return { token, tokenHash: sha256Hex(token) };
}

export function hashSessionToken(token: string): string {
  return sha256Hex(token);
}

export function safeEqualHex(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function requestFingerprint(method: string, path: string, rawBody: string): string {
  return sha256Hex(`${method}\n${path}\n${rawBody}`);
}

export function auditHash(input: {
  prevHash: string;
  tenantId: string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  detail: string;
  createdAt: string;
}): string {
  const joined = [
    input.prevHash,
    input.tenantId,
    input.actorId ?? "",
    input.action,
    input.entityType,
    input.entityId,
    input.detail,
    input.createdAt,
  ].join("\n");
  return sha256Hex(joined);
}

export const GENESIS_HASH = "0".repeat(64);
