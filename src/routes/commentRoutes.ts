// Comment routes. Authors edit their own comments, admins can remove any
// comment in the workspace, viewers can read but never write.

import { recordAudit } from "../audit.ts";
import { requireAuth, requireWritable } from "../auth.ts";
import type { Services } from "../context.ts";
import { newId, nowIso } from "../crypto.ts";
import { forbidden, notFound } from "../errors.ts";
import { withIdempotency } from "../idempotency.ts";
import { buildListQuery, pageResult, parsePageQuery } from "../pagination.ts";
import type { ListSpec } from "../pagination.ts";
import { commentFromRow } from "../store.ts";
import type { Comment, RouteDefinition } from "../types.ts";
import { roleAtLeast } from "../types.ts";
import {
  Validator,
  readString,
  rejectUnknownFields,
  requireObject,
} from "../validation.ts";

const COMMENT_LIST: ListSpec = {
  sortable: { createdAt: "created_at", updatedAt: "updated_at" },
  filterable: { authorId: "author_id" },
  searchable: ["body"],
  defaultSort: "createdAt",
};

export function commentRoutes(services: Services): RouteDefinition[] {
  const { store } = services;
  return [
    {
      method: "GET",
      pattern: "/api/tasks/:id/comments",
      summary: "List comments on a task with pagination and search",
      auth: "user",
      handler: (ctx) => {
        const auth = requireAuth(ctx);
        const task = store.taskById(auth.user.tenantId, ctx.params.id!);
        if (!task) throw notFound("Task");
        const page = parsePageQuery(ctx.query, COMMENT_LIST);
        if (ctx.query.get("order") === null) page.order = "asc";
        const built = buildListQuery(
          page,
          COMMENT_LIST,
          "tenant_id = ? AND task_id = ?",
          [auth.user.tenantId, task.id],
        );
        const total = store.count(
          `SELECT COUNT(*) AS total FROM comments WHERE ${built.whereSql}`,
          built.params,
        );
        const rows = store.all(
          `SELECT * FROM comments WHERE ${built.whereSql}
            ORDER BY ${built.orderSql} LIMIT ? OFFSET ?`,
          [...built.params, built.limit, built.offset],
        );
        const items = rows.map(commentFromRow);
        return { status: 200, body: pageResult(items, total, page) };
      },
    },
    {
      method: "POST",
      pattern: "/api/tasks/:id/comments",
      summary: "Add a comment to a task, safe to retry with an idempotency key",
      auth: "user",
      handler: (ctx) =>
        withIdempotency(store, ctx, () => {
          const auth = requireWritable(ctx);
          const task = store.taskById(auth.user.tenantId, ctx.params.id!);
          if (!task) throw notFound("Task");
          const body = requireObject(ctx.body);
          const validator = new Validator();
          rejectUnknownFields(validator, body, ["body"]);
          const text = readString(validator, body, "body", {
            required: true, min: 1, max: 4000,
          });
          validator.throwIfInvalid();
          const now = nowIso();
          const comment: Comment = {
            id: newId(),
            tenantId: auth.user.tenantId,
            taskId: task.id,
            authorId: auth.user.id,
            body: text!,
            createdAt: now,
            updatedAt: now,
            editedAt: null,
          };
          store.transaction(() => {
            store.insertComment(comment);
            recordAudit(store, {
              tenantId: comment.tenantId, actorId: auth.user.id,
              action: "comment.created", entityType: "comment",
              entityId: comment.id, detail: `task ${task.id}`,
            });
          });
          return { status: 201, body: { comment } };
        }),
    },
    {
      method: "PATCH",
      pattern: "/api/comments/:id",
      summary: "Edit your own comment",
      auth: "user",
      handler: (ctx) => {
        const auth = requireWritable(ctx);
        const comment = store.commentById(auth.user.tenantId, ctx.params.id!);
        if (!comment) throw notFound("Comment");
        if (comment.authorId !== auth.user.id && !roleAtLeast(auth.user.role, "admin")) {
          throw forbidden("Only the author or an admin can edit this comment");
        }
        const body = requireObject(ctx.body);
        const validator = new Validator();
        rejectUnknownFields(validator, body, ["body"]);
        const text = readString(validator, body, "body", {
          required: true, min: 1, max: 4000,
        });
        validator.throwIfInvalid();
        const now = nowIso();
        const updated: Comment = {
          ...comment, body: text!, updatedAt: now, editedAt: now,
        };
        store.transaction(() => {
          store.updateComment(updated);
          recordAudit(store, {
            tenantId: updated.tenantId, actorId: auth.user.id,
            action: "comment.updated", entityType: "comment",
            entityId: updated.id,
          });
        });
        return { status: 200, body: { comment: updated } };
      },
    },
    {
      method: "DELETE",
      pattern: "/api/comments/:id",
      summary: "Delete your own comment, admins can delete any",
      auth: "user",
      handler: (ctx) => {
        const auth = requireWritable(ctx);
        const comment = store.commentById(auth.user.tenantId, ctx.params.id!);
        if (!comment) throw notFound("Comment");
        if (comment.authorId !== auth.user.id && !roleAtLeast(auth.user.role, "admin")) {
          throw forbidden("Only the author or an admin can delete this comment");
        }
        store.transaction(() => {
          store.deleteComment(auth.user.tenantId, comment.id);
          recordAudit(store, {
            tenantId: auth.user.tenantId, actorId: auth.user.id,
            action: "comment.deleted", entityType: "comment",
            entityId: comment.id,
          });
        });
        return { status: 200, body: { ok: true, deletedCommentId: comment.id } };
      },
    },
  ];
}
