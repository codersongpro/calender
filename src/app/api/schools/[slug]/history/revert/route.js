import { fail, ok, readJson, requireTenantSession } from "../../../../../../lib/api.js";
import { revertEditLogEntry } from "../../../../../../lib/sheetsDb.js";

export const runtime = "nodejs";

// Admin only: undo one event change recorded in the edit history.
export async function POST(request, context) {
  try {
    const { slug } = await context.params;
    const { tenant } = await requireTenantSession(request, slug, "admin");
    const { logId, timestamp, force } = await readJson(request);
    return ok(await revertEditLogEntry(tenant, { logId, timestamp, force: force === true }));
  } catch (error) {
    return fail(error);
  }
}
