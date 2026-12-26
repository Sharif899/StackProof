// Health, catalogue, statistics, audit and search routes. Statistics are
// computed from live rows at request time, never cached counters that drift.

import { verifyChain } from "../audit.ts";
import { requireAuth, requireRole } from "../auth.ts";
import type { Services } from "../context.ts";
import { nowIso } from "../crypto.ts";
import { buildCatalogue, catalogueSummary } from "../openapi.ts";
import { buildListQuery, pageResult, parsePageQuery } from "../pagination.ts";
import type { ListSpec } from "../pagination.ts";
import { auditFromRow, projectFromRow, taskFromRow } from "../store.ts";
import type { RouteDefinition, StatsSummary } from "../types.ts";
import { sanitizeSearch } from "../validation.ts";
import { projectWithCounts } from "./projectRoutes.ts";
import { taskView } from "./taskRoutes.ts";

const AUDIT_LIST: ListSpec = {
  sortable: { createdAt: "created_at", action: "action" },
  filterable: { action: "action", entityType: "entity_type", actorId: "actor_id" },
  searchable: ["action", "detail", "entity_id"],
  defaultSort: "createdAt",
};

function groupedCounts(
  services: Services,
  tenantId: string,
  column: string,
): Record<string, number> {
  const rows = services.store.all(
    `SELECT ${column} AS bucket, COUNT(*) AS total FROM tasks
      WHERE tenant_id = ? GROUP BY ${column}`,
    [tenantId],
  );
  const counts: Record<string, number> = {};
  for (const row of rows) counts[String(row.bucket)] = Number(row.total);
  return counts;
}

export function computeStats(services: Services, tenantId: string): StatsSummary {
  const { store } = services;
  const today = new Date().toISOString().slice(0, 10);
  const projects = store.count(
    "SELECT COUNT(*) AS total FROM projects WHERE tenant_id = ? AND status = 'active'",
    [tenantId],
  );
  const archivedProjects = store.count(
    "SELECT COUNT(*) AS total FROM projects WHERE tenant_id = ? AND status = 'archived'",
    [tenantId],
  );
  const tasks = store.count(
    "SELECT COUNT(*) AS total FROM tasks WHERE tenant_id = ?",
    [tenantId],
  );
  const done = store.count(
    "SELECT COUNT(*) AS total FROM tasks WHERE tenant_id = ? AND status = 'done'",
    [tenantId],
  );
  return {
    projects,
    archivedProjects,
    tasks,
    tasksByStatus: groupedCounts(services, tenantId, "status"),
    tasksByPriority: groupedCounts(services, tenantId, "priority"),
    overdueTasks: store.count(
      `SELECT COUNT(*) AS total FROM tasks WHERE tenant_id = ?
        AND due_date IS NOT NULL AND due_date < ? AND status <> 'done'`,
      [tenantId, today],
    ),
    comments: store.count(
      "SELECT COUNT(*) AS total FROM comments WHERE tenant_id = ?",
      [tenantId],
    ),
    users: store.count(
      "SELECT COUNT(*) AS total FROM users WHERE tenant_id = ? AND disabled = 0",
      [tenantId],
    ),
    completionRate: tasks === 0 ? 0 : Math.round((done / tasks) * 1000) / 10,
  };
}

export function systemRoutes(services: Services): RouteDefinition[] {
  const { store, metrics, router } = services;
  return [
    {
      method: "GET",
      pattern: "/api/health",
      summary: "Service health and route count",
      auth: "public",
      handler: () => ({
        status: 200,
        body: {
          ok: true,
          service: "StackProof",
          version: "1.0.0",
          time: nowIso(),
          routes: router.catalogue().length,
          nodeVersion: process.version,
        },
      }),
    },
    {
      method: "GET",
      pattern: "/api/catalogue",
      summary: "OpenAPI style catalogue generated from the live route table",
      auth: "public",
      handler: () => ({
        status: 200,
        body: buildCatalogue(router.catalogue()),
      }),
    },
    {
      method: "GET",
      pattern: "/api/catalogue/summary",
      summary: "Route counts by method",
      auth: "public",
      handler: () => ({
        status: 200,
        body: catalogueSummary(router.catalogue()),
      }),
    },
    {
      method: "GET",
      pattern: "/api/stats",
      summary: "Workspace statistics computed from live rows",
      auth: "user",
      handler: (ctx) => {
        const auth = requireAuth(ctx);
        return {
          status: 200,
          body: { stats: computeStats(services, auth.user.tenantId) },
        };
      },
    },
    {
      method: "GET",
      pattern: "/api/search",
      summary: "Search projects and tasks inside your workspace",
      auth: "user",
      handler: (ctx) => {
        const auth = requireAuth(ctx);
        const term = sanitizeSearch(ctx.query.get("q") ?? "");
        if (term.length < 2) {
          return {
            status: 200,
            body: { query: term, projects: [], tasks: [], total: 0 },
          };
        }
        const like = `%${term}%`;
        const projects = store
          .all(
            `SELECT * FROM projects WHERE tenant_id = ?
              AND (name LIKE ? OR description LIKE ?)
              ORDER BY updated_at DESC LIMIT 20`,
            [auth.user.tenantId, like, like],
          )
          .map((row) => projectWithCounts(services, projectFromRow(row)));
        const tasks = store
          .all(
            `SELECT * FROM tasks WHERE tenant_id = ?
              AND (title LIKE ? OR description LIKE ?)
              ORDER BY updated_at DESC LIMIT 20`,
            [auth.user.tenantId, like, like],
          )
          .map((row) => taskView(taskFromRow(row)));
        return {
          status: 200,
          body: {
            query: term,
            projects,
            tasks,
            total: projects.length + tasks.length,
          },
        };
      },
    },
    {
      method: "GET",
      pattern: "/api/audit",
      summary: "List audit entries for your workspace",
      auth: "admin",
      handler: (ctx) => {
        const auth = requireRole(ctx, "admin");
        const page = parsePageQuery(ctx.query, AUDIT_LIST);
        const built = buildListQuery(page, AUDIT_LIST, "tenant_id = ?", [
          auth.user.tenantId,
        ]);
        const total = store.count(
          `SELECT COUNT(*) AS total FROM audit_log WHERE ${built.whereSql}`,
          built.params,
        );
        const rows = store.all(
          `SELECT * FROM audit_log WHERE ${built.whereSql}
            ORDER BY ${built.orderSql} LIMIT ? OFFSET ?`,
          [...built.params, built.limit, built.offset],
        );
        return {
          status: 200,
          body: pageResult(rows.map(auditFromRow), total, page),
        };
      },
    },
    {
      method: "GET",
      pattern: "/api/audit/verify",
      summary: "Verify the audit hash chain for your workspace",
      auth: "admin",
      handler: (ctx) => {
        const auth = requireRole(ctx, "admin");
        return {
          status: 200,
          body: { chain: verifyChain(store, auth.user.tenantId) },
        };
      },
    },
    {
      method: "GET",
      pattern: "/api/metrics",
      summary: "Process metrics for admins",
      auth: "admin",
      handler: (ctx) => {
        requireRole(ctx, "admin");
        return {
          status: 200,
          body: { metrics: metrics.snapshot(), tables: store.tableCounts() },
        };
      },
    },
  ];
}
