// SQLite storage through the Node builtin node:sqlite module. Every query is
// parameterised. Tenant scope is part of every lookup, so one workspace can
// never read another workspace row by guessing an id.

import { DatabaseSync } from "node:sqlite";
import type {
  AuditEntry,
  Comment,
  IdempotencyRecord,
  Project,
  Session,
  Task,
  Tenant,
  User,
} from "./types.ts";

type Row = Record<string, unknown>;

function str(row: Row, key: string): string {
  return String(row[key] ?? "");
}

function strOrNull(row: Row, key: string): string | null {
  const value = row[key];
  return value === null || value === undefined ? null : String(value);
}

function num(row: Row, key: string): number {
  return Number(row[key] ?? 0);
}

function numOrNull(row: Row, key: string): number | null {
  const value = row[key];
  return value === null || value === undefined ? null : Number(value);
}

export function tenantFromRow(row: Row): Tenant {
  return {
    id: str(row, "id"),
    name: str(row, "name"),
    slug: str(row, "slug"),
    createdAt: str(row, "created_at"),
    updatedAt: str(row, "updated_at"),
  };
}

export function userFromRow(row: Row): User {
  return {
    id: str(row, "id"),
    tenantId: str(row, "tenant_id"),
    email: str(row, "email"),
    displayName: str(row, "display_name"),
    role: str(row, "role") as User["role"],
    passwordHash: str(row, "password_hash"),
    disabled: num(row, "disabled"),
    createdAt: str(row, "created_at"),
    updatedAt: str(row, "updated_at"),
  };
}

export function sessionFromRow(row: Row): Session {
  return {
    id: str(row, "id"),
    userId: str(row, "user_id"),
    tenantId: str(row, "tenant_id"),
    tokenHash: str(row, "token_hash"),
    expiresAt: str(row, "expires_at"),
    revokedAt: strOrNull(row, "revoked_at"),
    createdAt: str(row, "created_at"),
    lastSeenAt: str(row, "last_seen_at"),
  };
}

export function projectFromRow(row: Row): Project {
  return {
    id: str(row, "id"),
    tenantId: str(row, "tenant_id"),
    name: str(row, "name"),
    description: str(row, "description"),
    status: str(row, "status") as Project["status"],
    ownerId: str(row, "owner_id"),
    createdAt: str(row, "created_at"),
    updatedAt: str(row, "updated_at"),
  };
}

export function taskFromRow(row: Row): Task {
  return {
    id: str(row, "id"),
    tenantId: str(row, "tenant_id"),
    projectId: str(row, "project_id"),
    title: str(row, "title"),
    description: str(row, "description"),
    status: str(row, "status") as Task["status"],
    priority: str(row, "priority") as Task["priority"],
    assigneeId: strOrNull(row, "assignee_id"),
    dueDate: strOrNull(row, "due_date"),
    estimateHours: numOrNull(row, "estimate_hours"),
    createdBy: str(row, "created_by"),
    createdAt: str(row, "created_at"),
    updatedAt: str(row, "updated_at"),
    completedAt: strOrNull(row, "completed_at"),
  };
}

export function commentFromRow(row: Row): Comment {
  return {
    id: str(row, "id"),
    tenantId: str(row, "tenant_id"),
    taskId: str(row, "task_id"),
    authorId: str(row, "author_id"),
    body: str(row, "body"),
    createdAt: str(row, "created_at"),
    updatedAt: str(row, "updated_at"),
    editedAt: strOrNull(row, "edited_at"),
  };
}

export function auditFromRow(row: Row): AuditEntry {
  return {
    id: str(row, "id"),
    tenantId: str(row, "tenant_id"),
    actorId: strOrNull(row, "actor_id"),
    action: str(row, "action"),
    entityType: str(row, "entity_type"),
    entityId: str(row, "entity_id"),
    detail: str(row, "detail"),
    prevHash: str(row, "prev_hash"),
    hash: str(row, "hash"),
    createdAt: str(row, "created_at"),
  };
}

