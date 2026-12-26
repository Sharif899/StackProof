import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { verifyChain } from "../src/audit.ts";
import { seedDemo } from "../src/seed.ts";
import {
  addMember,
  api,
  createProject,
  registerWorkspace,
  startApp,
} from "./helpers.ts";
import type { TestApp } from "./helpers.ts";

let app: TestApp;
let ownerToken: string;

before(async () => {
  app = await startApp();
  const owner = await registerWorkspace(app, "November Studio", "owner@november.example");
  ownerToken = owner.token;
  await createProject(app, ownerToken, "Audited Project");
});

after(async () => {
  await app.close();
});

test("health and catalogue describe the live route table", async () => {
  const health = await api(app, "GET", "/api/health");
  assert.equal(health.status, 200);
  assert.equal(health.body.ok, true);
  assert.equal(health.body.routes, 38);
  const catalogue = await api(app, "GET", "/api/catalogue");
  assert.equal(catalogue.status, 200);
  assert.equal(catalogue.body.openapi, "3.1.0");
  const paths = catalogue.body.paths as Record<string, unknown>;
  assert.ok(paths["/api/projects"]);
  assert.ok(paths["/api/tasks/{id}"]);
  const summary = await api(app, "GET", "/api/catalogue/summary");
  assert.equal(summary.body.routes, 38);
});

test("security headers ride on every response", async () => {
  const health = await api(app, "GET", "/api/health");
  assert.equal(health.headers.get("x-content-type-options"), "nosniff");
  assert.equal(health.headers.get("x-frame-options"), "DENY");
  assert.ok(health.headers.get("content-security-policy"));
  assert.ok(health.headers.get("x-request-id"));
  assert.equal(health.headers.get("cache-control"), "no-store");
});

test("unknown routes and wrong methods use the envelope", async () => {
  const missing = await api(app, "GET", "/api/nope");
  assert.equal(missing.status, 404);
  assert.equal(
    (missing.body.error as Record<string, unknown>).code, "not_found",
  );
  const wrong = await api(app, "PUT", "/api/projects", { token: ownerToken, body: {} });
  assert.equal(wrong.status, 405);
  assert.ok(wrong.headers.get("allow")?.includes("GET"));
});

test("malformed JSON and wrong content type are rejected cleanly", async () => {
  const malformed = await api(app, "POST", "/api/projects", {
    token: ownerToken, rawBody: "{not json",
  });
  assert.equal(malformed.status, 400);
  const plain = await api(app, "POST", "/api/projects", {
    token: ownerToken, rawBody: "name=hello", contentType: "text/plain",
  });
  assert.equal(plain.status, 415);
});

test("audit chain verifies and tampering is detected", async () => {
  const verify = await api(app, "GET", "/api/audit/verify", { token: ownerToken });
  assert.equal(verify.status, 200);
  const chain = verify.body.chain as Record<string, unknown>;
  assert.equal(chain.valid, true);
  assert.ok(Number(chain.entries) >= 2);
  const listed = await api(app, "GET", "/api/audit?pageSize=5", { token: ownerToken });
  assert.equal(listed.status, 200);
  assert.ok(Number(listed.body.total) >= 2);
  const tenantId = String(chain.tenantId);
  app.services.store.run(
    "UPDATE audit_log SET detail = 'tampered' WHERE tenant_id = ? AND action = 'project.created'",
    [tenantId],
  );
  const broken = verifyChain(app.services.store, tenantId);
  assert.equal(broken.valid, false);
  assert.ok(broken.brokenAtEntryId);
});

test("audit and metrics need admin role", async () => {
  const member = await addMember(app, ownerToken, "member@november.example", "member");
  const audit = await api(app, "GET", "/api/audit", { token: member.token });
  assert.equal(audit.status, 403);
  const metrics = await api(app, "GET", "/api/metrics", { token: member.token });
  assert.equal(metrics.status, 403);
  const ownerMetrics = await api(app, "GET", "/api/metrics", { token: ownerToken });
  assert.equal(ownerMetrics.status, 200);
  const snapshot = ownerMetrics.body.metrics as Record<string, unknown>;
  assert.ok(Number(snapshot.requests) > 0);
});

test("seed loads once and reports honestly the second time", async () => {
  const fresh = await startApp();
  try {
    const first = seedDemo(fresh.services);
    assert.equal(first.created, true);
    assert.equal(first.users, 4);
    assert.equal(first.projects, 3);
    assert.equal(first.tasks, 9);
    const second = seedDemo(fresh.services);
    assert.equal(second.created, false);
    assert.equal(second.tasks, 9);
    const login = await api(fresh, "POST", "/api/auth/login", {
      body: { email: "owner@northwind.example", password: "StackProof2026" },
    });
    assert.equal(login.status, 200);
    const stats = await api(fresh, "GET", "/api/stats", {
      token: String(login.body.token),
    });
    const summary = stats.body.stats as Record<string, unknown>;
    assert.equal(summary.tasks, 9);
    assert.equal(summary.users, 4);
  } finally {
    await fresh.close();
  }
});

test("rate limiting returns 429 with retry guidance", async () => {
  const limited = await startApp({ authRateLimitPerMinute: 3, rateLimitPerMinute: 1000 });
  try {
    let lastStatus = 0;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const response = await api(limited, "POST", "/api/auth/login", {
        body: { email: "nobody@example.com", password: "Whatever2026" },
      });
      lastStatus = response.status;
      if (response.status === 429) {
        assert.ok(response.headers.get("retry-after"));
        break;
      }
    }
    assert.equal(lastStatus, 429);
  } finally {
    await limited.close();
  }
});

test("oversized bodies are refused with 413", async () => {
  const small = await startApp({ bodyLimitBytes: 1024 });
  try {
    const owner = await registerWorkspace(small, "Oscar Studio", "owner@oscar.example");
    const response = await api(small, "POST", "/api/projects", {
      token: owner.token,
      body: { name: "Big Project", description: "x".repeat(5000) },
    });
    assert.equal(response.status, 413);
  } finally {
    await small.close();
  }
});
