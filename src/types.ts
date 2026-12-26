// Shared domain types for StackProof. Erasable syntax only, so Node type
// stripping runs these sources directly with no build step and no dependency.

export type Role = "owner" | "admin" | "member" | "viewer";
export type ProjectStatus = "active" | "archived";
export type TaskStatus = "todo" | "doing" | "review" | "done";
export type TaskPriority = "low" | "normal" | "high" | "urgent";

export interface Tenant {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  updatedAt: string;
}

export interface User {
  id: string;
  tenantId: string;
  email: string;
  displayName: string;
  role: Role;
  passwordHash: string;
  disabled: number;
  createdAt: string;
  updatedAt: string;
}

export interface PublicUser {
  id: string;
  tenantId: string;
  email: string;
  displayName: string;
  role: Role;
  createdAt: string;
  updatedAt: string;
}

export interface Session {
  id: string;
  userId: string;
  tenantId: string;
  tokenHash: string;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
  lastSeenAt: string;
}

export interface Project {
  id: string;
  tenantId: string;
  name: string;
  description: string;
  status: ProjectStatus;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
}

export interface Task {
  id: string;
  tenantId: string;
  projectId: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  assigneeId: string | null;
  dueDate: string | null;
  estimateHours: number | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface Comment {
  id: string;
  tenantId: string;
  taskId: string;
  authorId: string;
  body: string;
  createdAt: string;
  updatedAt: string;
  editedAt: string | null;
}

export interface AuditEntry {
  id: string;
  tenantId: string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  detail: string;
  prevHash: string;
  hash: string;
  createdAt: string;
}

export interface IdempotencyRecord {
  id: string;
  tenantId: string;
  actorId: string;
  key: string;
  method: string;
  path: string;
  requestHash: string;
  statusCode: number;
  responseBody: string;
  createdAt: string;
}

export interface AuthContext {
  user: User;
  session: Session;
}

export interface PageQuery {
  page: number;
  pageSize: number;
  sort: string;
  order: "asc" | "desc";
  search: string;
  filters: Record<string, string>;
}

export interface PageResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface RouteDefinition {
  method: string;
  pattern: string;
  summary: string;
  auth: "public" | "user" | "admin" | "owner";
  handler: RouteHandler;
}

export interface RequestContext {
  method: string;
  path: string;
  query: URLSearchParams;
  params: Record<string, string>;
  headers: Record<string, string | undefined>;
  body: unknown;
  rawBody: string;
  requestId: string;
  ip: string;
  auth: AuthContext | null;
}

export interface HandlerResult {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
}

export type RouteHandler = (ctx: RequestContext) => HandlerResult | Promise<HandlerResult>;

export interface AppConfig {
  host: string;
  port: number;
  databasePath: string;
  sessionTtlHours: number;
  rateLimitPerMinute: number;
  authRateLimitPerMinute: number;
  bodyLimitBytes: number;
  corsOrigin: string;
}

export interface StatsSummary {
  projects: number;
  archivedProjects: number;
  tasks: number;
  tasksByStatus: Record<string, number>;
  tasksByPriority: Record<string, number>;
  overdueTasks: number;
  comments: number;
  users: number;
  completionRate: number;
}

export function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    tenantId: user.tenantId,
    email: user.email,
    displayName: user.displayName,
    role: user.role,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export const ROLES: Role[] = ["owner", "admin", "member", "viewer"];
export const PROJECT_STATUSES: ProjectStatus[] = ["active", "archived"];
export const TASK_STATUSES: TaskStatus[] = ["todo", "doing", "review", "done"];
export const TASK_PRIORITIES: TaskPriority[] = ["low", "normal", "high", "urgent"];

export const ROLE_RANK: Record<Role, number> = {
  viewer: 1,
  member: 2,
  admin: 3,
  owner: 4,
};

export function roleAtLeast(role: Role, minimum: Role): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[minimum];
}
