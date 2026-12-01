import { fail, ok } from "../../../../lib/api.js";
import { assertCronAuthorized, backupAllTenants } from "../../../../lib/autoBackup.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Called once a day by Vercel Cron (vercel.json). Backs up every active school.
export async function GET(request) {
  try {
    assertCronAuthorized(request);
    const summary = await backupAllTenants();
    if (summary.failed) console.error("auto-backup failures", summary.results.filter((result) => result.error));
    return ok(summary);
  } catch (error) {
    return fail(error);
  }
}
