import { fail, ok, requireTenantSession } from "../../../../../../../lib/api.js";
import { getTenantBackup, listTenantBackups, saveTenantBackup } from "../../../../../../../lib/backupStore.js";
import { exportInstitutionData, restoreInstitutionData } from "../../../../../../../lib/sheetsDb.js";

export const runtime = "nodejs";

// Restore a server backup. The current data is saved first ("복원 직전"), so a
// wrong restore can itself be undone from the same list.
export async function POST(request, context) {
  try {
    const { slug, id } = await context.params;
    const { tenant } = await requireTenantSession(request, slug, "admin");
    const backup = await getTenantBackup(tenant, id);
    await saveTenantBackup(tenant, await exportInstitutionData(tenant), { kind: "pre-restore" });
    const restored = await restoreInstitutionData(tenant, backup);
    return ok({ restored, backups: await listTenantBackups(tenant) });
  } catch (error) {
    return fail(error);
  }
}
