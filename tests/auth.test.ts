import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import {
  STRONG_PASSWORD,
  addMember,
  api,
  registerWorkspace,
  startApp,
} from "./helpers.ts";
import type { TestApp } from "./helpers.ts";

let app: TestApp;

before(async () => {
  app = await startApp();
});

after(async () => {
  await app.close();
});

test("register creates a workspace owner and a working session", async () => {
  const { token, user, workspace } = await registerWorkspace(
    app, "Alpha Studio", "owner@alpha.example",
  );
  assert.equal(user.role, "owner");
  assert.equal(workspace.slug, "alpha-studio");
  const me = await api(app, "GET", "/api/auth/me", { token });
  assert.equal(me.status, 200);
  assert.equal((me.body.user as Record<string, unknown>).email, "owner@alpha.example");
});

test("register rejects weak passwords and unknown fields", async () => {
  const weak = await api(app, "POST", "/api/auth/register", {
    body: {
      workspaceName: "Beta Studio", displayName: "Bee",
      email: "bee@beta.example", password: "short",
    },
  });
  assert.equal(weak.status, 422);
  const unknown = await api(app, "POST", "/api/auth/register", {
    body: {
      workspaceName: "Beta Studio", displayName: "Bee",
      email: "bee@beta.example", password: STRONG_PASSWORD, admin: true,
    },
  });
  assert.equal(unknown.status, 422);
});

test("duplicate workspace slug conflicts", async () => {
  const again = await api(app, "POST", "/api/auth/register", {
    body: {
      workspaceName: "Alpha Studio", displayName: "Second",
      email: "second@alpha.example", password: STRONG_PASSWORD,
    },
  });
  assert.equal(again.status, 409);
});

test("login works, wrong password fails with the error envelope", async () => {
  const ok = await api(app, "POST", "/api/auth/login", {
    body: { email: "owner@alpha.example", password: STRONG_PASSWORD },
  });
  assert.equal(ok.status, 200);
  assert.ok(String(ok.body.token).startsWith("sp_"));
  const bad = await api(app, "POST", "/api/auth/login", {
    body: { email: "owner@alpha.example", password: "WrongPass2026" },
  });
  assert.equal(bad.status, 401);
  const error = bad.body.error as Record<string, unknown>;
  assert.equal(error.code, "unauthorized");
  assert.ok(error.requestId);
});

test("missing and bogus tokens are rejected", async () => {
  const missing = await api(app, "GET", "/api/projects");
  assert.equal(missing.status, 401);
  const bogus = await api(app, "GET", "/api/projects", { token: "sp_nope" });
  assert.equal(bogus.status, 401);
});

test("logout revokes the session at once", async () => {
  const login = await api(app, "POST", "/api/auth/login", {
    body: { email: "owner@alpha.example", password: STRONG_PASSWORD },
  });
  const token = String(login.body.token);
  const out = await api(app, "POST", "/api/auth/logout", { token, body: {} });
  assert.equal(out.status, 200);
  const me = await api(app, "GET", "/api/auth/me", { token });
  assert.equal(me.status, 401);
});

test("session tokens are stored hashed, never in plain text", async () => {
  const login = await api(app, "POST", "/api/auth/login", {
    body: { email: "owner@alpha.example", password: STRONG_PASSWORD },
  });
  const token = String(login.body.token);
  const rows = app.services.store.all("SELECT token_hash FROM sessions");
  assert.ok(rows.length > 0);
  for (const row of rows) {
    assert.notEqual(String(row.token_hash), token);
    assert.match(String(row.token_hash), /^[0-9a-f]{64}$/);
  }
  const users = app.services.store.all("SELECT password_hash FROM users");
  for (const row of users) {
    assert.ok(String(row.password_hash).startsWith("scrypt$"));
    assert.ok(!String(row.password_hash).includes(STRONG_PASSWORD));
  }
});

test("viewer can read but cannot write", async () => {
  const owner = await registerWorkspace(app, "Gamma Studio", "owner@gamma.example");
  const viewer = await addMember(app, owner.token, "viewer@gamma.example", "viewer");
  const read = await api(app, "GET", "/api/projects", { token: viewer.token });
  assert.equal(read.status, 200);
  const write = await api(app, "POST", "/api/projects", {
    token: viewer.token, body: { name: "Nope Project" },
  });
  assert.equal(write.status, 403);
});

test("member cannot add users, admin can, admin cannot grant admin", async () => {
  const owner = await registerWorkspace(app, "Delta Studio", "owner@delta.example");
  const member = await addMember(app, owner.token, "member@delta.example", "member");
  const denied = await api(app, "POST", "/api/users", {
    token: member.token,
    body: {
      displayName: "Sneaky", email: "sneaky@delta.example",
      password: STRONG_PASSWORD, role: "member",
    },
  });
  assert.equal(denied.status, 403);
  const admin = await addMember(app, owner.token, "admin@delta.example", "admin");
  const grantAdmin = await api(app, "POST", "/api/users", {
    token: admin.token,
    body: {
      displayName: "Second Admin", email: "admin2@delta.example",
      password: STRONG_PASSWORD, role: "admin",
    },
  });
  assert.equal(grantAdmin.status, 403);
  const grantMember = await api(app, "POST", "/api/users", {
    token: admin.token,
    body: {
      displayName: "Plain Member", email: "plain@delta.example",
      password: STRONG_PASSWORD, role: "member",
    },
  });
  assert.equal(grantMember.status, 201);
});

test("last owner cannot be demoted or disabled", async () => {
  const owner = await registerWorkspace(app, "Echo Studio", "owner@echo.example");
  const demote = await api(app, "PATCH", `/api/users/${owner.user.id}`, {
    token: owner.token, body: { role: "member" },
  });
  assert.equal(demote.status, 409);
  const disable = await api(app, "PATCH", `/api/users/${owner.user.id}`, {
    token: owner.token, body: { disabled: true },
  });
  assert.equal(disable.status, 409);
});

test("disabled member loses access immediately", async () => {
  const owner = await registerWorkspace(app, "Foxtrot Studio", "owner@foxtrot.example");
  const member = await addMember(app, owner.token, "member@foxtrot.example", "member");
  const beforeDisable = await api(app, "GET", "/api/auth/me", { token: member.token });
  assert.equal(beforeDisable.status, 200);
  const disabled = await api(app, "PATCH", `/api/users/${member.id}`, {
    token: owner.token, body: { disabled: true },
  });
  assert.equal(disabled.status, 200);
  const afterDisable = await api(app, "GET", "/api/auth/me", { token: member.token });
  assert.equal(afterDisable.status, 401);
});

test("password change revokes old sessions and issues a fresh token", async () => {
  const owner = await registerWorkspace(app, "Golf Studio", "owner@golf.example");
  const changed = await api(app, "POST", "/api/auth/password", {
    token: owner.token,
    body: { currentPassword: STRONG_PASSWORD, newPassword: "NewStack2027" },
  });
  assert.equal(changed.status, 200);
  const oldToken = await api(app, "GET", "/api/auth/me", { token: owner.token });
  assert.equal(oldToken.status, 401);
  const newToken = await api(app, "GET", "/api/auth/me", {
    token: String(changed.body.token),
  });
  assert.equal(newToken.status, 200);
  const oldLogin = await api(app, "POST", "/api/auth/login", {
    body: { email: "owner@golf.example", password: STRONG_PASSWORD },
  });
  assert.equal(oldLogin.status, 401);
});
