// One error type for the whole platform. Every failure leaves the server in
// the same envelope shape so clients never guess at error formats.

export class AppError extends Error {
  status: number;
  code: string;
  details: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.details = details ?? null;
  }
}

export function badRequest(message: string, details?: unknown): AppError {
  return new AppError(400, "bad_request", message, details);
}

export function unauthorized(message: string = "Authentication required"): AppError {
  return new AppError(401, "unauthorized", message);
}

export function forbidden(message: string = "You do not have permission for this action"): AppError {
  return new AppError(403, "forbidden", message);
}

export function notFound(what: string = "Resource"): AppError {
  return new AppError(404, "not_found", `${what} not found`);
}

export function conflict(message: string, details?: unknown): AppError {
  return new AppError(409, "conflict", message, details);
}

export function unprocessable(message: string, details?: unknown): AppError {
  return new AppError(422, "unprocessable", message, details);
}

export function tooManyRequests(retryAfterSeconds: number): AppError {
  return new AppError(429, "rate_limited", "Too many requests, slow down", {
    retryAfterSeconds,
  });
}

export function payloadTooLarge(limitBytes: number): AppError {
  return new AppError(413, "payload_too_large", `Request body exceeds ${limitBytes} bytes`);
}

export function unsupportedMediaType(): AppError {
  return new AppError(415, "unsupported_media_type", "Content type must be application/json");
}

export function internalError(): AppError {
  return new AppError(500, "internal_error", "Something went wrong on the server");
}

export interface ErrorEnvelope {
  error: {
    code: string;
    message: string;
    details: unknown;
    requestId: string;
  };
}

export function errorEnvelope(error: AppError, requestId: string): ErrorEnvelope {
  return {
    error: {
      code: error.code,
      message: error.message,
      details: error.details,
      requestId,
    },
  };
}

export function isAppError(value: unknown): value is AppError {
  return value instanceof AppError;
}
