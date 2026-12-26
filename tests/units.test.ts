import assert from "node:assert/strict";
import { test } from "node:test";
import {
  hashPassword,
  issueSessionToken,
  sha256Hex,
  verifyPassword,
} from "../src/crypto.ts";
import { RateLimiter } from "../src/ratelimit.ts";
import { Router } from "../src/router.ts";
import { slugify, sanitizeSearch } from "../src/validation.ts";
import { assertTransition } from "../src/routes/taskRoutes.ts";

test("password hashing verifies and rejects wrong passwords", () => {
  const stored = hashPassword("CorrectHorse2026");
  assert.ok(stored.startsWith("scrypt$"));
  assert.equal(verifyPassword("CorrectHorse2026", stored), true);
  assert.equal(verifyPassword("WrongHorse2026", stored), false);
  assert.equal(verifyPassword("CorrectHorse2026", "garbage"), false);
  const second = hashPassword("CorrectHorse2026");
  assert.notEqual(stored, second);
});

test("session tokens are unique and hash deterministically", () => {
  const first = issueSessionToken();
  const second = issueSessionToken();
  assert.notEqual(first.token, second.token);
  assert.equal(first.tokenHash, sha256Hex(first.token));
  assert.match(first.tokenHash, /^[0-9a-f]{64}$/);
});

test("rate limiter allows a burst then refills over time", () => {
  const limiter = new RateLimiter(60);
  const start = 1_000_000;
  for (let index = 0; index < 60; index += 1) {
    assert.equal(limiter.check("client", start).allowed, true);
  }
  const blocked = limiter.check("client", start);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds >= 1);
  const later = limiter.check("client", start + 2000);
  assert.equal(later.allowed, true);
  assert.equal(limiter.check("other", start).allowed, true);
});

test("router matches params and reports allowed methods", () => {
  const router = new Router();
  router.add({
    method: "GET", pattern: "/api/tasks/:id/comments", summary: "x",
    auth: "user", handler: () => ({ status: 200, body: {} }),
  });
  const match = router.match("GET", "/api/tasks/abc-123/comments");
  assert.equal(match?.params.id, "abc-123");
  assert.equal(router.match("POST", "/api/tasks/abc/comments"), null);
  assert.deepEqual(router.allowedMethods("/api/tasks/abc/comments"), ["GET"]);
});

test("slug and search sanitising strip dangerous characters", () => {
  assert.equal(slugify("Northwind Studio!"), "northwind-studio");
  assert.equal(slugify("!!!"), "workspace");
  assert.equal(sanitizeSearch("100%_done\\"), "100done");
});

test("task transitions enforce the board rules", () => {
  assert.doesNotThrow(() => assertTransition("todo", "doing"));
  assert.doesNotThrow(() => assertTransition("done", "todo"));
  assert.throws(() => assertTransition("todo", "review"));
  assert.throws(() => assertTransition("review", "todo"));
});

test("rate limiter prunes stale buckets instead of growing forever", () => {
  const limiter = new RateLimiter(60);
  const start = 2_000_000;
  for (let index = 0; index < 10005; index += 1) {
    limiter.check(`client-${index}`, start);
  }
  assert.ok(limiter.size > 10000);
  limiter.check("fresh-client", start + 11 * 60 * 1000);
  assert.ok(limiter.size < 100);
});
