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
let otherToken: string;

before(async () => {
  app = await startApp();
  const owner = await registerWorkspace(app, "Hotel Studio", "owner@hotel.example");
  ownerToken = owner.token;
  const other = await registerWorkspace(app, "India Studio", "owner@india.example");
  otherToken = other.token;
});

after(async () => {
  await app.close();
});

test("project create read update archive flow", async () => {
  const project = await createProject(app, ownerToken, "Launch Website");
  assert.equal(project.status, "active");
  assert.equal(project.taskCount, 0);
  const read = await api(app, "GET", `/api/projects/${project.id}`, { token: ownerToken });
  assert.equal(read.status, 200);
  const updated = await api(app, "PATCH", `/api/projects/${project.id}`, {
    token: ownerToken, body: { status: "archived" },
  });
  assert.equal(updated.status, 200);
  assert.equal(
    (updated.body.project as Record<string, unknown>).status, "archived",
  );
  const blocked = await api(app, "POST", `/api/projects/${project.id}/tasks`, {
    token: ownerToken, body: { title: "Too late task" },
  });
  assert.equal(blocked.status, 409);
});

test("tenant isolation hides other workspace projects and tasks", async () => {
  const project = await createProject(app, ownerToken, "Secret Roadmap");
  const task = await createTask(app, ownerToken, String(project.id), "Hidden task");
  const readProject = await api(app, "GET", `/api/projects/${project.id}`, {
    token: otherToken,
  });
  assert.equal(readProject.status, 404);
  const readTask = await api(app, "GET", `/api/tasks/${task.id}`, { token: otherToken });
  assert.equal(readTask.status, 404);
  const list = await api(app, "GET", "/api/projects?search=Secret", { token: otherToken });
  assert.equal(list.status, 200);
  assert.equal(list.body.total, 0);
  const patch = await api(app, "PATCH", `/api/projects/${project.id}`, {
    token: otherToken, body: { name: "Hijacked Name" },
  });
  assert.equal(patch.status, 404);
});

test("pagination filtering sorting and search behave", async () => {
  const owner = await registerWorkspace(app, "Juliett Studio", "owner@juliett.example");
  for (let index = 0; index < 7; index += 1) {
    await createProject(app, owner.token, `Project ${index} Alpha`);
  }
  await createProject(app, owner.token, "Zulu Beta");
  const pageOne = await api(app, "GET", "/api/projects?page=1&pageSize=3&sort=name&order=asc", {
    token: owner.token,
  });
  assert.equal(pageOne.status, 200);
  assert.equal(pageOne.body.total, 8);
  assert.equal(pageOne.body.totalPages, 3);
  assert.equal((pageOne.body.items as unknown[]).length, 3);
  const pageThree = await api(app, "GET", "/api/projects?page=3&pageSize=3&sort=name&order=asc", {
    token: owner.token,
  });
  assert.equal((pageThree.body.items as unknown[]).length, 2);
  const searched = await api(app, "GET", "/api/projects?search=Zulu", { token: owner.token });
  assert.equal(searched.body.total, 1);
  const badSort = await api(app, "GET", "/api/projects?sort=password_hash", {
    token: owner.token,
  });
  assert.equal(badSort.status, 400);
  const badStatus = await api(app, "GET", "/api/projects?status=deleted", {
    token: owner.token,
  });
  assert.equal(badStatus.status, 409);
});

test("idempotency key replays the same response and rejects reuse", async () => {
  const headers = { "idempotency-key": "project-create-key-1" };
  const first = await api(app, "POST", "/api/projects", {
    token: ownerToken, headers, body: { name: "Idempotent Project" },
  });
  assert.equal(first.status, 201);
  const replay = await api(app, "POST", "/api/projects", {
    token: ownerToken, headers, body: { name: "Idempotent Project" },
  });
  assert.equal(replay.status, 201);
  assert.equal(replay.headers.get("idempotency-replayed"), "true");
  assert.deepEqual(replay.body, first.body);
  const list = await api(app, "GET", "/api/projects?search=Idempotent", {
    token: ownerToken,
  });
  assert.equal(list.body.total, 1);
  const reuse = await api(app, "POST", "/api/projects", {
    token: ownerToken, headers, body: { name: "Different Project" },
  });
  assert.equal(reuse.status, 409);
});

test("member cannot delete a project, admin can", async () => {
  const owner = await registerWorkspace(app, "Kilo Studio", "owner@kilo.example");
  const member = await addMember(app, owner.token, "member@kilo.example", "member");
  const admin = await addMember(app, owner.token, "admin@kilo.example", "admin");
  const project = await createProject(app, owner.token, "Disposable Project");
  const denied = await api(app, "DELETE", `/api/projects/${project.id}`, {
    token: member.token,
  });
  assert.equal(denied.status, 403);
  const removed = await api(app, "DELETE", `/api/projects/${project.id}`, {
    token: admin.token,
  });
  assert.equal(removed.status, 200);
  const gone = await api(app, "GET", `/api/projects/${project.id}`, { token: owner.token });
  assert.equal(gone.status, 404);
});

test("validation reports field level issues", async () => {
  const response = await api(app, "POST", "/api/projects", {
    token: ownerToken, body: { name: "x" },
  });
  assert.equal(response.status, 422);
  const error = response.body.error as Record<string, unknown>;
  const details = error.details as Record<string, unknown>;
  const fields = details.fields as Array<Record<string, unknown>>;
  assert.equal(fields[0]?.field, "name");
});
