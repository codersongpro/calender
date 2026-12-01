import { fail, ok, readJson, requireTenantSession } from "../../../../../lib/api.js";
import { saveTenantBackup } from "../../../../../lib/backupStore.js";
import { exportInstitutionData, restoreInstitutionData } from "../../../../../lib/sheetsDb.js";

export const runtime = "nodejs";

export async function POST(request, context) {
  try {
    const { slug } = await context.params;
    const { tenant } = await requireTenantSession(request, slug, "admin");
    const backup = await readJson(request);
    // Keep the current data on the server before overwriting it from a file.
    await saveTenantBackup(tenant, await exportInstitutionData(tenant), { kind: "pre-restore" });
    return ok({ restored: await restoreInstitutionData(tenant, backup) });
  } catch (error) {
    return fail(error);
  }
}
