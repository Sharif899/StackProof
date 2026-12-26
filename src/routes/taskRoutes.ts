// Task routes with status transitions, assignment checks, overdue logic and
// a bulk status endpoint that validates every id before writing anything.

import { recordAudit } from "../audit.ts";
import { requireAuth, requireRole, requireWritable } from "../auth.ts";
import type { Services } from "../context.ts";
import { newId, nowIso } from "../crypto.ts";
import { conflict, notFound, unprocessable } from "../errors.ts";
import { withIdempotency } from "../idempotency.ts";
import { buildListQuery, pageResult, parsePageQuery } from "../pagination.ts";
import type { ListSpec } from "../pagination.ts";
import { taskFromRow } from "../store.ts";
import type { RouteDefinition, Task, TaskStatus } from "../types.ts";
import { TASK_PRIORITIES, TASK_STATUSES } from "../types.ts";
import {
  Validator,
  readDate,
  readEnum,
  readNumber,
  readString,
  readUuidLike,
  rejectUnknownFields,
  requireObject,
} from "../validation.ts";

const TASK_LIST: ListSpec = {
  sortable: {
    createdAt: "created_at",
    updatedAt: "updated_at",
    title: "title",
    status: "status",
    priority: "priority",
    dueDate: "due_date",
  },
  filterable: {
    status: "status",
    priority: "priority",
    projectId: "project_id",
    assigneeId: "assignee_id",
  },
  searchable: ["title", "description"],
  defaultSort: "createdAt",
};

const TRANSITIONS: Record<TaskStatus, TaskStatus[]> = {
  todo: ["doing", "done"],
  doing: ["todo", "review", "done"],
  review: ["doing", "done"],
  done: ["todo", "doing"],
};

export function assertTransition(from: TaskStatus, to: TaskStatus): void {
  if (from === to) return;
  if (!TRANSITIONS[from].includes(to)) {
    throw conflict(`A task cannot move from ${from} to ${to}`);
  }
}

export function taskView(task: Task): Record<string, unknown> {
  const today = new Date().toISOString().slice(0, 10);
  const overdue =
    task.dueDate !== null && task.dueDate < today && task.status !== "done";
  return { ...task, overdue };
}

function assertAssignee(services: Services, tenantId: string, assigneeId: string | null): void {
  if (assigneeId === null) return;
  const assignee = services.store.userById(tenantId, assigneeId);
  if (!assignee || assignee.disabled === 1) {
    throw unprocessable("Assignee must be an active member of this workspace", {
      fields: [{ field: "assigneeId", message: "not an active workspace member" }],
    });
  }
}

