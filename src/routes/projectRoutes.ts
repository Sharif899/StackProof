// Project routes. Viewers read, members write, admins delete. Every lookup
// carries the tenant id, so cross workspace ids return not found.

import { recordAudit } from "../audit.ts";
import { requireAuth, requireRole, requireWritable } from "../auth.ts";
import type { Services } from "../context.ts";
import { newId, nowIso } from "../crypto.ts";
import { conflict, notFound } from "../errors.ts";
import { withIdempotency } from "../idempotency.ts";
import { buildListQuery, pageResult, parsePageQuery } from "../pagination.ts";
import type { ListSpec } from "../pagination.ts";
import { projectFromRow } from "../store.ts";
import type { Project, RouteDefinition } from "../types.ts";
import { PROJECT_STATUSES } from "../types.ts";
import {
  Validator,
  readEnum,
  readString,
  rejectUnknownFields,
  requireObject,
} from "../validation.ts";

const PROJECT_LIST: ListSpec = {
  sortable: {
    createdAt: "created_at",
    updatedAt: "updated_at",
    name: "name",
    status: "status",
  },
  filterable: { status: "status", ownerId: "owner_id" },
  searchable: ["name", "description"],
  defaultSort: "createdAt",
};

export function projectWithCounts(
  services: Services,
  project: Project,
): Record<string, unknown> {
  const { store } = services;
  const total = store.count(
    "SELECT COUNT(*) AS total FROM tasks WHERE tenant_id = ? AND project_id = ?",
    [project.tenantId, project.id],
  );
  const done = store.count(
    `SELECT COUNT(*) AS total FROM tasks
      WHERE tenant_id = ? AND project_id = ? AND status = 'done'`,
    [project.tenantId, project.id],
  );
  return {
    ...project,
    taskCount: total,
    doneTaskCount: done,
    completionRate: total === 0 ? 0 : Math.round((done / total) * 1000) / 10,
  };
}

export function projectRoutes(services: Services): RouteDefinition[] {
  const { store } = services;
  return [
    {
      method: "GET",
      pattern: "/api/projects",
      summary: "List projects with pagination search filters and sorting",
      auth: "user",
      handler: (ctx) => {
        const auth = requireAuth(ctx);
        const page = parsePageQuery(ctx.query, PROJECT_LIST);
        if (
          page.filters.status &&
          !PROJECT_STATUSES.includes(page.filters.status as never)
        ) {
          throw conflict(
            `Status filter must be one of ${PROJECT_STATUSES.join(", ")}`,
          );
        }
        const built = buildListQuery(page, PROJECT_LIST, "tenant_id = ?", [
          auth.user.tenantId,
        ]);
        const total = store.count(
          `SELECT COUNT(*) AS total FROM projects WHERE ${built.whereSql}`,
          built.params,
        );
        const rows = store.all(
          `SELECT * FROM projects WHERE ${built.whereSql}
            ORDER BY ${built.orderSql} LIMIT ? OFFSET ?`,
          [...built.params, built.limit, built.offset],
        );
        const items = rows.map((row) =>
          projectWithCounts(services, projectFromRow(row)),
        );
        return { status: 200, body: pageResult(items, total, page) };
      },
    },
    {
      method: "POST",
      pattern: "/api/projects",
      summary: "Create a project, safe to retry with an idempotency key",
      auth: "user",
      handler: (ctx) =>
        withIdempotency(store, ctx, () => {
          const auth = requireWritable(ctx);
          const body = requireObject(ctx.body);
          const validator = new Validator();
          rejectUnknownFields(validator, body, ["name", "description"]);
          const name = readString(validator, body, "name", {
            required: true, min: 2, max: 120,
          });
          const description = readString(validator, body, "description", {
            max: 2000,
          });
          validator.throwIfInvalid();
          const now = nowIso();
          const project: Project = {
            id: newId(),
            tenantId: auth.user.tenantId,
            name: name!,
            description: description ?? "",
            status: "active",
            ownerId: auth.user.id,
            createdAt: now,
            updatedAt: now,
          };
          store.transaction(() => {
            store.insertProject(project);
            recordAudit(store, {
              tenantId: project.tenantId, actorId: auth.user.id,
              action: "project.created", entityType: "project",
              entityId: project.id, detail: project.name,
            });
          });
          return {
            status: 201,
            body: { project: projectWithCounts(services, project) },
          };
        }),
    },
    {
      method: "GET",
      pattern: "/api/projects/:id",
      summary: "Read one project with task counts",
      auth: "user",
      handler: (ctx) => {
        const auth = requireAuth(ctx);
        const project = store.projectById(auth.user.tenantId, ctx.params.id!);
        if (!project) throw notFound("Project");
        return {
          status: 200,
          body: { project: projectWithCounts(services, project) },
        };
      },
    },
    {
      method: "PATCH",
      pattern: "/api/projects/:id",
      summary: "Update a project name description or status",
      auth: "user",
      handler: (ctx) => {
        const auth = requireWritable(ctx);
        const project = store.projectById(auth.user.tenantId, ctx.params.id!);
        if (!project) throw notFound("Project");
        const body = requireObject(ctx.body);
        const validator = new Validator();
        rejectUnknownFields(validator, body, ["name", "description", "status"]);
        const name = readString(validator, body, "name", { min: 2, max: 120 });
        const description = readString(validator, body, "description", {
          max: 2000,
        });
        const status = readEnum(validator, body, "status", PROJECT_STATUSES);
        validator.throwIfInvalid();
        const updated: Project = {
          ...project,
          name: name ?? project.name,
          description: description ?? project.description,
          status: status ?? project.status,
          updatedAt: nowIso(),
        };
        store.transaction(() => {
          store.updateProject(updated);
          recordAudit(store, {
            tenantId: updated.tenantId, actorId: auth.user.id,
            action: "project.updated", entityType: "project",
            entityId: updated.id, detail: updated.status,
          });
        });
        return {
          status: 200,
          body: { project: projectWithCounts(services, updated) },
        };
      },
    },
    {
      method: "DELETE",
      pattern: "/api/projects/:id",
      summary: "Delete a project with its tasks and comments",
      auth: "admin",
      handler: (ctx) => {
        const auth = requireRole(ctx, "admin");
        const project = store.projectById(auth.user.tenantId, ctx.params.id!);
        if (!project) throw notFound("Project");
        store.transaction(() => {
          store.deleteProject(auth.user.tenantId, project.id);
          recordAudit(store, {
            tenantId: auth.user.tenantId, actorId: auth.user.id,
            action: "project.deleted", entityType: "project",
            entityId: project.id, detail: project.name,
          });
        });
        return { status: 200, body: { ok: true, deletedProjectId: project.id } };
      },
    },
  ];
}
