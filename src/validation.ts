// Hand written validation with field level messages. No schema library, so
// every rule here is visible, tested and honest about what it accepts.

import { unprocessable } from "./errors.ts";

export interface FieldIssue {
  field: string;
  message: string;
}

export class Validator {
  issues: FieldIssue[] = [];

  add(field: string, message: string): void {
    this.issues.push({ field, message });
  }

  get valid(): boolean {
    return this.issues.length === 0;
  }

  throwIfInvalid(): void {
    if (!this.valid) {
      throw unprocessable("Validation failed", { fields: this.issues });
    }
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function requireObject(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw unprocessable("Request body must be a JSON object", {
      fields: [{ field: "body", message: "must be an object" }],
    });
  }
  return value;
}

export function rejectUnknownFields(
  validator: Validator,
  body: Record<string, unknown>,
  allowed: string[],
): void {
  for (const key of Object.keys(body)) {
    if (!allowed.includes(key)) {
      validator.add(key, "unknown field");
    }
  }
}

export function readString(
  validator: Validator,
  body: Record<string, unknown>,
  field: string,
  options: { required?: boolean; min?: number; max?: number; trim?: boolean } = {},
): string | undefined {
  const raw = body[field];
  if (raw === undefined || raw === null) {
    if (options.required) validator.add(field, "is required");
    return undefined;
  }
  if (typeof raw !== "string") {
    validator.add(field, "must be a string");
    return undefined;
  }
  const value = options.trim === false ? raw : raw.trim();
  const min = options.min ?? 0;
  const max = options.max ?? 10000;
  if (value.length < min) validator.add(field, `must be at least ${min} characters`);
  if (value.length > max) validator.add(field, `must be at most ${max} characters`);
  return value;
}

export function readEmail(
  validator: Validator,
  body: Record<string, unknown>,
  field: string = "email",
  required: boolean = true,
): string | undefined {
  const value = readString(validator, body, field, { required, min: 3, max: 254 });
  if (value === undefined) return undefined;
  const normalized = value.toLowerCase();
  const pattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!pattern.test(normalized)) {
    validator.add(field, "must be a valid email address");
    return undefined;
  }
  return normalized;
}

export function readPassword(
  validator: Validator,
  body: Record<string, unknown>,
  field: string = "password",
): string | undefined {
  const value = readString(validator, body, field, {
    required: true,
    min: 10,
    max: 200,
    trim: false,
  });
  if (value === undefined) return undefined;
  if (!/[a-z]/.test(value)) validator.add(field, "must contain a lowercase letter");
  if (!/[A-Z]/.test(value)) validator.add(field, "must contain an uppercase letter");
  if (!/[0-9]/.test(value)) validator.add(field, "must contain a digit");
  return value;
}

export function readEnum<T extends string>(
  validator: Validator,
  body: Record<string, unknown>,
  field: string,
  allowed: readonly T[],
  options: { required?: boolean; fallback?: T } = {},
): T | undefined {
  const raw = body[field];
  if (raw === undefined || raw === null) {
    if (options.required) validator.add(field, "is required");
    return options.fallback;
  }
  if (typeof raw !== "string" || !allowed.includes(raw as T)) {
    validator.add(field, `must be one of ${allowed.join(", ")}`);
    return undefined;
  }
  return raw as T;
}

export function readNumber(
  validator: Validator,
  body: Record<string, unknown>,
  field: string,
  options: { min?: number; max?: number; integer?: boolean } = {},
): number | null | undefined {
  const raw = body[field];
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    validator.add(field, "must be a number");
    return undefined;
  }
  if (options.integer && !Number.isInteger(raw)) {
    validator.add(field, "must be a whole number");
  }
  if (options.min !== undefined && raw < options.min) {
    validator.add(field, `must be at least ${options.min}`);
  }
  if (options.max !== undefined && raw > options.max) {
    validator.add(field, `must be at most ${options.max}`);
  }
  return raw;
}

export function readBoolean(
  validator: Validator,
  body: Record<string, unknown>,
  field: string,
): boolean | undefined {
  const raw = body[field];
  if (raw === undefined) return undefined;
  if (typeof raw !== "boolean") {
    validator.add(field, "must be true or false");
    return undefined;
  }
  return raw;
}

export function readDate(
  validator: Validator,
  body: Record<string, unknown>,
  field: string,
): string | null | undefined {
  const raw = body[field];
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    validator.add(field, "must be a date in YYYY-MM-DD form");
    return undefined;
  }
  const parsed = new Date(`${raw}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== raw) {
    validator.add(field, "must be a real calendar date");
    return undefined;
  }
  return raw;
}

export function readUuidLike(
  validator: Validator,
  body: Record<string, unknown>,
  field: string,
  required: boolean = false,
): string | null | undefined {
  const raw = body[field];
  if (raw === undefined) {
    if (required) validator.add(field, "is required");
    return undefined;
  }
  if (raw === null) return null;
  if (typeof raw !== "string" || raw.trim().length < 8 || raw.trim().length > 80) {
    validator.add(field, "must be an identifier string");
    return undefined;
  }
  return raw.trim();
}

export function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug.length > 0 ? slug : "workspace";
}

export function sanitizeSearch(value: string): string {
  return value.replace(/[%_\\]/g, "").trim().slice(0, 120);
}