export function taskRoutes(services: Services): RouteDefinition[] {
  const { store } = services;
  return [
    {
      method: "GET",
      pattern: "/api/tasks",
      summary: "List tasks across projects with filters search and sorting",
      auth: "user",
      handler: (ctx) => {
        const auth = requireAuth(ctx);
        const page = parsePageQuery(ctx.query, TASK_LIST);
        if (page.filters.status && !TASK_STATUSES.includes(page.filters.status as never)) {
          throw conflict(`Status filter must be one of ${TASK_STATUSES.join(", ")}`);
        }
        if (
          page.filters.priority &&
          !TASK_PRIORITIES.includes(page.filters.priority as never)
        ) {
          throw conflict(
            `Priority filter must be one of ${TASK_PRIORITIES.join(", ")}`,
          );
        }
        const built = buildListQuery(page, TASK_LIST, "tenant_id = ?", [
          auth.user.tenantId,
        ]);
        const total = store.count(
          `SELECT COUNT(*) AS total FROM tasks WHERE ${built.whereSql}`,
          built.params,
        );
        const rows = store.all(
          `SELECT * FROM tasks WHERE ${built.whereSql}
            ORDER BY ${built.orderSql} LIMIT ? OFFSET ?`,
          [...built.params, built.limit, built.offset],
        );
        const items = rows.map((row) => taskView(taskFromRow(row)));
        return { status: 200, body: pageResult(items, total, page) };
      },
    },
    {
      method: "GET",
      pattern: "/api/projects/:id/tasks",
      summary: "List tasks inside one project",
      auth: "user",
      handler: (ctx) => {
        const auth = requireAuth(ctx);
        const project = store.projectById(auth.user.tenantId, ctx.params.id!);
        if (!project) throw notFound("Project");
        const page = parsePageQuery(ctx.query, TASK_LIST);
        const built = buildListQuery(
          page,
          TASK_LIST,
          "tenant_id = ? AND project_id = ?",
          [auth.user.tenantId, project.id],
        );
        const total = store.count(
          `SELECT COUNT(*) AS total FROM tasks WHERE ${built.whereSql}`,
          built.params,
        );
        const rows = store.all(
          `SELECT * FROM tasks WHERE ${built.whereSql}
            ORDER BY ${built.orderSql} LIMIT ? OFFSET ?`,
          [...built.params, built.limit, built.offset],
        );
        const items = rows.map((row) => taskView(taskFromRow(row)));
        return { status: 200, body: pageResult(items, total, page) };
      },
    },
    {
      method: "POST",
      pattern: "/api/projects/:id/tasks",
      summary: "Create a task in a project, safe to retry with an idempotency key",
      auth: "user",
      handler: (ctx) =>
        withIdempotency(store, ctx, () => {
          const auth = requireWritable(ctx);
          const project = store.projectById(auth.user.tenantId, ctx.params.id!);
          if (!project) throw notFound("Project");
          if (project.status === "archived") {
            throw conflict("Archived projects cannot take new tasks");
          }
          const body = requireObject(ctx.body);
          const validator = new Validator();
          rejectUnknownFields(validator, body, [
            "title", "description", "status", "priority",
            "assigneeId", "dueDate", "estimateHours",
          ]);
          const title = readString(validator, body, "title", {
            required: true, min: 2, max: 180,
          });
          const description = readString(validator, body, "description", {
            max: 4000,
          });
          const status = readEnum(validator, body, "status", TASK_STATUSES, {
            fallback: "todo",
          });
          const priority = readEnum(validator, body, "priority", TASK_PRIORITIES, {
            fallback: "normal",
          });
          const assigneeId = readUuidLike(validator, body, "assigneeId");
          const dueDate = readDate(validator, body, "dueDate");
          const estimateHours = readNumber(validator, body, "estimateHours", {
            min: 0, max: 1000,
          });
          validator.throwIfInvalid();
          assertAssignee(services, auth.user.tenantId, assigneeId ?? null);
          const now = nowIso();
          const task: Task = {
            id: newId(),
            tenantId: auth.user.tenantId,
            projectId: project.id,
            title: title!,
            description: description ?? "",
            status: status!,
            priority: priority!,
            assigneeId: assigneeId ?? null,
            dueDate: dueDate ?? null,
            estimateHours: estimateHours ?? null,
            createdBy: auth.user.id,
            createdAt: now,
            updatedAt: now,
            completedAt: status === "done" ? now : null,
          };
          store.transaction(() => {
            store.insertTask(task);
            recordAudit(store, {
              tenantId: task.tenantId, actorId: auth.user.id,
              action: "task.created", entityType: "task", entityId: task.id,
              detail: task.title,
            });
          });
          return { status: 201, body: { task: taskView(task) } };
        }),
    },
    {
      method: "GET",
      pattern: "/api/tasks/:id",
      summary: "Read one task with its comment count",
      auth: "user",
      handler: (ctx) => {
        const auth = requireAuth(ctx);
        const task = store.taskById(auth.user.tenantId, ctx.params.id!);
        if (!task) throw notFound("Task");
        const commentCount = store.count(
          "SELECT COUNT(*) AS total FROM comments WHERE tenant_id = ? AND task_id = ?",
          [auth.user.tenantId, task.id],
        );
        return { status: 200, body: { task: { ...taskView(task), commentCount } } };
      },
    },
    {
      method: "PATCH",
      pattern: "/api/tasks/:id",
      summary: "Update a task with checked status transitions",
      auth: "user",
      handler: (ctx) => {
        const auth = requireWritable(ctx);
        const task = store.taskById(auth.user.tenantId, ctx.params.id!);
        if (!task) throw notFound("Task");
        const body = requireObject(ctx.body);
        const validator = new Validator();
        rejectUnknownFields(validator, body, [
          "title", "description", "status", "priority",
          "assigneeId", "dueDate", "estimateHours",
        ]);
        const title = readString(validator, body, "title", { min: 2, max: 180 });
        const description = readString(validator, body, "description", { max: 4000 });
        const status = readEnum(validator, body, "status", TASK_STATUSES);
        const priority = readEnum(validator, body, "priority", TASK_PRIORITIES);
        const assigneeId = readUuidLike(validator, body, "assigneeId");
        const dueDate = readDate(validator, body, "dueDate");
        const estimateHours = readNumber(validator, body, "estimateHours", {
          min: 0, max: 1000,
        });
        validator.throwIfInvalid();
        if (status !== undefined) assertTransition(task.status, status);
        if (assigneeId !== undefined) {
          assertAssignee(services, auth.user.tenantId, assigneeId);
        }
        const now = nowIso();
        const nextStatus = status ?? task.status;
        const updated: Task = {
          ...task,
          title: title ?? task.title,
          description: description ?? task.description,
          status: nextStatus,
          priority: priority ?? task.priority,
          assigneeId: assigneeId === undefined ? task.assigneeId : assigneeId,
          dueDate: dueDate === undefined ? task.dueDate : dueDate,
          estimateHours:
            estimateHours === undefined ? task.estimateHours : estimateHours,
          updatedAt: now,
          completedAt:
            nextStatus === "done"
              ? task.completedAt ?? now
              : null,
        };
        store.transaction(() => {
          store.updateTask(updated);
          recordAudit(store, {
            tenantId: updated.tenantId, actorId: auth.user.id,
            action: "task.updated", entityType: "task", entityId: updated.id,
            detail: `${task.status} to ${updated.status}`,
          });
        });
        return { status: 200, body: { task: taskView(updated) } };
      },
    },
    {
      method: "POST",
      pattern: "/api/tasks/bulk-status",
      summary: "Move many tasks to one status after validating every id",
      auth: "user",
      handler: (ctx) => {
        const auth = requireWritable(ctx);
        const body = requireObject(ctx.body);
        const validator = new Validator();
        rejectUnknownFields(validator, body, ["taskIds", "status"]);
        const status = readEnum(validator, body, "status", TASK_STATUSES, {
          required: true,
        });
        const rawIds = body.taskIds;
        if (!Array.isArray(rawIds) || rawIds.length === 0 || rawIds.length > 100) {
          validator.add("taskIds", "must be a list of 1 to 100 task ids");
        }
        validator.throwIfInvalid();
        const ids = [...new Set((rawIds as unknown[]).map((value) => String(value)))];
        const tasks: Task[] = [];
        for (const id of ids) {
          const task = store.taskById(auth.user.tenantId, id);
          if (!task) throw notFound(`Task ${id}`);
          assertTransition(task.status, status!);
          tasks.push(task);
        }
        const now = nowIso();
        store.transaction(() => {
          for (const task of tasks) {
            const updated: Task = {
              ...task,
              status: status!,
              updatedAt: now,
              completedAt: status === "done" ? task.completedAt ?? now : null,
            };
            store.updateTask(updated);
            recordAudit(store, {
              tenantId: task.tenantId, actorId: auth.user.id,
              action: "task.bulk_status", entityType: "task", entityId: task.id,
              detail: `${task.status} to ${status}`,
            });
          }
        });
        return {
          status: 200,
          body: { ok: true, updated: tasks.length, status },
        };
      },
    },
    {
      method: "DELETE",
      pattern: "/api/tasks/:id",
      summary: "Delete a task and its comments",
      auth: "admin",
      handler: (ctx) => {
        const auth = requireRole(ctx, "admin");
        const task = store.taskById(auth.user.tenantId, ctx.params.id!);
        if (!task) throw notFound("Task");
        store.transaction(() => {
          store.deleteTask(auth.user.tenantId, task.id);
          recordAudit(store, {
            tenantId: auth.user.tenantId, actorId: auth.user.id,
            action: "task.deleted", entityType: "task", entityId: task.id,
            detail: task.title,
          });
        });
        return { status: 200, body: { ok: true, deletedTaskId: task.id } };
      },
    },
  ];
}
