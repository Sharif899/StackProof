import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import {
  addMember,
  api,
  createProject,
  createTask,
  registerWorkspace,
  startApp,
} from "./helpers.ts";
import type { TestApp } from "./helpers.ts";

let app: TestApp;
let ownerToken: string;
let projectId: string;

before(async () => {
  app = await startApp();
  const owner = await registerWorkspace(app, "Lima Studio", "owner@lima.example");
  ownerToken = owner.token;
  const project = await createProject(app, ownerToken, "Delivery Board");
  projectId = String(project.id);
});

after(async () => {
  await app.close();
});

test("task lifecycle with checked transitions and completion time", async () => {
  const task = await createTask(app, ownerToken, projectId, "Build the slice");
  assert.equal(task.status, "todo");
  assert.equal(task.completedAt, null);
  const illegal = await api(app, "PATCH", `/api/tasks/${task.id}`, {
    token: ownerToken, body: { status: "review" },
  });
  assert.equal(illegal.status, 409);
  const doing = await api(app, "PATCH", `/api/tasks/${task.id}`, {
    token: ownerToken, body: { status: "doing" },
  });
  assert.equal(doing.status, 200);
  const review = await api(app, "PATCH", `/api/tasks/${task.id}`, {
    token: ownerToken, body: { status: "review" },
  });
  assert.equal(review.status, 200);
  const done = await api(app, "PATCH", `/api/tasks/${task.id}`, {
    token: ownerToken, body: { status: "done" },
  });
  assert.equal(done.status, 200);
  assert.ok((done.body.task as Record<string, unknown>).completedAt);
  const reopened = await api(app, "PATCH", `/api/tasks/${task.id}`, {
    token: ownerToken, body: { status: "doing" },
  });
  assert.equal(
    (reopened.body.task as Record<string, unknown>).completedAt, null,
  );
});

test("assignee must belong to the workspace", async () => {
  const member = await addMember(app, ownerToken, "member@lima.example", "member");
  const assigned = await createTask(app, ownerToken, projectId, "Assigned task", {
    assigneeId: member.id,
  });
  assert.equal(assigned.assigneeId, member.id);
  const outsider = await registerWorkspace(app, "Mike Studio", "owner@mike.example");
  const rejected = await api(app, "POST", `/api/projects/${projectId}/tasks`, {
    token: ownerToken,
    body: { title: "Cross tenant assign", assigneeId: outsider.user.id },
  });
  assert.equal(rejected.status, 422);
});

test("due dates validate and overdue is computed", async () => {
  const bad = await api(app, "POST", `/api/projects/${projectId}/tasks`, {
    token: ownerToken, body: { title: "Bad date task", dueDate: "2026-02-30" },
  });
  assert.equal(bad.status, 422);
  const overdue = await createTask(app, ownerToken, projectId, "Old task", {
    dueDate: "2020-01-01",
  });
  assert.equal(overdue.overdue, true);
  const future = await createTask(app, ownerToken, projectId, "Future task", {
    dueDate: "2999-01-01",
  });
  assert.equal(future.overdue, false);
});

test("task filters search and bulk status", async () => {
  const first = await createTask(app, ownerToken, projectId, "Bulk alpha", {
    priority: "urgent",
  });
  const second = await createTask(app, ownerToken, projectId, "Bulk beta", {
    priority: "low",
  });
  const filtered = await api(app, "GET", "/api/tasks?priority=urgent&search=Bulk", {
    token: ownerToken,
  });
  assert.equal(filtered.body.total, 1);
  const bulk = await api(app, "POST", "/api/tasks/bulk-status", {
    token: ownerToken,
    body: { taskIds: [first.id, second.id], status: "doing" },
  });
  assert.equal(bulk.status, 200);
  assert.equal(bulk.body.updated, 2);
  const badBulk = await api(app, "POST", "/api/tasks/bulk-status", {
    token: ownerToken,
    body: { taskIds: [first.id, "missing-task-id"], status: "done" },
  });
  assert.equal(badBulk.status, 404);
  const check = await api(app, "GET", `/api/tasks/${first.id}`, { token: ownerToken });
  assert.equal((check.body.task as Record<string, unknown>).status, "doing");
});

test("comments create edit delete with author rules", async () => {
  const task = await createTask(app, ownerToken, projectId, "Discussed task");
  const member = await addMember(app, ownerToken, "commenter@lima.example", "member");
  const other = await addMember(app, ownerToken, "other@lima.example", "member");
  const created = await api(app, "POST", `/api/tasks/${task.id}/comments`, {
    token: member.token, body: { body: "First note on this task" },
  });
  assert.equal(created.status, 201);
  const comment = created.body.comment as Record<string, unknown>;
  const foreignEdit = await api(app, "PATCH", `/api/comments/${comment.id}`, {
    token: other.token, body: { body: "Hijacked note" },
  });
  assert.equal(foreignEdit.status, 403);
  const edited = await api(app, "PATCH", `/api/comments/${comment.id}`, {
    token: member.token, body: { body: "Edited note on this task" },
  });
  assert.equal(edited.status, 200);
  assert.ok((edited.body.comment as Record<string, unknown>).editedAt);
  const listed = await api(app, "GET", `/api/tasks/${task.id}/comments`, {
    token: ownerToken,
  });
  assert.equal(listed.body.total, 1);
  const removed = await api(app, "DELETE", `/api/comments/${comment.id}`, {
    token: ownerToken,
  });
  assert.equal(removed.status, 200);
});

test("stats and search reflect live rows", async () => {
  const stats = await api(app, "GET", "/api/stats", { token: ownerToken });
  assert.equal(stats.status, 200);
  const summary = stats.body.stats as Record<string, unknown>;
  assert.ok(Number(summary.tasks) >= 5);
  assert.ok(Number(summary.projects) >= 1);
  const search = await api(app, "GET", "/api/search?q=Bulk", { token: ownerToken });
  assert.equal(search.status, 200);
  assert.ok(Number(search.body.total) >= 2);
});
