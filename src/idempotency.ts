// Idempotency keys for safe retries on create calls. Replaying the same key
// with the same body returns the stored response. Reusing the key with a
// different body is a conflict, never a silent second write.

import { newId, nowIso, requestFingerprint } from "./crypto.ts";
import { conflict, internalError } from "./errors.ts";
import type { Store } from "./store.ts";
import type { HandlerResult, RequestContext } from "./types.ts";
import { requireAuth } from "./auth.ts";

export function readIdempotencyKey(ctx: RequestContext): string | null {
  const raw = ctx.headers["idempotency-key"];
  if (raw === undefined) return null;
  const key = raw.trim();
  if (key.length < 8 || key.length > 128) {
    throw conflict("Idempotency key must be between 8 and 128 characters");
  }
  return key;
}

export async function withIdempotency(
  store: Store,
  ctx: RequestContext,
  work: () => HandlerResult | Promise<HandlerResult>,
): Promise<HandlerResult> {
  const key = readIdempotencyKey(ctx);
  if (key === null) return work();
  const auth = requireAuth(ctx);
  const fingerprint = requestFingerprint(ctx.method, ctx.path, ctx.rawBody);
  const existing = store.idempotencyByKey(auth.user.tenantId, auth.user.id, key);
  if (existing) {
    if (existing.requestHash !== fingerprint) {
      throw conflict("Idempotency key was already used with a different request");
    }
    let replayBody: unknown;
    try {
      replayBody = JSON.parse(existing.responseBody) as unknown;
    } catch {
      throw internalError();
    }
    return {
      status: existing.statusCode,
      body: replayBody,
      headers: { "idempotency-replayed": "true" },
    };
  }
  const result = await work();
  if (result.status >= 200 && result.status < 300) {
    store.insertIdempotency({
      id: newId(),
      tenantId: auth.user.tenantId,
      actorId: auth.user.id,
      key,
      method: ctx.method,
      path: ctx.path,
      requestHash: fingerprint,
      statusCode: result.status,
      responseBody: JSON.stringify(result.body),
      createdAt: nowIso(),
    });
  }
  return result;
}
