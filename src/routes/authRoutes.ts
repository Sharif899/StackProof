// Registration, login, logout, profile and password routes. Registration
// creates a workspace and its owner in one transaction, so a half built
// tenant can never exist.

import { recordAudit } from "../audit.ts";
import { createSession, requireAuth } from "../auth.ts";
import type { Services } from "../context.ts";
import { hashPassword, newId, nowIso, verifyPassword } from "../crypto.ts";
import { conflict, notFound, unauthorized } from "../errors.ts";
import type { RouteDefinition, Tenant, User } from "../types.ts";
import { toPublicUser } from "../types.ts";
import {
  Validator,
  readEmail,
  readPassword,
  readString,
  rejectUnknownFields,
  requireObject,
  slugify,
} from "../validation.ts";

const DUMMY_PASSWORD_HASH = hashPassword("dummy-password-for-timing");

export function authRoutes(services: Services): RouteDefinition[] {
  const { store, config } = services;
  return [
    {
      method: "POST",
      pattern: "/api/auth/register",
      summary: "Create a workspace and its owner account",
      auth: "public",
      handler: (ctx) => {
        const body = requireObject(ctx.body);
        const validator = new Validator();
        rejectUnknownFields(validator, body, [
          "workspaceName", "displayName", "email", "password",
        ]);
        const workspaceName = readString(validator, body, "workspaceName", {
          required: true, min: 2, max: 80,
        });
        const displayName = readString(validator, body, "displayName", {
          required: true, min: 2, max: 80,
        });
        const email = readEmail(validator, body);
        const password = readPassword(validator, body);
        validator.throwIfInvalid();
        const slug = slugify(workspaceName!);
        if (store.tenantBySlug(slug)) {
          throw conflict("A workspace with that name already exists");
        }
        const now = nowIso();
        const tenant: Tenant = {
          id: newId(), name: workspaceName!, slug, createdAt: now, updatedAt: now,
        };
        const user: User = {
          id: newId(),
          tenantId: tenant.id,
          email: email!,
          displayName: displayName!,
          role: "owner",
          passwordHash: hashPassword(password!),
          disabled: 0,
          createdAt: now,
          updatedAt: now,
        };
        const login = store.transaction(() => {
          store.insertTenant(tenant);
          store.insertUser(user);
          recordAudit(store, {
            tenantId: tenant.id, actorId: user.id, action: "workspace.created",
            entityType: "tenant", entityId: tenant.id, detail: tenant.slug,
          });
          return createSession(store, user, config.sessionTtlHours);
        });
        return {
          status: 201,
          body: {
            token: login.token,
            expiresAt: login.session.expiresAt,
            user: toPublicUser(user),
            workspace: tenant,
          },
        };
      },
    },
    {
      method: "POST",
      pattern: "/api/auth/login",
      summary: "Sign in with email and password",
      auth: "public",
      handler: (ctx) => {
        const body = requireObject(ctx.body);
        const validator = new Validator();
        rejectUnknownFields(validator, body, ["email", "password", "workspaceSlug"]);
        const email = readEmail(validator, body);
        const password = readString(validator, body, "password", {
          required: true, min: 1, max: 200, trim: false,
        });
        const workspaceSlug = readString(validator, body, "workspaceSlug", { max: 80 });
        validator.throwIfInvalid();
        let candidates = store.userByEmailGlobal(email!);
        if (workspaceSlug) {
          const tenant = store.tenantBySlug(slugify(workspaceSlug));
          candidates = tenant
            ? candidates.filter((user) => user.tenantId === tenant.id)
            : [];
        }
        const enabled = candidates.filter((user) => user.disabled === 0);
        if (enabled.length === 0) {
          // Spend the same scrypt time as a real check so login timing does
          // not reveal whether an account exists.
          verifyPassword(password!, DUMMY_PASSWORD_HASH);
          throw unauthorized("Email or password is incorrect");
        }
        if (enabled.length > 1 && !workspaceSlug) {
          throw conflict(
            "That email belongs to more than one workspace, send workspaceSlug",
          );
        }
        const user = enabled[0]!;
        if (!verifyPassword(password!, user.passwordHash)) {
          throw unauthorized("Email or password is incorrect");
        }
        const tenant = store.tenantById(user.tenantId);
        const login = store.transaction(() => {
          const issued = createSession(store, user, config.sessionTtlHours);
          recordAudit(store, {
            tenantId: user.tenantId, actorId: user.id, action: "auth.login",
            entityType: "user", entityId: user.id,
          });
          return issued;
        });
        return {
          status: 200,
          body: {
            token: login.token,
            expiresAt: login.session.expiresAt,
            user: toPublicUser(user),
            workspace: tenant,
          },
        };
      },
    },
    {
      method: "POST",
      pattern: "/api/auth/logout",
      summary: "Revoke the current session",
      auth: "user",
      handler: (ctx) => {
        const auth = requireAuth(ctx);
        store.transaction(() => {
          store.revokeSession(auth.session.id, nowIso());
          recordAudit(store, {
            tenantId: auth.user.tenantId, actorId: auth.user.id,
            action: "auth.logout", entityType: "user", entityId: auth.user.id,
          });
        });
        return { status: 200, body: { ok: true } };
      },
    },
    {
      method: "GET",
      pattern: "/api/auth/me",
      summary: "Read the signed in user and workspace",
      auth: "user",
      handler: (ctx) => {
        const auth = requireAuth(ctx);
        return {
          status: 200,
          body: {
            user: toPublicUser(auth.user),
            workspace: store.tenantById(auth.user.tenantId),
            session: {
              id: auth.session.id,
              expiresAt: auth.session.expiresAt,
              createdAt: auth.session.createdAt,
            },
          },
        };
      },
    },
    {
      method: "PATCH",
      pattern: "/api/auth/me",
      summary: "Update your display name",
      auth: "user",
      handler: (ctx) => {
        const auth = requireAuth(ctx);
        const body = requireObject(ctx.body);
        const validator = new Validator();
        rejectUnknownFields(validator, body, ["displayName"]);
        const displayName = readString(validator, body, "displayName", {
          required: true, min: 2, max: 80,
        });
        validator.throwIfInvalid();
        const updated: User = {
          ...auth.user, displayName: displayName!, updatedAt: nowIso(),
        };
        store.transaction(() => {
          store.updateUser(updated);
          recordAudit(store, {
            tenantId: updated.tenantId, actorId: updated.id,
            action: "user.profile_updated", entityType: "user", entityId: updated.id,
          });
        });
        return { status: 200, body: { user: toPublicUser(updated) } };
      },
    },
    {
      method: "POST",
      pattern: "/api/auth/password",
      summary: "Change your password and revoke other sessions",
      auth: "user",
      handler: (ctx) => {
        const auth = requireAuth(ctx);
        const body = requireObject(ctx.body);
        const validator = new Validator();
        rejectUnknownFields(validator, body, ["currentPassword", "newPassword"]);
        const current = readString(validator, body, "currentPassword", {
          required: true, min: 1, max: 200, trim: false,
        });
        const next = readPassword(validator, body, "newPassword");
        validator.throwIfInvalid();
        if (!verifyPassword(current!, auth.user.passwordHash)) {
          throw unauthorized("Current password is incorrect");
        }
        if (current === next) {
          throw conflict("New password must differ from the current password");
        }
        const updated: User = {
          ...auth.user, passwordHash: hashPassword(next!), updatedAt: nowIso(),
        };
        store.transaction(() => {
          store.updateUser(updated);
          const revoked = store.revokeUserSessions(updated.id, nowIso());
          recordAudit(store, {
            tenantId: updated.tenantId, actorId: updated.id,
            action: "auth.password_changed", entityType: "user",
            entityId: updated.id, detail: `sessions revoked ${revoked}`,
          });
        });
        const login = createSession(store, updated, config.sessionTtlHours);
        return {
          status: 200,
          body: { token: login.token, expiresAt: login.session.expiresAt, ok: true },
        };
      },
    },
    {
      method: "GET",
      pattern: "/api/auth/sessions",
      summary: "List your active sessions",
      auth: "user",
      handler: (ctx) => {
        const auth = requireAuth(ctx);
        const sessions = store.activeSessionsForUser(auth.user.id, nowIso()).map(
          (session) => ({
            id: session.id,
            createdAt: session.createdAt,
            lastSeenAt: session.lastSeenAt,
            expiresAt: session.expiresAt,
            current: session.id === auth.session.id,
          }),
        );
        return { status: 200, body: { items: sessions, total: sessions.length } };
      },
    },
    {
      method: "DELETE",
      pattern: "/api/auth/sessions/:id",
      summary: "Revoke one of your sessions",
      auth: "user",
      handler: (ctx) => {
        const auth = requireAuth(ctx);
        const target = store
          .activeSessionsForUser(auth.user.id, nowIso())
          .find((session) => session.id === ctx.params.id);
        if (!target) throw notFound("Session");
        store.revokeSession(target.id, nowIso());
        return { status: 200, body: { ok: true } };
      },
    },
  ];
}