export function idempotencyFromRow(row: Row): IdempotencyRecord {
  return {
    id: str(row, "id"),
    tenantId: str(row, "tenant_id"),
    actorId: str(row, "actor_id"),
    key: str(row, "key"),
    method: str(row, "method"),
    path: str(row, "path"),
    requestHash: str(row, "request_hash"),
    statusCode: num(row, "status_code"),
    responseBody: str(row, "response_body"),
    createdAt: str(row, "created_at"),
  };
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  email TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','admin','member','viewer')),
  password_hash TEXT NOT NULL,
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, email)
);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  owner_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_projects_tenant ON projects(tenant_id, status);
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','doing','review','done')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  assignee_id TEXT REFERENCES users(id),
  due_date TEXT,
  estimate_hours REAL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(tenant_id, project_id, status);
CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(tenant_id, assignee_id);
CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  task_id TEXT NOT NULL REFERENCES tasks(id),
  author_id TEXT NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  edited_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_comments_task ON comments(tenant_id, task_id);
CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  actor_id TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  prev_hash TEXT NOT NULL,
  hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_tenant ON audit_log(tenant_id, created_at);
CREATE TABLE IF NOT EXISTS idempotency_keys (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  key TEXT NOT NULL,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  response_body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, actor_id, key)
);
`;

export class Store {
  db: DatabaseSync;

  constructor(databasePath: string) {
    this.db = new DatabaseSync(databasePath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec(SCHEMA);
  }

  close(): void {
    this.db.close();
  }

  transaction<T>(work: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  one(sql: string, params: unknown[] = []): Row | null {
    const row = this.db.prepare(sql).get(...(params as never[])) as Row | undefined;
    return row ?? null;
  }

  all(sql: string, params: unknown[] = []): Row[] {
    return this.db.prepare(sql).all(...(params as never[])) as Row[];
  }

  run(sql: string, params: unknown[] = []): number {
    const result = this.db.prepare(sql).run(...(params as never[]));
    return Number(result.changes);
  }

  count(sql: string, params: unknown[] = []): number {
    const row = this.one(sql, params);
    return row ? Number(row.total ?? 0) : 0;
  }

  insertTenant(tenant: Tenant): void {
    this.run(
      "INSERT INTO tenants (id, name, slug, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      [tenant.id, tenant.name, tenant.slug, tenant.createdAt, tenant.updatedAt],
    );
  }

  tenantById(id: string): Tenant | null {
    const row = this.one("SELECT * FROM tenants WHERE id = ?", [id]);
    return row ? tenantFromRow(row) : null;
  }

  tenantBySlug(slug: string): Tenant | null {
    const row = this.one("SELECT * FROM tenants WHERE slug = ?", [slug]);
    return row ? tenantFromRow(row) : null;
  }

  updateTenantName(id: string, name: string, updatedAt: string): void {
    this.run("UPDATE tenants SET name = ?, updated_at = ? WHERE id = ?", [name, updatedAt, id]);
  }

  insertUser(user: User): void {
    this.run(
      `INSERT INTO users (id, tenant_id, email, display_name, role, password_hash,
        disabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        user.id, user.tenantId, user.email, user.displayName, user.role,
        user.passwordHash, user.disabled, user.createdAt, user.updatedAt,
      ],
    );
  }

  userById(tenantId: string, id: string): User | null {
    const row = this.one("SELECT * FROM users WHERE tenant_id = ? AND id = ?", [tenantId, id]);
    return row ? userFromRow(row) : null;
  }

  userByEmailGlobal(email: string): User[] {
    return this.all("SELECT * FROM users WHERE email = ? ORDER BY created_at ASC", [email])
      .map(userFromRow);
  }

  userByTenantEmail(tenantId: string, email: string): User | null {
    const row = this.one(
      "SELECT * FROM users WHERE tenant_id = ? AND email = ?",
      [tenantId, email],
    );
    return row ? userFromRow(row) : null;
  }

  updateUser(user: User): void {
    this.run(
      `UPDATE users SET display_name = ?, role = ?, password_hash = ?, disabled = ?,
        updated_at = ? WHERE tenant_id = ? AND id = ?`,
      [
        user.displayName, user.role, user.passwordHash, user.disabled,
        user.updatedAt, user.tenantId, user.id,
      ],
    );
  }

  insertSession(session: Session): void {
    this.run(
      `INSERT INTO sessions (id, user_id, tenant_id, token_hash, expires_at,
        revoked_at, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        session.id, session.userId, session.tenantId, session.tokenHash,
        session.expiresAt, session.revokedAt, session.createdAt, session.lastSeenAt,
      ],
    );
  }

  sessionByTokenHash(tokenHash: string): Session | null {
    const row = this.one("SELECT * FROM sessions WHERE token_hash = ?", [tokenHash]);
    return row ? sessionFromRow(row) : null;
  }

  touchSession(id: string, seenAt: string): void {
    this.run("UPDATE sessions SET last_seen_at = ? WHERE id = ?", [seenAt, id]);
  }

  revokeSession(id: string, revokedAt: string): void {
    this.run("UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL", [
      revokedAt, id,
    ]);
  }

  revokeUserSessions(userId: string, revokedAt: string): number {
    return this.run(
      "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
      [revokedAt, userId],
    );
  }

  activeSessionsForUser(userId: string, now: string): Session[] {
    return this.all(
      `SELECT * FROM sessions WHERE user_id = ? AND revoked_at IS NULL
        AND expires_at > ? ORDER BY created_at DESC`,
      [userId, now],
    ).map(sessionFromRow);
  }

  insertProject(project: Project): void {
    this.run(
      `INSERT INTO projects (id, tenant_id, name, description, status, owner_id,
        created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        project.id, project.tenantId, project.name, project.description,
        project.status, project.ownerId, project.createdAt, project.updatedAt,
      ],
    );
  }

  projectById(tenantId: string, id: string): Project | null {
    const row = this.one(
      "SELECT * FROM projects WHERE tenant_id = ? AND id = ?",
      [tenantId, id],
    );
    return row ? projectFromRow(row) : null;
  }

  updateProject(project: Project): void {
    this.run(
      `UPDATE projects SET name = ?, description = ?, status = ?, updated_at = ?
        WHERE tenant_id = ? AND id = ?`,
      [
        project.name, project.description, project.status, project.updatedAt,
        project.tenantId, project.id,
      ],
    );
  }

  deleteProject(tenantId: string, id: string): void {
    {
      const taskIds = this.all(
        "SELECT id FROM tasks WHERE tenant_id = ? AND project_id = ?",
        [tenantId, id],
      ).map((row) => String(row.id));
      for (const taskId of taskIds) {
        this.run("DELETE FROM comments WHERE tenant_id = ? AND task_id = ?", [tenantId, taskId]);
      }
      this.run("DELETE FROM tasks WHERE tenant_id = ? AND project_id = ?", [tenantId, id]);
      this.run("DELETE FROM projects WHERE tenant_id = ? AND id = ?", [tenantId, id]);
    }
  }

  insertTask(task: Task): void {
    this.run(
      `INSERT INTO tasks (id, tenant_id, project_id, title, description, status,
        priority, assignee_id, due_date, estimate_hours, created_by, created_at,
        updated_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        task.id, task.tenantId, task.projectId, task.title, task.description,
        task.status, task.priority, task.assigneeId, task.dueDate,
        task.estimateHours, task.createdBy, task.createdAt, task.updatedAt,
        task.completedAt,
      ],
    );
  }

  taskById(tenantId: string, id: string): Task | null {
    const row = this.one("SELECT * FROM tasks WHERE tenant_id = ? AND id = ?", [tenantId, id]);
    return row ? taskFromRow(row) : null;
  }

  updateTask(task: Task): void {
    this.run(
      `UPDATE tasks SET title = ?, description = ?, status = ?, priority = ?,
        assignee_id = ?, due_date = ?, estimate_hours = ?, updated_at = ?,
        completed_at = ? WHERE tenant_id = ? AND id = ?`,
      [
        task.title, task.description, task.status, task.priority, task.assigneeId,
        task.dueDate, task.estimateHours, task.updatedAt, task.completedAt,
        task.tenantId, task.id,
      ],
    );
  }

  deleteTask(tenantId: string, id: string): void {
    this.run("DELETE FROM comments WHERE tenant_id = ? AND task_id = ?", [tenantId, id]);
    this.run("DELETE FROM tasks WHERE tenant_id = ? AND id = ?", [tenantId, id]);
  }

  insertComment(comment: Comment): void {
    this.run(
      `INSERT INTO comments (id, tenant_id, task_id, author_id, body, created_at,
        updated_at, edited_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        comment.id, comment.tenantId, comment.taskId, comment.authorId,
        comment.body, comment.createdAt, comment.updatedAt, comment.editedAt,
      ],
    );
  }

  commentById(tenantId: string, id: string): Comment | null {
    const row = this.one(
      "SELECT * FROM comments WHERE tenant_id = ? AND id = ?",
      [tenantId, id],
    );
    return row ? commentFromRow(row) : null;
  }

  updateComment(comment: Comment): void {
    this.run(
      `UPDATE comments SET body = ?, updated_at = ?, edited_at = ?
        WHERE tenant_id = ? AND id = ?`,
      [comment.body, comment.updatedAt, comment.editedAt, comment.tenantId, comment.id],
    );
  }

  deleteComment(tenantId: string, id: string): void {
    this.run("DELETE FROM comments WHERE tenant_id = ? AND id = ?", [tenantId, id]);
  }

  lastAudit(tenantId: string): AuditEntry | null {
    const row = this.one(
      "SELECT * FROM audit_log WHERE tenant_id = ? ORDER BY rowid DESC LIMIT 1",
      [tenantId],
    );
    return row ? auditFromRow(row) : null;
  }

  insertAudit(entry: AuditEntry): void {
    this.run(
      `INSERT INTO audit_log (id, tenant_id, actor_id, action, entity_type,
        entity_id, detail, prev_hash, hash, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entry.id, entry.tenantId, entry.actorId, entry.action, entry.entityType,
        entry.entityId, entry.detail, entry.prevHash, entry.hash, entry.createdAt,
      ],
    );
  }

  auditChain(tenantId: string): AuditEntry[] {
    return this.all(
      "SELECT * FROM audit_log WHERE tenant_id = ? ORDER BY rowid ASC",
      [tenantId],
    ).map(auditFromRow);
  }

  idempotencyByKey(
    tenantId: string,
    actorId: string,
    key: string,
  ): IdempotencyRecord | null {
    const row = this.one(
      "SELECT * FROM idempotency_keys WHERE tenant_id = ? AND actor_id = ? AND key = ?",
      [tenantId, actorId, key],
    );
    return row ? idempotencyFromRow(row) : null;
  }

  insertIdempotency(record: IdempotencyRecord): void {
    this.run(
      `INSERT INTO idempotency_keys (id, tenant_id, actor_id, key, method, path,
        request_hash, status_code, response_body, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        record.id, record.tenantId, record.actorId, record.key, record.method,
        record.path, record.requestHash, record.statusCode, record.responseBody,
        record.createdAt,
      ],
    );
  }

  tableCounts(): Record<string, number> {
    const tables = [
      "tenants", "users", "sessions", "projects", "tasks",
      "comments", "audit_log", "idempotency_keys",
    ];
    const counts: Record<string, number> = {};
    for (const table of tables) {
      counts[table] = this.count(`SELECT COUNT(*) AS total FROM ${table}`);
    }
    return counts;
  }
}
