// Turns raw EditLog sheet rows into a readable change history for the school
// admin page: newest first, with Korean labels and field-by-field changes.

export const EDIT_ACTION_LABELS = {
  create: "일정 추가",
  update: "일정 수정",
  delete: "일정 삭제",
  "clear-month": "월 일정 비우기",
  "clear-year": "학년도 일정 비우기",
  holiday: "휴일 저장",
  "refresh-holidays": "공휴일 갱신",
  "import-workbook": "엑셀 가져오기",
  "import-legacy": "기존 탭 가져오기",
  "undo-import": "가져오기 취소",
  restore: "자료 복원",
  revert: "되돌리기",
};

const EVENT_ACTIONS = new Set(["create", "update", "delete", "revert"]);

const FIELD_LABELS = {
  date: "날짜",
  endDate: "종료일",
  category: "구분",
  time: "시간",
  title: "제목",
  place: "장소",
  owner: "담당자",
  memo: "메모",
  includeWeekend: "주말 포함",
  reviewNeeded: "검토 필요",
};

const MAX_VALUE_LENGTH = 200;
const MAX_LIMIT = 100;

// kind: "" (전체) | "event" (일정 추가·수정·삭제) | "bulk" (휴일·가져오기·복원 등)
export function buildEditHistory(rows, { limit = 30, offset = 0, kind = "" } = {}) {
  const safeLimit = clampInt(limit, 1, MAX_LIMIT, 30);
  const safeOffset = clampInt(offset, 0, Number.MAX_SAFE_INTEGER, 0);

  const entries = (rows ?? [])
    .slice(1)
    .map((row, index) => ({ row, rowNumber: index + 2 }))
    .filter(({ row }) => row?.[0] && row?.[1])
    .reverse()
    .filter(({ row }) => matchesKind(row[1], kind));

  return {
    total: entries.length,
    hasMore: safeOffset + safeLimit < entries.length,
    entries: entries.slice(safeOffset, safeOffset + safeLimit).map(({ row, rowNumber }) => toEntry(row, rowNumber)),
  };
}

function matchesKind(action, kind) {
  if (kind === "event") return EVENT_ACTIONS.has(action);
  if (kind === "bulk") return !EVENT_ACTIONS.has(action);
  return true;
}

function toEntry(row, rowNumber) {
  const [timestamp, action, eventId] = row;
  const before = parseJson(row[3]);
  const after = parseJson(row[4]);
  return {
    id: `log_${rowNumber}`,
    timestamp,
    action,
    label: EDIT_ACTION_LABELS[action] ?? action,
    eventId: eventId ?? "",
    revertible: EVENT_ACTIONS.has(action) && Boolean(eventId),
    target: describeTarget(action, before, after),
    changes: describeChanges(action, before, after),
  };
}

function describeTarget(action, before, after) {
  if (EVENT_ACTIONS.has(action)) return eventSummary(action === "delete" ? before : after ?? before);
  if (action === "holiday") return [after?.date, after?.name].filter(Boolean).join(" ");
  const info = after ?? {};
  const parts = [];
  if (info.schoolYear) parts.push(`${info.schoolYear}학년도`);
  if (info.start && info.end) parts.push(`${info.start} ~ ${info.end}`);
  if (info.count !== undefined) parts.push(`${info.count}건`);
  if (action === "restore") parts.push(`일정 ${info.events ?? 0}건 · 휴일 ${info.holidays ?? 0}건 · 구분 ${info.categories ?? 0}건`);
  if (Array.isArray(info.sheets) && info.sheets.length) parts.push(`시트 ${info.sheets.join(", ")}`);
  return parts.join(" · ");
}

function eventSummary(event) {
  if (!event) return "";
  return [event.date, event.title || "(제목 없음)"].filter(Boolean).join(" ");
}

function describeChanges(action, before, after) {
  if ((action === "update" || action === "revert") && before && after) {
    const changes = Object.keys(FIELD_LABELS)
      .filter((field) => normalize(before[field]) !== normalize(after[field]))
      .map((field) => change(field, before[field], after[field]));
    if (Boolean(before.deletedAt) !== Boolean(after.deletedAt)) {
      changes.unshift({ field: "status", label: "상태", before: before.deletedAt ? "삭제됨" : "표시", after: after.deletedAt ? "삭제됨" : "표시" });
    }
    return changes;
  }
  if (action === "create" && after) {
    return ["date", "endDate", "category", "time", "title", "place", "owner"]
      .filter((field) => normalize(after[field]))
      .map((field) => change(field, "", after[field]));
  }
  return [];
}

function change(field, before, after) {
  return { field, label: FIELD_LABELS[field] ?? field, before: shorten(before), after: shorten(after) };
}

function normalize(value) {
  if (value === true) return "TRUE";
  if (value === false) return "FALSE";
  return String(value ?? "").trim();
}

function shorten(value) {
  const text = normalize(value);
  if (text === "TRUE") return "예";
  if (text === "FALSE") return "아니요";
  return text.length > MAX_VALUE_LENGTH ? `${text.slice(0, MAX_VALUE_LENGTH)}…` : text;
}

function parseJson(value) {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function clampInt(value, min, max, fallback) {
  const number = Math.floor(Number(value));
  if (!Number.isFinite(number)) return fallback;
  return Math.min(Math.max(number, min), max);
}
