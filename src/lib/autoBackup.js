// Nightly backup of every active school, run by Vercel Cron (see vercel.json).
import { timingSafeEqual } from "node:crypto";

import { saveTenantBackup } from "./backupStore.js";
import { exportInstitutionData } from "./sheetsDb.js";
import { listTenants } from "./tenantStore.js";

// Vercel Cron sends "Authorization: Bearer <CRON_SECRET>". Without a secret
// configured the endpoint stays closed, so nobody can trigger it from outside.
export function assertCronAuthorized(request, secret = process.env.CRON_SECRET) {
  if (!secret) {
    const error = new Error("CRON_SECRET 환경변수가 설정되지 않아 자동 백업을 실행할 수 없습니다.");
    error.status = 503;
    throw error;
  }
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    const error = new Error("권한이 없습니다.");
    error.status = 401;
    throw error;
  }
}

export async function backupAllTenants(deps = {}) {
  const loadTenants = deps.listTenants ?? listTenants;
  const exportData = deps.exportInstitutionData ?? exportInstitutionData;
  const save = deps.saveTenantBackup ?? saveTenantBackup;

  const tenants = (await loadTenants()).filter((tenant) => tenant.status === "active");
  const results = [];
  // One school at a time: gentle on the shared Sheets quota, and one broken
  // spreadsheet does not stop the others from being backed up.
  for (const tenant of tenants) {
    try {
      const result = await save(tenant, await exportData(tenant), { kind: "auto" });
      results.push({ slug: tenant.slug, ...result });
    } catch (error) {
      results.push({ slug: tenant.slug, saved: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return {
    total: results.length,
    saved: results.filter((result) => result.saved).length,
    unchanged: results.filter((result) => result.reason === "unchanged").length,
    failed: results.filter((result) => result.error).length,
    results,
  };
}
