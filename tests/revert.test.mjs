import assert from "node:assert/strict";
import test from "node:test";

import { buildEditHistory } from "../src/lib/editHistory.js";
import { revertEditLogEntry } from "../src/lib/sheetsDb.js";

const EVENT_HEADER = ["id", "date", "endDate", "category", "time", "title", "place", "owner", "sortOrder", "createdAt", "updatedAt", "deletedAt", "reviewNeeded", "importBatchId", "memo", "includeWeekend"];
const base = { id: "evt_1", date: "2026-07-01", endDate: "", category: "회의", time: "", title: "월례회", place: "회의실", owner: "교무", sortOrder: "1", createdAt: "c", updatedAt: "u1", deletedAt: "", reviewNeeded: "", importBatchId: "", memo: "", includeWeekend: "FALSE" };
const row = (event) => EVENT_HEADER.map((key) => event[key] ?? "");

function harness({ current, log }) {
  const calls = [];
  const deps = {
    now: () => "NOW",
    getValues: async (_id, range) => {
      if (range.startsWith("'EditLog'")) return log ? [log] : [];
      return [EVENT_HEADER, row(current)];
    },
    updateValues: async (_id, range, values) => calls.push(["write", range, Object.fromEntries(EVENT_HEADER.map((key, i) => [key, values[0][i]]))]),
    logEdit: async (_config, action, eventId, before, after) => calls.push(["log", action, eventId, before, after]),
    clearInstitutionDataCache: () => calls.push(["cache"]),
  };
  return { calls, deps };
}

const config = { spreadsheetId: "s" };

test("reverting an update restores the previous field values and logs a revert", async () => {
  const edited = { ...base, title: "7월 월례회", place: "강당", updatedAt: "u2" };
  const { calls, deps } = harness({ current: edited, log: ["T", "update", "evt_1", JSON.stringify(base), JSON.stringify(edited)] });
  const result = await revertEditLogEntry(config, { logId: "log_5", timestamp: "T" }, deps);

  assert.equal(result.revertedAction, "update");
  const [, range, written] = calls[0];
  assert.equal(range, "'Events'!A2:P2");
  assert.equal(written.title, "월례회");
  assert.equal(written.place, "회의실");
  assert.equal(written.updatedAt, "NOW");
  assert.deepEqual(calls[1].slice(0, 3), ["log", "revert", "evt_1"]);
});

test("reverting a delete brings the event back, reverting a create hides it", async () => {
  const deleted = { ...base, deletedAt: "D", updatedAt: "u2" };
  const undelete = harness({ current: deleted, log: ["T", "delete", "evt_1", JSON.stringify(base), JSON.stringify(deleted)] });
  await revertEditLogEntry(config, { logId: "log_3" }, undelete.deps);
  assert.equal(undelete.calls[0][2].deletedAt, "");

  const uncreate = harness({ current: base, log: ["T", "create", "evt_1", "", JSON.stringify({ ...base, updatedAt: "u1" })] });
  await revertEditLogEntry(config, { logId: "log_2" }, uncreate.deps);
  assert.equal(uncreate.calls[0][2].deletedAt, "NOW");
});

test("a later edit makes revert ask first (409) unless forced", async () => {
  const edited = { ...base, title: "수정1", updatedAt: "u2" };
  const later = { ...edited, title: "수정2", updatedAt: "u3" };
  const log = ["T", "update", "evt_1", JSON.stringify(base), JSON.stringify(edited)];

  const blocked = harness({ current: later, log });
  await assert.rejects(revertEditLogEntry(config, { logId: "log_2" }, blocked.deps), (error) => error.status === 409);
  assert.equal(blocked.calls.length, 0);

  const forced = harness({ current: later, log });
  await revertEditLogEntry(config, { logId: "log_2", force: true }, forced.deps);
  assert.equal(forced.calls[0][2].title, "월례회");
});

test("bulk actions, unknown rows and stale history cannot be reverted", async () => {
  const bulk = harness({ current: base, log: ["T", "restore", "", "", "{}"] });
  await assert.rejects(revertEditLogEntry(config, { logId: "log_2" }, bulk.deps), /자료 복원/);

  const stale = harness({ current: base, log: ["OTHER", "update", "evt_1", "{}", "{}"] });
  await assert.rejects(revertEditLogEntry(config, { logId: "log_2", timestamp: "T" }, stale.deps), /새로고침/);

  for (const logId of ["", "log_1", "log_x", "../1"]) {
    await assert.rejects(revertEditLogEntry(config, { logId }, bulk.deps), /찾을 수 없습니다/, logId);
  }
});

test("history marks single-event entries revertible and shows revert changes", () => {
  const rows = [
    ["timestamp", "action", "eventId", "before", "after"],
    ["t1", "restore", "", "", "{}"],
    ["t2", "revert", "evt_1", JSON.stringify({ ...base, deletedAt: "D" }), JSON.stringify(base)],
  ];
  const [revert, restore] = buildEditHistory(rows).entries;
  assert.equal(revert.label, "되돌리기");
  assert.equal(revert.revertible, true);
  assert.deepEqual(revert.changes[0], { field: "status", label: "상태", before: "삭제됨", after: "표시" });
  assert.equal(restore.revertible, false);
});
