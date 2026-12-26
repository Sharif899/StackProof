// OpenAPI style catalogue generated from the live route table. It is a
// catalogue, not a hand maintained second copy, so it stays true by design.

import type { RouteDefinition } from "./types.ts";

function toOpenApiPath(pattern: string): string {
  return pattern.replace(/:([A-Za-z0-9_]+)/g, "{$1}");
}

function pathParameters(pattern: string): Record<string, unknown>[] {
  const names = [...pattern.matchAll(/:([A-Za-z0-9_]+)/g)].map((match) => match[1] ?? "");
  return names.map((name) => ({
    name,
    in: "path",
    required: true,
    schema: { type: "string" },
  }));
}

export function buildCatalogue(routes: RouteDefinition[]): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const route of routes) {
    const path = toOpenApiPath(route.pattern);
    if (!paths[path]) paths[path] = {};
    const operation: Record<string, unknown> = {
      summary: route.summary,
      parameters: pathParameters(route.pattern),
      responses: {
        "200": { description: "Success" },
        "201": { description: "Created" },
        "400": { description: "Bad request" },
        "401": { description: "Authentication required" },
        "403": { description: "Forbidden" },
        "404": { description: "Not found" },
        "409": { description: "Conflict" },
        "422": { description: "Validation failed" },
        "429": { description: "Rate limited" },
      },
    };
    if (route.auth !== "public") {
      operation.security = [{ bearerAuth: [] }];
      operation["x-required-role"] = route.auth;
    }
    if (["POST", "PATCH", "PUT"].includes(route.method)) {
      operation.requestBody = {
        required: true,
        content: {
          "application/json": { schema: { type: "object" } },
        },
      };
    }
    paths[path]![route.method.toLowerCase()] = operation;
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "StackProof API",
      version: "1.0.0",
      description:
        "Tenant isolated project and task platform with role based access, idempotency keys and a tamper evident audit chain.",
      license: { name: "MIT" },
    },
    servers: [{ url: "http://127.0.0.1:4173" }],
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer" },
      },
    },
    paths,
  };
}

export function catalogueSummary(routes: RouteDefinition[]): Record<string, unknown> {
  const byMethod: Record<string, number> = {};
  for (const route of routes) {
    byMethod[route.method] = (byMethod[route.method] ?? 0) + 1;
  }
  return { routes: routes.length, byMethod };
}
