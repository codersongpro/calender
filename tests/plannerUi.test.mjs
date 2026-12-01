import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("event dialog uses date range fields and 24-hour time controls", async () => {
  const source = await readFile(new URL("../src/components/PlannerApp.jsx", import.meta.url), "utf8");

  assert.match(source, /<span>시작일<\/span>/);
  assert.match(source, /<span>종료일\(선택\)<\/span>/);
  assert.match(source, /function TimeInput\(/);
  assert.match(source, /inputMode="numeric"/);
  assert.match(source, /stepClock\(value, 10\)/);
  assert.match(source, /stepClock\(value, -10\)/);
  assert.match(source, /normalizeClock\(event\.target\.value\)/);
  assert.match(source, /endDate: draft\.endDate \|\| date/);
  assert.doesNotMatch(source, /type="time"/);
  assert.doesNotMatch(source, /time-option-list/);
  assert.doesNotMatch(source, /getTimeOptions/);
});

test("planner can move to previous and next school years", async () => {
  const source = await readFile(new URL("../src/components/PlannerApp.jsx", import.meta.url), "utf8");

  assert.match(source, /function changeSchoolYear\(amount\)/);
  assert.match(source, /changeSchoolYear\(-1\)/);
  assert.match(source, /changeSchoolYear\(1\)/);
  assert.doesNotMatch(source, /min="2000"/);
  assert.doesNotMatch(source, /max="2100"/);
});

test("planner month dropdown has local options before month data loads", async () => {
  const source = await readFile(new URL("../src/components/PlannerApp.jsx", import.meta.url), "utf8");

  assert.match(source, /getMonthOptions/);
  assert.match(source, /monthData\?\.monthOptions\?\.length \? monthData\.monthOptions : getMonthOptions\(schoolYear\)/);
  assert.match(source, /monthOptions\.map/);
});

test("school admin can clear monthly or school-year events only through admin route", async () => {
  const adminSource = await readFile(new URL("../src/components/SchoolAdminApp.jsx", import.meta.url), "utf8");
  const routeSource = await readFile(new URL("../src/app/api/schools/[slug]/events/clear/route.js", import.meta.url), "utf8");

  assert.match(adminSource, /월별 행사 클리어/);
  assert.match(adminSource, /학년도 행사 클리어/);
  assert.match(adminSource, /endDate: holiday\.endDate \|\| date/);
  assert.match(routeSource, /requireTenantSession\(request, slug, "admin"\)/);
});

test("school admin status is shown above the management forms", async () => {
  const source = await readFile(new URL("../src/components/SchoolAdminApp.jsx", import.meta.url), "utf8");

  assert.ok(source.lastIndexOf("<StatusBar status={status} error={error} />") < source.indexOf('<section className="admin-layout">'));
});

test("school admin status remains visible while managing uploads", async () => {
  const css = await readFile(new URL("../src/app/globals.css", import.meta.url), "utf8");

  assert.match(css, /\.admin-page > \.status\s*{[^}]*position:\s*sticky;[^}]*top:\s*0;/s);
});

test("month data route bypasses the sheet cache only when refresh is asked for", async () => {
  const source = await readFile(new URL("../src/app/api/schools/[slug]/month/route.js", import.meta.url), "utf8");

  assert.match(source, /const refresh = params\.get\("refresh"\) === "1"/);
  assert.match(source, /refresh \? { cacheTtlMs: 0 } : {}/);
});

test("workbook upload notifies open planner tabs to reload imported events", async () => {
  const adminSource = await readFile(new URL("../src/components/SchoolAdminApp.jsx", import.meta.url), "utf8");
  const plannerSource = await readFile(new URL("../src/components/PlannerApp.jsx", import.meta.url), "utf8");

  assert.match(adminSource, /notifyPlannerChanged\(slug\)/);
  assert.match(adminSource, /window\.localStorage\.setItem\(plannerChangedKey\(slug\), String\(Date\.now\(\)\)\)/);
  assert.match(plannerSource, /window\.addEventListener\("storage", handlePlannerChanged\)/);
  assert.match(plannerSource, /if \(event\.key === plannerChangedKey\(slug\)\) loadMonth\({ refresh: true }\)/);
});

test("print pdf keeps table title and weekend shading", async () => {
  const css = await readFile(new URL("../src/app/globals.css", import.meta.url), "utf8");

  assert.match(css, /@media print\s*{[\s\S]*\.print-title\s*{[^}]*display:\s*flex;/);
  assert.match(css, /@media print\s*{[\s\S]*\.planner-table th,\s*\.saturday-row td,\s*\.sunday-row td,\s*\.holiday-row td\s*{[^}]*-webkit-print-color-adjust:\s*exact;[^}]*print-color-adjust:\s*exact;/);
});

test("planner loads the month without waiting for the config response", async () => {
  const source = await readFile(new URL("../src/components/PlannerApp.jsx", import.meta.url), "utf8");

  assert.match(source, /useEffect\(\(\) => {\s*loadMonth\(\);\s*}, \[basePath, schoolYear, month\]\);/);
  assert.doesNotMatch(source, /if \(config\?\.authenticated\) loadMonth\(\)/);
});

test("school config answers from a single tenant lookup", async () => {
  const source = await readFile(new URL("../src/app/api/schools/[slug]/config/route.js", import.meta.url), "utf8");
  const getBody = source.slice(source.indexOf("export async function GET"), source.indexOf("export async function PATCH"));

  assert.equal((getBody.match(/getTenantBySlug\(/g) ?? []).length, 1);
  assert.match(getBody, /readTenantSessionPayload\(request, tenant, "view"\)/);
});

test("clicking the weekday cell also opens a new event for that date", async () => {
  const source = await readFile(new URL("../src/components/PlannerApp.jsx", import.meta.url), "utf8");
  const css = await readFile(new URL("../src/app/globals.css", import.meta.url), "utf8");

  assert.match(source, /className="weekday-cell"/);
  assert.match(source, /className="date-button weekday-button"[\s\S]{0,200}\{day\.weekday\}/);
  assert.match(source, /onClick=\{\(\) => onCreate\(day\.date\)\}\s*className="date-button weekday-button"/);
  // The print stylesheet hides every .date-button except the ones it re-shows,
  // so the weekday button must be re-shown or the 요일 column prints blank.
  assert.match(css, /\.weekday-cell \.date-button\s*{[^}]*display:\s*block !important;/s);
});
