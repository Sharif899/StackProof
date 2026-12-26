// Tamper evident audit log. Each entry hashes the previous entry hash plus
// its own fields, so editing or deleting history breaks verification.

import { auditHash, GENESIS_HASH, newId, nowIso } from "./crypto.ts";
import type { Store } from "./store.ts";
import type { AuditEntry } from "./types.ts";

export interface AuditInput {
  tenantId: string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  detail?: string;
}

export function recordAudit(store: Store, input: AuditInput): AuditEntry {
  const previous = store.lastAudit(input.tenantId);
  const prevHash = previous ? previous.hash : GENESIS_HASH;
  const createdAt = nowIso();
  const detail = (input.detail ?? "").slice(0, 500);
  const hash = auditHash({
    prevHash,
    tenantId: input.tenantId,
    actorId: input.actorId,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    detail,
    createdAt,
  });
  const entry: AuditEntry = {
    id: newId(),
    tenantId: input.tenantId,
    actorId: input.actorId,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    detail,
    prevHash,
    hash,
    createdAt,
  };
  store.insertAudit(entry);
  return entry;
}

export interface ChainReport {
  tenantId: string;
  entries: number;
  valid: boolean;
  brokenAtEntryId: string | null;
  headHash: string;
}

export function verifyChain(store: Store, tenantId: string): ChainReport {
  const chain = store.auditChain(tenantId);
  let expectedPrev = GENESIS_HASH;
  for (const entry of chain) {
    if (entry.prevHash !== expectedPrev) {
      return {
        tenantId,
        entries: chain.length,
        valid: false,
        brokenAtEntryId: entry.id,
        headHash: chain.length > 0 ? chain[chain.length - 1]!.hash : GENESIS_HASH,
      };
    }
    const recomputed = auditHash({
      prevHash: entry.prevHash,
      tenantId: entry.tenantId,
      actorId: entry.actorId,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      detail: entry.detail,
      createdAt: entry.createdAt,
    });
    if (recomputed !== entry.hash) {
      return {
        tenantId,
        entries: chain.length,
        valid: false,
        brokenAtEntryId: entry.id,
        headHash: chain[chain.length - 1]!.hash,
      };
    }
    expectedPrev = entry.hash;
  }
  return {
    tenantId,
    entries: chain.length,
    valid: true,
    brokenAtEntryId: null,
    headHash: expectedPrev,
  };
}

export function verifyAllChains(store: Store): ChainReport[] {
  const tenants = store.all("SELECT id FROM tenants ORDER BY created_at ASC");
  return tenants.map((row) => verifyChain(store, String(row.id)));
}
