// Authentication and authorisation. Bearer tokens are hashed at rest,
// sessions expire, disabled users lose access at once, and role checks are
// explicit at every route that needs them.

import { hashSessionToken, isoAfterHours, newId, nowIso, issueSessionToken } from "./crypto.ts";
import { forbidden, unauthorized } from "./errors.ts";
import type { Store } from "./store.ts";
import type { AuthContext, RequestContext, Role, Session, User } from "./types.ts";
import { roleAtLeast } from "./types.ts";

export interface LoginResult {
  token: string;
  session: Session;
}

export function createSession(
  store: Store,
  user: User,
  ttlHours: number,
): LoginResult {
  const issued = issueSessionToken();
  const session: Session = {
    id: newId(),
    userId: user.id,
    tenantId: user.tenantId,
    tokenHash: issued.tokenHash,
    expiresAt: isoAfterHours(ttlHours),
    revokedAt: null,
    createdAt: nowIso(),
    lastSeenAt: nowIso(),
  };
  store.insertSession(session);
  return { token: issued.token, session };
}

export function authenticate(store: Store, ctx: RequestContext): AuthContext {
  const header = ctx.headers["authorization"] ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match || !match[1]) {
    throw unauthorized("Missing bearer token");
  }
  const tokenHash = hashSessionToken(match[1].trim());
  const session = store.sessionByTokenHash(tokenHash);
  if (!session) throw unauthorized("Invalid session token");
  if (session.revokedAt !== null) throw unauthorized("Session has been revoked");
  if (session.expiresAt <= nowIso()) throw unauthorized("Session has expired");
  const user = store.userById(session.tenantId, session.userId);
  if (!user) throw unauthorized("Session user no longer exists");
  if (user.disabled === 1) throw unauthorized("Account is disabled");
  store.touchSession(session.id, nowIso());
  return { user, session };
}

export function requireAuth(ctx: RequestContext): AuthContext {
  if (!ctx.auth) throw unauthorized();
  return ctx.auth;
}

export function requireRole(ctx: RequestContext, minimum: Role): AuthContext {
  const auth = requireAuth(ctx);
  if (!roleAtLeast(auth.user.role, minimum)) {
    throw forbidden(`This action needs the ${minimum} role or higher`);
  }
  return auth;
}

export function requireWritable(ctx: RequestContext): AuthContext {
  return requireRole(ctx, "member");
}

export function canManageUser(actor: User, target: User): boolean {
  if (actor.tenantId !== target.tenantId) return false;
  if (actor.id === target.id) return true;
  if (actor.role === "owner") return true;
  if (actor.role === "admin" && target.role !== "owner" && target.role !== "admin") {
    return true;
  }
  return false;
}

export function assertCanAssignRole(actor: User, role: Role): void {
  if (role === "owner" && actor.role !== "owner") {
    throw forbidden("Only an owner can grant the owner role");
  }
  if (role === "admin" && actor.role !== "owner") {
    throw forbidden("Only an owner can grant the admin role");
  }
}
