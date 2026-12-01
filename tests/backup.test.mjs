import assert from "node:assert/strict";
import test from "node:test";

import { assertCronAuthorized, backupAllTenants } from "../src/lib/autoBackup.js";
import { getTenantBackup, hashBackupContent, listTenantBackups, saveTenantBackup } from "../src/lib/backupStore.js";

// Minimal in-memory stand-in for the tenant_backups table.
function fakeSql() {
  const rows = [];
  let nextId = 1;
  const sql = () => {};
  sql.rows = rows;
  sql.query = async (query, params = []) => {
    if (/^\s*CREATE/i.test(query)) return [];
    if (query.includes("SELECT id, content_hash")) {
      return rows.filter((row) => row.tenant_id === params[0]).slice(-1);
    }
    if (query.includes("INSERT INTO tenant_backups")) {
      const [tenant_id, kind, content_hash, summary, size_bytes, data] = params;
      const row = { id: nextId++, tenant_id, kind, content_hash, summary, size_bytes, data, created_at: new Date(Date.UTC(2026, 11, 1, 0, nextId)) };
      rows.push(row);
      return [row];
    }
    if (query.includes("DELETE FROM tenant_backups")) {
      const [tenantId, keep] = params;
      const mine = rows.filter((row) => row.tenant_id === tenantId);
      for (const old of mine.slice(0, Math.max(mine.length - keep, 0))) rows.splice(rows.indexOf(old), 1);
      return [];
    }
    if (query.includes("SELECT id, kind, summary")) {
      return rows.filter((row) => row.tenant_id === params[0]).slice().reverse();
    }
    if (query.includes("SELECT data, created_at")) {
      return rows.filter((row) => String(row.id) === params[0] && row.tenant_id === params[1]);
    }
    throw new Error(`unexpected query ${query}`);
  };
  return sql;
}

const tenant = { id: "t1", slug: "a" };
const data = (title) => ({
  orgName: "학교",
  exportedAt: new Date().toISOString(),
  events: [{ id: "e1", title }, { id: "e2", title: "x", deletedAt: "D" }],
  holidays: [{ id: "h1" }],
  categories: [{ name: "행사" }],
});

test("server backups are compressed, skipped when unchanged and pruned to the newest N", async () => {
  const sql = fakeSql();
  const first = await saveTenantBackup(tenant, data("월례회"), { sql });
  assert.equal(first.saved, true);
  assert.notEqual(sql.rows[0].data.includes("월례회"), true, "stored data is gzip+base64, not plain JSON");

  assert.deepEqual(await saveTenantBackup(tenant, data("월례회"), { sql }), { saved: false, reason: "unchanged" });
  // A manual backup is always kept, even when nothing changed.
  assert.equal((await saveTenantBackup(tenant, data("월례회"), { sql, kind: "manual" })).saved, true);

  for (let i = 0; i < 5; i += 1) await saveTenantBackup(tenant, data(`v${i}`), { sql, keep: 3 });
  const list = await listTenantBackups(tenant, { sql });
  assert.equal(list.length, 3);
  assert.deepEqual(list[0].summary, { events: 1, deletedEvents: 1, holidays: 1, categories: 1 });
  assert.equal(list[0].kindLabel, "자동");

  const restored = await getTenantBackup(tenant, list[0].id, { sql });
  assert.equal(restored.events[0].title, "v4");
});

test("one school cannot read another school's backup", async () => {
  const sql = fakeSql();
  const { id } = await saveTenantBackup(tenant, data("비밀"), { sql });
  await assert.rejects(getTenantBackup({ id: "t2" }, id, { sql }), (error) => error.status === 404);
  await assert.rejects(getTenantBackup(tenant, "1 OR 1=1", { sql }), (error) => error.status === 404);
});

test("backup hash ignores the export time", () => {
  assert.equal(hashBackupContent({ ...data("a"), exportedAt: "1" }), hashBackupContent({ ...data("a"), exportedAt: "2" }));
  assert.notEqual(hashBackupContent(data("a")), hashBackupContent(data("b")));
});

test("the cron endpoint requires the exact CRON_SECRET bearer token", () => {
  const request = (value) => ({ headers: new Headers(value === undefined ? {} : { authorization: value }) });
  assert.doesNotThrow(() => assertCronAuthorized(request("Bearer s3cret"), "s3cret"));
  for (const header of [undefined, "", "Bearer wrong!", "s3cret", "Bearer s3cret2"]) {
    assert.throws(() => assertCronAuthorized(request(header), "s3cret"), (error) => error.status === 401, String(header));
  }
  assert.throws(() => assertCronAuthorized(request("Bearer "), ""), (error) => error.status === 503);
});

test("auto backup covers every active school and keeps going past a failure", async () => {
  const saved = [];
  const summary = await backupAllTenants({
    listTenants: async () => [
      { id: "1", slug: "ok", status: "active" },
      { id: "2", slug: "broken", status: "active" },
      { id: "3", slug: "paused", status: "suspended" },
      { id: "4", slug: "same", status: "active" },
    ],
    exportInstitutionData: async (tenant) => {
      if (tenant.slug === "broken") throw new Error("시트 권한 없음");
      return data(tenant.slug);
    },
    saveTenantBackup: async (tenant, _data, options) => {
      saved.push([tenant.slug, options.kind]);
      return tenant.slug === "same" ? { saved: false, reason: "unchanged" } : { saved: true, id: "9" };
    },
  });
  assert.deepEqual(saved, [["ok", "auto"], ["same", "auto"]]);
  assert.deepEqual({ total: summary.total, saved: summary.saved, unchanged: summary.unchanged, failed: summary.failed }, { total: 3, saved: 1, unchanged: 1, failed: 1 });
  assert.equal(summary.results.find((result) => result.slug === "broken").error, "시트 권한 없음");
});
