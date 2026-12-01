// Server-side backups of each school's sheet data, kept in the same Postgres
// (Neon) database as the school list. Data is gzip-compressed JSON, and a
// backup identical to the latest one is skipped so quiet days cost nothing.
import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";

import { getSql } from "./db.js";

export const BACKUP_KEEP_COUNT = 30;
export const BACKUP_KINDS = {
  auto: "자동",
  manual: "수동",
  "pre-restore": "복원 직전",
};

const schemaReadyBySql = new WeakMap();

export async function ensureBackupSchema(sql) {
  const pending = schemaReadyBySql.get(sql);
  if (pending) return pending;
  const promise = (async () => {
    await runQuery(sql, `
      CREATE TABLE IF NOT EXISTS tenant_backups (
        id BIGSERIAL PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '{}',
        size_bytes INTEGER NOT NULL DEFAULT 0,
        data TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await runQuery(sql, "CREATE INDEX IF NOT EXISTS tenant_backups_tenant_created_idx ON tenant_backups (tenant_id, created_at DESC)");
  })().catch((error) => {
    schemaReadyBySql.delete(sql);
    throw error;
  });
  schemaReadyBySql.set(sql, promise);
  return promise;
}

// backup: { orgName, exportedAt, events, holidays, categories }
export async function saveTenantBackup(tenant, backup, { kind = "auto", keep = BACKUP_KEEP_COUNT, ...options } = {}) {
  if (!BACKUP_KINDS[kind]) throw new Error("올바른 백업 종류가 아닙니다.");
  const sql = await getStoreSql(options);
  await ensureBackupSchema(sql);

  // Hash only the data (not exportedAt) so an unchanged school is detected.
  const contentHash = hashBackupContent(backup);
  const [latest] = await runQuery(
    sql,
    "SELECT id, content_hash FROM tenant_backups WHERE tenant_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1",
    [tenant.id],
  );
  if (kind === "auto" && latest?.content_hash === contentHash) return { saved: false, reason: "unchanged" };

  const json = JSON.stringify(backup);
  const data = gzipSync(Buffer.from(json, "utf8")).toString("base64");
  const summary = JSON.stringify(summarizeBackup(backup));
  const [row] = await runQuery(
    sql,
    `INSERT INTO tenant_backups (tenant_id, kind, content_hash, summary, size_bytes, data)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, created_at`,
    [tenant.id, kind, contentHash, summary, Buffer.byteLength(json), data],
  );

  // Keep only the newest `keep` backups per school.
  await runQuery(
    sql,
    `DELETE FROM tenant_backups
     WHERE tenant_id = $1 AND id NOT IN (
       SELECT id FROM tenant_backups WHERE tenant_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2
     )`,
    [tenant.id, keep],
  );
  return { saved: true, id: String(row.id), createdAt: toIso(row.created_at) };
}

export async function listTenantBackups(tenant, options = {}) {
  const sql = await getStoreSql(options);
  await ensureBackupSchema(sql);
  const rows = await runQuery(
    sql,
    `SELECT id, kind, summary, size_bytes, created_at
     FROM tenant_backups WHERE tenant_id = $1
     ORDER BY created_at DESC, id DESC`,
    [tenant.id],
  );
  return rows.map((row) => ({
    id: String(row.id),
    kind: row.kind,
    kindLabel: BACKUP_KINDS[row.kind] ?? row.kind,
    summary: safeJson(row.summary),
    sizeBytes: Number(row.size_bytes ?? 0),
    createdAt: toIso(row.created_at),
  }));
}

export async function getTenantBackup(tenant, backupId, options = {}) {
  const id = String(backupId ?? "");
  if (!/^\d+$/.test(id)) throw httpError("백업을 찾을 수 없습니다.", 404);
  const sql = await getStoreSql(options);
  await ensureBackupSchema(sql);
  // tenant_id in the WHERE clause keeps one school from reading another's backup.
  const [row] = await runQuery(sql, "SELECT data, created_at FROM tenant_backups WHERE id = $1 AND tenant_id = $2 LIMIT 1", [
    id,
    tenant.id,
  ]);
  if (!row) throw httpError("백업을 찾을 수 없습니다.", 404);
  return JSON.parse(gunzipSync(Buffer.from(row.data, "base64")).toString("utf8"));
}

export function summarizeBackup(backup) {
  const events = Array.isArray(backup?.events) ? backup.events : [];
  return {
    events: events.filter((event) => !event?.deletedAt).length,
    deletedEvents: events.filter((event) => event?.deletedAt).length,
    holidays: Array.isArray(backup?.holidays) ? backup.holidays.length : 0,
    categories: Array.isArray(backup?.categories) ? backup.categories.length : 0,
  };
}

export function hashBackupContent(backup) {
  const content = JSON.stringify([backup?.events ?? [], backup?.holidays ?? [], backup?.categories ?? []]);
  return createHash("sha256").update(content).digest("hex");
}

async function getStoreSql(options) {
  return options.sql ?? getSql();
}

async function runQuery(sql, query, params = []) {
  if (typeof sql.query === "function") return sql.query(query, params);
  return sql(query, params);
}

function safeJson(value) {
  try {
    return typeof value === "string" ? JSON.parse(value) : value ?? {};
  } catch {
    return {};
  }
}

function toIso(value) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? String(value ?? "") : date.toISOString();
}

function httpError(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}
