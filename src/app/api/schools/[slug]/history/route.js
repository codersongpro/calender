import { fail, ok, requireTenantSession } from "../../../../../lib/api.js";
import { listEditHistory } from "../../../../../lib/sheetsDb.js";

export const runtime = "nodejs";

// Admin only: the log holds every change, including deleted events.
export async function GET(request, context) {
  try {
    const { slug } = await context.params;
    const { tenant } = await requireTenantSession(request, slug, "admin");
    const params = request.nextUrl.searchParams;
    const kind = ["event", "bulk"].includes(params.get("kind")) ? params.get("kind") : "";
    return ok(
      await listEditHistory(tenant, {
        limit: params.get("limit") ?? 30,
        offset: params.get("offset") ?? 0,
        kind,
      }),
    );
  } catch (error) {
    return fail(error);
  }
}
