// HTTP layer on node:http. Security headers on every response, strict body
// limits, JSON only writes, request ids, rate limits and one error envelope.

import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { authenticate } from "./auth.ts";
import type { Services } from "./context.ts";
import { newId } from "./crypto.ts";
import {
  AppError,
  badRequest,
  errorEnvelope,
  internalError,
  isAppError,
  notFound,
  payloadTooLarge,
  tooManyRequests,
  unsupportedMediaType,
} from "./errors.ts";
import { logError, logRequest } from "./logger.ts";
import { RateLimiter } from "./ratelimit.ts";
import type { HandlerResult, RequestContext } from "./types.ts";

const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
  "cross-origin-resource-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "cache-control": "no-store",
};

function headerMap(req: IncomingMessage): Record<string, string | undefined> {
  const headers: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(req.headers)) {
    headers[name.toLowerCase()] = Array.isArray(value) ? value.join(", ") : value;
  }
  return headers;
}

function readBody(req: IncomingMessage, limitBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let tooLarge = false;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > limitBytes) {
        tooLarge = true;
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (tooLarge) {
        reject(payloadTooLarge(limitBytes));
        return;
      }
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", () => reject(badRequest("Could not read request body")));
  });
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders: Record<string, string>,
  requestId: string,
  corsOrigin: string,
): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    ...extraHeaders,
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "x-request-id": requestId,
    "access-control-allow-origin": corsOrigin,
    vary: "Origin",
  });
  res.end(payload);
}

export interface RunningServer {
  server: Server;
  port: number;
  url: string;
  close: () => Promise<void>;
}

export function createAppServer(services: Services): Server {
  const { store, config, metrics, router } = services;
  const generalLimiter = new RateLimiter(config.rateLimitPerMinute);
  const authLimiter = new RateLimiter(config.authRateLimitPerMinute);

  const server = createServer((req, res) => {
    void handle(req, res).catch((error: unknown) => {
      logError("unhandled", error);
      if (!res.headersSent) {
        sendJson(res, 500, errorEnvelope(internalError(), "unhandled"), {}, "unhandled", config.corsOrigin);
      }
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const started = performance.now();
    const requestId = newId();
    const method = (req.method ?? "GET").toUpperCase();
    const url = new URL(req.url ?? "/", "http://stackproof.local");
    const path = url.pathname;
    const ip = req.socket.remoteAddress ?? "unknown";
    let status = 500;
    try {
      if (method === "OPTIONS") {
        status = 204;
        res.writeHead(204, {
          ...SECURITY_HEADERS,
          "access-control-allow-origin": config.corsOrigin,
          "access-control-allow-methods": "GET, POST, PATCH, DELETE, OPTIONS",
          "access-control-allow-headers": "authorization, content-type, idempotency-key",
          "access-control-max-age": "600",
          "x-request-id": requestId,
        });
        res.end();
        return;
      }
      const isAuthPath = path.startsWith("/api/auth/login") || path.startsWith("/api/auth/register");
      const decision = generalLimiter.check(`${ip}:api`);
      if (!decision.allowed) {
        const error = tooManyRequests(decision.retryAfterSeconds);
        status = error.status;
        sendJson(res, status, errorEnvelope(error, requestId), {
          "retry-after": String(decision.retryAfterSeconds),
          "x-ratelimit-remaining": "0",
        }, requestId, config.corsOrigin);
        return;
      }
      const match = router.match(method, path);
      if (!match) {
        const allowed = router.allowedMethods(path);
        if (allowed.length > 0) {
          const error = new AppError(
            405, "method_not_allowed",
            `Method ${method} is not allowed here`,
            { allowed },
          );
          status = error.status;
          sendJson(res, status, errorEnvelope(error, requestId), {
            allow: allowed.join(", "),
          }, requestId, config.corsOrigin);
          return;
        }
        throw notFound("Route");
      }
      const headers = headerMap(req);
      let rawBody = "";
      let body: unknown = null;
      if (["POST", "PATCH", "PUT"].includes(method)) {
        const contentType = headers["content-type"] ?? "";
        rawBody = await readBody(req, config.bodyLimitBytes);
        if (rawBody.length > 0) {
          if (!contentType.toLowerCase().includes("application/json")) {
            throw unsupportedMediaType();
          }
          try {
            body = JSON.parse(rawBody) as unknown;
          } catch {
            throw badRequest("Request body is not valid JSON");
          }
        } else {
          body = {};
        }
      }
      if (isAuthPath) {
        const emailValue =
          typeof body === "object" && body !== null && "email" in body
            ? String((body as Record<string, unknown>).email ?? "").toLowerCase()
            : "";
        const authDecision = authLimiter.check(`${ip}:auth:${emailValue}`);
        if (!authDecision.allowed) {
          throw tooManyRequests(authDecision.retryAfterSeconds);
        }
      }
      const ctx: RequestContext = {
        method,
        path,
        query: url.searchParams,
        params: match.params,
        headers,
        body,
        rawBody,
        requestId,
        ip,
        auth: null,
      };
      if (match.definition.auth !== "public") {
        ctx.auth = authenticate(store, ctx);
      }
      const result: HandlerResult = await match.definition.handler(ctx);
      status = result.status;
      sendJson(res, status, result.body, {
        "x-ratelimit-remaining": String(decision.remaining),
        ...(result.headers ?? {}),
      }, requestId, config.corsOrigin);
    } catch (error) {
      if (
        error instanceof Error &&
        /UNIQUE constraint failed/.test(error.message)
      ) {
        const conflictError = new AppError(
          409, "conflict", "That record already exists",
        );
        status = conflictError.status;
        sendJson(res, status, errorEnvelope(conflictError, requestId), {}, requestId, config.corsOrigin);
      } else if (isAppError(error)) {
        status = error.status;
        const extra: Record<string, string> = {};
        if (error.status === 429) {
          const details = error.details as { retryAfterSeconds?: number } | null;
          extra["retry-after"] = String(details?.retryAfterSeconds ?? 60);
        }
        sendJson(res, status, errorEnvelope(error, requestId), extra, requestId, config.corsOrigin);
      } else {
        status = 500;
        logError(requestId, error);
        sendJson(res, status, errorEnvelope(internalError(), requestId), {}, requestId, config.corsOrigin);
      }
    } finally {
      const durationMs = performance.now() - started;
      metrics.record(status, durationMs);
      logRequest({
        requestId, method, path, status,
        durationMs: Math.round(durationMs * 100) / 100,
      });
    }
  }

  return server;
}

export function listen(services: Services): Promise<RunningServer> {
  const server = createAppServer(services);
  const { host, port } = services.config;
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      const address = server.address();
      const actualPort =
        typeof address === "object" && address !== null ? address.port : port;
      resolve({
        server,
        port: actualPort,
        url: `http://${host}:${actualPort}`,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done());
            server.closeAllConnections?.();
          }),
      });
    });
  });
}
