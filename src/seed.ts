// Deterministic demo seed. Creates one workspace with members in every role,
// projects, tasks in every status and comments, through the same store and
// audit code the API uses. Safe to run twice: the second run reports exists.

import { recordAudit } from "./audit.ts";
import type { Services } from "./context.ts";
import { hashPassword, newId, nowIso } from "./crypto.ts";
import type { Comment, Project, Task, Tenant, User } from "./types.ts";

export interface SeedReport {
  created: boolean;
  workspaceSlug: string;
  users: number;
  projects: number;
  tasks: number;
  comments: number;
  demoLogin: string;
}

export const DEMO_PASSWORD = "StackProof2026";

export function seedDemo(services: Services): SeedReport {
  const { store } = services;
  const existing = store.tenantBySlug("northwind-studio");
  if (existing) {
    return {
      created: false,
      workspaceSlug: existing.slug,
      users: store.count(
        "SELECT COUNT(*) AS total FROM users WHERE tenant_id = ?", [existing.id],
      ),
      projects: store.count(
        "SELECT COUNT(*) AS total FROM projects WHERE tenant_id = ?", [existing.id],
      ),
      tasks: store.count(
        "SELECT COUNT(*) AS total FROM tasks WHERE tenant_id = ?", [existing.id],
      ),
      comments: store.count(
        "SELECT COUNT(*) AS total FROM comments WHERE tenant_id = ?", [existing.id],
      ),
      demoLogin: "owner@northwind.example",
    };
  }
  const now = nowIso();
  const tenant: Tenant = {
    id: newId(), name: "Northwind Studio", slug: "northwind-studio",
    createdAt: now, updatedAt: now,
  };
  const people: Array<[string, string, User["role"]]> = [
    ["owner@northwind.example", "Ada Owner", "owner"],
    ["admin@northwind.example", "Ben Admin", "admin"],
    ["member@northwind.example", "Mia Member", "member"],
    ["viewer@northwind.example", "Vic Viewer", "viewer"],
  ];
  const users: User[] = people.map(([email, displayName, role]) => ({
    id: newId(),
    tenantId: tenant.id,
    email,
    displayName,
    role,
    passwordHash: hashPassword(DEMO_PASSWORD),
    disabled: 0,
    createdAt: now,
    updatedAt: now,
  }));
  const projectNames: Array<[string, string]> = [
    ["Launch Website", "Public site rebuild with measured performance budgets"],
    ["Billing Service", "Invoices, receipts and reconciliation jobs"],
    ["Mobile Companion", "Offline first companion app for field teams"],
  ];
  const projects: Project[] = projectNames.map(([name, description]) => ({
    id: newId(),
    tenantId: tenant.id,
    name,
    description,
    status: "active",
    ownerId: users[0]!.id,
    createdAt: now,
    updatedAt: now,
  }));
  const taskSeeds: Array<{
    project: number; title: string; status: Task["status"];
    priority: Task["priority"]; assignee: number; due: string | null;
  }> = [
    { project: 0, title: "Design the landing hero", status: "done", priority: "high", assignee: 2, due: "2026-12-20" },
    { project: 0, title: "Wire the contact form", status: "doing", priority: "normal", assignee: 2, due: "2027-01-05" },
    { project: 0, title: "Audit accessibility", status: "review", priority: "high", assignee: 1, due: "2027-01-08" },
    { project: 0, title: "Write launch notes", status: "todo", priority: "low", assignee: 0, due: null },
    { project: 1, title: "Model invoice states", status: "done", priority: "urgent", assignee: 1, due: "2026-12-18" },
    { project: 1, title: "Add idempotent payments", status: "doing", priority: "urgent", assignee: 2, due: "2027-01-03" },
    { project: 1, title: "Reconcile nightly totals", status: "todo", priority: "normal", assignee: 1, due: "2027-01-12" },
    { project: 2, title: "Prototype offline sync", status: "review", priority: "high", assignee: 2, due: "2027-01-09" },
    { project: 2, title: "Measure cold start time", status: "todo", priority: "normal", assignee: 2, due: null },
  ];
  const tasks: Task[] = taskSeeds.map((seed) => ({
    id: newId(),
    tenantId: tenant.id,
    projectId: projects[seed.project]!.id,
    title: seed.title,
    description: `Seeded task for ${projects[seed.project]!.name}`,
    status: seed.status,
    priority: seed.priority,
    assigneeId: users[seed.assignee]!.id,
    dueDate: seed.due,
    estimateHours: 4,
    createdBy: users[0]!.id,
    createdAt: now,
    updatedAt: now,
    completedAt: seed.status === "done" ? now : null,
  }));
  const comments: Comment[] = [
    {
      id: newId(), tenantId: tenant.id, taskId: tasks[1]!.id,
      authorId: users[2]!.id,
      body: "Form validation matches the API rules now.",
      createdAt: now, updatedAt: now, editedAt: null,
    },
    {
      id: newId(), tenantId: tenant.id, taskId: tasks[5]!.id,
      authorId: users[1]!.id,
      body: "Retry safety is covered by the idempotency tests.",
      createdAt: now, updatedAt: now, editedAt: null,
    },
  ];
  store.transaction(() => {
    store.insertTenant(tenant);
    for (const user of users) store.insertUser(user);
    for (const project of projects) store.insertProject(project);
    for (const task of tasks) store.insertTask(task);
    for (const comment of comments) store.insertComment(comment);
    recordAudit(store, {
      tenantId: tenant.id, actorId: users[0]!.id, action: "workspace.seeded",
      entityType: "tenant", entityId: tenant.id,
      detail: `${projects.length} projects ${tasks.length} tasks`,
    });
  });
  return {
    created: true,
    workspaceSlug: tenant.slug,
    users: users.length,
    projects: projects.length,
    tasks: tasks.length,
    comments: comments.length,
    demoLogin: "owner@northwind.example",
  };
}
