import { fail, ok, requireTenantSession } from "../../../../../lib/api.js";
import { listTenantBackups, saveTenantBackup } from "../../../../../lib/backupStore.js";
import { exportInstitutionData } from "../../../../../lib/sheetsDb.js";

export const runtime = "nodejs";

// List the server-side backups of this school (admin only).
export async function GET(request, context) {
  try {
    const { slug } = await context.params;
    const { tenant } = await requireTenantSession(request, slug, "admin");
    return ok({ backups: await listTenantBackups(tenant) });
  } catch (error) {
    return fail(error);
  }
}

// Save a backup right now ("지금 서버에 백업").
export async function POST(request, context) {
  try {
    const { slug } = await context.params;
    const { tenant } = await requireTenantSession(request, slug, "admin");
    const result = await saveTenantBackup(tenant, await exportInstitutionData(tenant), { kind: "manual" });
    return ok({ ...result, backups: await listTenantBackups(tenant) });
  } catch (error) {
    return fail(error);
  }
}
