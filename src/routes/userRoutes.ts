// Workspace and member administration. Admins manage members, owners manage
// admins, and nobody can demote or disable the last owner by accident.

import { recordAudit } from "../audit.ts";
import { assertCanAssignRole, canManageUser, requireAuth, requireRole } from "../auth.ts";
import type { Services } from "../context.ts";
import { hashPassword, newId, nowIso } from "../crypto.ts";
import { conflict, forbidden, notFound } from "../errors.ts";
import { buildListQuery, pageResult, parsePageQuery } from "../pagination.ts";
import type { ListSpec } from "../pagination.ts";
import { userFromRow } from "../store.ts";
import type { RouteDefinition, User } from "../types.ts";
import { ROLES, toPublicUser } from "../types.ts";
import {
  Validator,
  readBoolean,
  readEmail,
  readEnum,
  readPassword,
  readString,
  rejectUnknownFields,
  requireObject,
} from "../validation.ts";

const USER_LIST: ListSpec = {
  sortable: {
    createdAt: "created_at",
    displayName: "display_name",
    email: "email",
    role: "role",
  },
  filterable: { role: "role" },
  searchable: ["display_name", "email"],
  defaultSort: "createdAt",
};

function ownerCount(services: Services, tenantId: string): number {
  return services.store.count(
    "SELECT COUNT(*) AS total FROM users WHERE tenant_id = ? AND role = 'owner' AND disabled = 0",
    [tenantId],
  );
}

export function userRoutes(services: Services): RouteDefinition[] {
  const { store } = services;
  return [
    {
      method: "GET",
      pattern: "/api/workspace",
      summary: "Read the current workspace",
      auth: "user",
      handler: (ctx) => {
        const auth = requireAuth(ctx);
        const workspace = store.tenantById(auth.user.tenantId);
        if (!workspace) throw notFound("Workspace");
        return { status: 200, body: { workspace } };
      },
    },
    {
      method: "PATCH",
      pattern: "/api/workspace",
      summary: "Rename the workspace",
      auth: "admin",
      handler: (ctx) => {
        const auth = requireRole(ctx, "admin");
        const body = requireObject(ctx.body);
        const validator = new Validator();
        rejectUnknownFields(validator, body, ["name"]);
        const name = readString(validator, body, "name", {
          required: true, min: 2, max: 80,
        });
        validator.throwIfInvalid();
        store.transaction(() => {
          store.updateTenantName(auth.user.tenantId, name!, nowIso());
          recordAudit(store, {
            tenantId: auth.user.tenantId, actorId: auth.user.id,
            action: "workspace.renamed", entityType: "tenant",
            entityId: auth.user.tenantId, detail: name!,
          });
        });
        return {
          status: 200,
          body: { workspace: store.tenantById(auth.user.tenantId) },
        };
      },
    },
    {
      method: "GET",
      pattern: "/api/users",
      summary: "List workspace members with pagination search and filters",
      auth: "user",
      handler: (ctx) => {
        const auth = requireAuth(ctx);
        const page = parsePageQuery(ctx.query, USER_LIST);
        if (page.filters.role && !ROLES.includes(page.filters.role as never)) {
          throw conflict(`Role filter must be one of ${ROLES.join(", ")}`);
        }
        const built = buildListQuery(page, USER_LIST, "tenant_id = ?", [
          auth.user.tenantId,
        ]);
        const total = store.count(
          `SELECT COUNT(*) AS total FROM users WHERE ${built.whereSql}`,
          built.params,
        );
        const rows = store.all(
          `SELECT * FROM users WHERE ${built.whereSql} ORDER BY ${built.orderSql}
            LIMIT ? OFFSET ?`,
          [...built.params, built.limit, built.offset],
        );
        const items = rows.map((row) => toPublicUser(userFromRow(row)));
        return { status: 200, body: pageResult(items, total, page) };
      },
    },
    {
      method: "POST",
      pattern: "/api/users",
      summary: "Add a member to the workspace",
      auth: "admin",
      handler: (ctx) => {
        const auth = requireRole(ctx, "admin");
        const body = requireObject(ctx.body);
        const validator = new Validator();
        rejectUnknownFields(validator, body, [
          "displayName", "email", "password", "role",
        ]);
        const displayName = readString(validator, body, "displayName", {
          required: true, min: 2, max: 80,
        });
        const email = readEmail(validator, body);
        const password = readPassword(validator, body);
        const role = readEnum(validator, body, "role", ROLES, { fallback: "member" });
        validator.throwIfInvalid();
        assertCanAssignRole(auth.user, role!);
        if (store.userByTenantEmail(auth.user.tenantId, email!)) {
          throw conflict("That email already belongs to this workspace");
        }
        const now = nowIso();
        const user: User = {
          id: newId(),
          tenantId: auth.user.tenantId,
          email: email!,
          displayName: displayName!,
          role: role!,
          passwordHash: hashPassword(password!),
          disabled: 0,
          createdAt: now,
          updatedAt: now,
        };
        store.transaction(() => {
          store.insertUser(user);
          recordAudit(store, {
            tenantId: user.tenantId, actorId: auth.user.id, action: "user.created",
            entityType: "user", entityId: user.id, detail: user.role,
          });
        });
        return { status: 201, body: { user: toPublicUser(user) } };
      },
    },
    {
      method: "GET",
      pattern: "/api/users/:id",
      summary: "Read one workspace member",
      auth: "user",
      handler: (ctx) => {
        const auth = requireAuth(ctx);
        const user = store.userById(auth.user.tenantId, ctx.params.id!);
        if (!user) throw notFound("User");
        return { status: 200, body: { user: toPublicUser(user) } };
      },
    },
    {
      method: "PATCH",
      pattern: "/api/users/:id",
      summary: "Update a member role name or disabled state",
      auth: "admin",
      handler: (ctx) => {
        const auth = requireRole(ctx, "admin");
        const target = store.userById(auth.user.tenantId, ctx.params.id!);
        if (!target) throw notFound("User");
        if (!canManageUser(auth.user, target)) {
          throw forbidden("You cannot manage that member");
        }
        const body = requireObject(ctx.body);
        const validator = new Validator();
        rejectUnknownFields(validator, body, ["displayName", "role", "disabled"]);
        const displayName = readString(validator, body, "displayName", {
          min: 2, max: 80,
        });
        const role = readEnum(validator, body, "role", ROLES);
        const disabled = readBoolean(validator, body, "disabled");
        validator.throwIfInvalid();
        if (role !== undefined) assertCanAssignRole(auth.user, role);
        const losingOwner =
          target.role === "owner" &&
          ((role !== undefined && role !== "owner") || disabled === true);
        if (losingOwner && ownerCount(services, auth.user.tenantId) <= 1) {
          throw conflict("A workspace must keep at least one active owner");
        }
        const updated: User = {
          ...target,
          displayName: displayName ?? target.displayName,
          role: role ?? target.role,
          disabled: disabled === undefined ? target.disabled : disabled ? 1 : 0,
          updatedAt: nowIso(),
        };
        store.transaction(() => {
          store.updateUser(updated);
          if (updated.disabled === 1) {
            store.revokeUserSessions(updated.id, nowIso());
          }
          recordAudit(store, {
            tenantId: updated.tenantId, actorId: auth.user.id,
            action: "user.updated", entityType: "user", entityId: updated.id,
            detail: `role ${updated.role} disabled ${updated.disabled}`,
          });
        });
        return { status: 200, body: { user: toPublicUser(updated) } };
      },
    },
  ];
}
