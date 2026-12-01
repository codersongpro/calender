import assert from "node:assert/strict";
import test from "node:test";

import { buildEditHistory } from "../src/lib/editHistory.js";
import { listEditHistory } from "../src/lib/sheetsDb.js";

const header = ["timestamp", "action", "eventId", "before", "after"];
const event = { id: "evt_1", date: "2026-07-01", title: "월례회", place: "회의실", owner: "교무", category: "회의", time: "", memo: "" };
const rows = [
  header,
  ["2026-07-01T00:00:00.000Z", "create", "evt_1", "", JSON.stringify(event)],
  ["2026-07-02T00:00:00.000Z", "update", "evt_1", JSON.stringify(event), JSON.stringify({ ...event, title: "7월 월례회", place: "강당", updatedAt: "x" })],
  ["2026-07-03T00:00:00.000Z", "refresh-holidays", "", "", JSON.stringify({ schoolYear: 2026, count: 15 })],
  ["2026-07-04T00:00:00.000Z", "delete", "evt_1", JSON.stringify({ ...event, title: "7월 월례회" }), JSON.stringify({ ...event, deletedAt: "y" })],
  ["", "", "", "", ""],
];

test("edit history lists newest first with Korean labels and field changes", () => {
  const history = buildEditHistory(rows);
  assert.equal(history.total, 4);
  assert.equal(history.hasMore, false);
  assert.deepEqual(history.entries.map((entry) => entry.label), ["일정 삭제", "공휴일 갱신", "일정 수정", "일정 추가"]);

  const [deleted, refreshed, updated, created] = history.entries;
  assert.equal(deleted.target, "2026-07-01 7월 월례회");
  assert.equal(refreshed.target, "2026학년도 · 15건");
  assert.equal(updated.target, "2026-07-01 7월 월례회");
  // updatedAt is bookkeeping, not a user-visible change.
  assert.deepEqual(updated.changes, [
    { field: "title", label: "제목", before: "월례회", after: "7월 월례회" },
    { field: "place", label: "장소", before: "회의실", after: "강당" },
  ]);
  assert.deepEqual(created.changes.map((change) => change.label), ["날짜", "구분", "제목", "장소", "담당자"]);
});

test("edit history filters by kind, pages with limit/offset and survives broken JSON", () => {
  const onlyEvents = buildEditHistory(rows, { kind: "event", limit: 2 });
  assert.equal(onlyEvents.total, 3);
  assert.equal(onlyEvents.hasMore, true);
  assert.deepEqual(onlyEvents.entries.map((entry) => entry.action), ["delete", "update"]);
  assert.deepEqual(buildEditHistory(rows, { kind: "event", limit: 2, offset: 2 }).entries.map((entry) => entry.action), ["create"]);
  assert.deepEqual(buildEditHistory(rows, { kind: "bulk" }).entries.map((entry) => entry.action), ["refresh-holidays"]);

  // Absurd paging values are clamped instead of throwing.
  assert.equal(buildEditHistory(rows, { limit: 100000, offset: -5 }).entries.length, 4);
  assert.equal(buildEditHistory(rows, { limit: "abc" }).entries.length, 4);

  const broken = buildEditHistory([header, ["2026-07-05T00:00:00.000Z", "update", "evt_9", "{oops", "not json"]]);
  assert.deepEqual(broken.entries[0].changes, []);
  assert.equal(broken.entries[0].target, "");

  const long = buildEditHistory([header, ["t", "create", "e", "", JSON.stringify({ date: "2026-07-01", title: "가".repeat(500) })]]);
  assert.ok(long.entries[0].changes.find((change) => change.field === "title").after.length <= 201);
});

test("listEditHistory reads the EditLog sheet", async () => {
  const ranges = [];
  const result = await listEditHistory({ spreadsheetId: "sheet_1" }, { limit: 1 }, {
    getValues: async (_id, range) => {
      ranges.push(range);
      return rows;
    },
  });
  assert.deepEqual(ranges, ["'EditLog'!A:E"]);
  assert.equal(result.entries[0].action, "delete");
});
