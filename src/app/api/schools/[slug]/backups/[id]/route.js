import { fail, ok, requireTenantSession } from "../../../../../../lib/api.js";
import { getTenantBackup } from "../../../../../../lib/backupStore.js";

export const runtime = "nodejs";

// Download one server backup as the same JSON the 자료 백업 button produces.
export async function GET(request, context) {
  try {
    const { slug, id } = await context.params;
    const { tenant } = await requireTenantSession(request, slug, "admin");
    return ok(await getTenantBackup(tenant, id));
  } catch (error) {
    return fail(error);
  }
}
