// Test helper that starts the real application on an ephemeral port with an
// in memory database. No mocks anywhere in this suite.

import { buildServices } from "../src/app.ts";
import { listen } from "../src/http.ts";
import type { RunningServer } from "../src/http.ts";
import type { Services } from "../src/context.ts";

process.env.STACKPROOF_QUIET = "1";

export interface TestApp {
  services: Services;
  running: RunningServer;
  base: string;
  close: () => Promise<void>;
}

export async function startApp(
  overrides: Record<string, unknown> = {},
): Promise<TestApp> {
  const services = buildServices({
    databasePath: ":memory:",
    port: 0,
    host: "127.0.0.1",
    rateLimitPerMinute: 10000,
    authRateLimitPerMinute: 1000,
    ...overrides,
  });
  const running = await listen(services);
  return {
    services,
    running,
    base: running.url,
    close: async () => {
      await running.close();
      services.store.close();
    },
  };
}

export interface ApiResponse {
  status: number;
  body: Record<string, unknown>;
  headers: Headers;
}

export async function api(
  app: TestApp,
  method: string,
  path: string,
  options: {
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
    rawBody?: string;
    contentType?: string;
  } = {},
): Promise<ApiResponse> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  let payload: string | undefined;
  if (options.rawBody !== undefined) {
    payload = options.rawBody;
    headers["content-type"] = options.contentType ?? "application/json";
  } else if (options.body !== undefined) {
    payload = JSON.stringify(options.body);
    headers["content-type"] = options.contentType ?? "application/json";
  }
  const response = await fetch(`${app.base}${path}`, {
    method,
    headers,
    body: payload,
  });
  const text = await response.text();
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    body = { raw: text };
  }
  return { status: response.status, body, headers: response.headers };
}

export const STRONG_PASSWORD = "StackProof2026";

export async function registerWorkspace(
  app: TestApp,
  workspaceName: string,
  email: string,
): Promise<{ token: string; user: Record<string, unknown>; workspace: Record<string, unknown> }> {
  const response = await api(app, "POST", "/api/auth/register", {
    body: {
      workspaceName,
      displayName: "Test Owner",
      email,
      password: STRONG_PASSWORD,
    },
  });
  if (response.status !== 201) {
    throw new Error(`register failed ${response.status} ${JSON.stringify(response.body)}`);
  }
  return {
    token: String(response.body.token),
    user: response.body.user as Record<string, unknown>,
    workspace: response.body.workspace as Record<string, unknown>,
  };
}

export async function addMember(
  app: TestApp,
  ownerToken: string,
  email: string,
  role: string,
): Promise<{ id: string; token: string }> {
  const created = await api(app, "POST", "/api/users", {
    token: ownerToken,
    body: {
      displayName: `Member ${role}`,
      email,
      password: STRONG_PASSWORD,
      role,
    },
  });
  if (created.status !== 201) {
    throw new Error(`add member failed ${created.status} ${JSON.stringify(created.body)}`);
  }
  const login = await api(app, "POST", "/api/auth/login", {
    body: { email, password: STRONG_PASSWORD },
  });
  if (login.status !== 200) {
    throw new Error(`member login failed ${login.status}`);
  }
  const user = created.body.user as Record<string, unknown>;
  return { id: String(user.id), token: String(login.body.token) };
}

export async function createProject(
  app: TestApp,
  token: string,
  name: string = "Launch Website",
): Promise<Record<string, unknown>> {
  const response = await api(app, "POST", "/api/projects", {
    token,
    body: { name, description: "A real test project" },
  });
  if (response.status !== 201) {
    throw new Error(`project failed ${response.status} ${JSON.stringify(response.body)}`);
  }
  return response.body.project as Record<string, unknown>;
}

export async function createTask(
  app: TestApp,
  token: string,
  projectId: string,
  title: string = "Ship the slice",
  extra: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  const response = await api(app, "POST", `/api/projects/${projectId}/tasks`, {
    token,
    body: { title, ...extra },
  });
  if (response.status !== 201) {
    throw new Error(`task failed ${response.status} ${JSON.stringify(response.body)}`);
  }
  return response.body.task as Record<string, unknown>;
}
