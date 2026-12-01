import {
  buildMonthView,
  CATEGORY_HEADERS,
  EDIT_LOG_HEADERS,
  EVENT_HEADERS,
  getMonthBounds,
  getMonthOptions,
  getSchoolYearRange,
  getYearMonthFromLegacyTab,
  HOLIDAY_HEADERS,
  isItemInRange,
  makeId,
  normalizeSheetDate,
  objectToRow,
  parseLegacyRows,
  rowsToObjects,
  SETTINGS_HEADERS,
} from "./domain.js";
import {
  appendValues,
  batchGetValues,
  clearValues,
  columnLetter,
  ensureDatabaseSheets,
  getSpreadsheetMetadata,
  getValues,
  quoteSheet,
  updateValues,
} from "./sheets.js";
import { buildEditHistory } from "./editHistory.js";

const DATA_CACHE_TTL_MS = 30_000;
const dataCache = new Map();
const LEGACY_EVENT_HEADERS = EVENT_HEADERS.filter(
  (header) =>
    header !== "endDate" && header !== "reviewNeeded" && header !== "importBatchId" && header !== "memo" && header !== "includeWeekend",
);
const LEGACY_HOLIDAY_HEADERS = HOLIDAY_HEADERS.filter((header) => header !== "endDate" && header !== "includeWeekend");
const EVENTS_LAST_COLUMN = columnLetter(EVENT_HEADERS.length);
const EVENTS_RANGE_ALL = `'Events'!A:${EVENTS_LAST_COLUMN}`;
const HOLIDAYS_LAST_COLUMN = columnLetter(HOLIDAY_HEADERS.length);
const HOLIDAYS_RANGE_ALL = `'Holidays'!A:${HOLIDAYS_LAST_COLUMN}`;

// Rewrites a whole sheet safely: the new rows are written first, then only the
// leftover rows below them are cleared. The old order (clear all -> write) left
// an empty sheet whenever the write failed halfway (network/quota error).
async function rewriteSheetRows(spreadsheetId, sheetName, lastColumn, rows, { write = updateValues, clear = clearValues } = {}) {
  await write(spreadsheetId, `'${sheetName}'!A1:${lastColumn}${rows.length}`, rows);
  await clear(spreadsheetId, `'${sheetName}'!A${rows.length + 1}:${lastColumn}`);
}

export async function ensureInstitutionDatabase(config) {
  return ensureDatabaseSheets(config.spreadsheetId);
}

export async function syncSettingsSheet(config) {
  await ensureInstitutionDatabase(config);
  const rows = [
    SETTINGS_HEADERS,
    ["orgName", config.orgName, new Date().toISOString()],
    ["spreadsheetId", config.spreadsheetId, new Date().toISOString()],
    ["serviceAccountConfigured", config.spreadsheetId ? "TRUE" : "FALSE", new Date().toISOString()],
  ];
  await rewriteSheetRows(config.spreadsheetId, "Settings", "C", rows);
}

export async function listEvents(config) {
  await ensureInstitutionDatabase(config);
  const rows = await getValues(config.spreadsheetId, EVENTS_RANGE_ALL);
  return eventsFromRows(rows);
}

export async function listCategories(config) {
  await ensureInstitutionDatabase(config);
  const rows = await getValues(config.spreadsheetId, "'Categories'!A:D");
  return categoriesFromRows(rows);
}

export async function listHolidays(config) {
  await ensureInstitutionDatabase(config);
  const rows = await getValues(config.spreadsheetId, HOLIDAYS_RANGE_ALL);
  return holidaysFromRows(rows);
}

export async function getMonthData(config, { year, month }, options = {}) {
  const { events, holidays, categories } = await getInstitutionData(config, options);
  const bounds = getMonthBounds(year, month);
  const monthEvents = events.filter((event) => isItemInRange(event, bounds.start, bounds.end));
  const monthHolidays = holidays.filter((holiday) => isItemInRange(holiday, bounds.start, bounds.end));
  return {
    config: {
      orgName: config.orgName,
      spreadsheetId: config.spreadsheetId,
    },
    categories,
    ...buildMonthView({ year, month, events: monthEvents, holidays: monthHolidays }),
  };
}

// Editing is public, so every event field is checked before it reaches the
// sheet: dates must be real YYYY-MM-DD days and text has a sane maximum length.
const EVENT_TEXT_LIMITS = {
  category: 50,
  time: 50,
  title: 200,
  place: 100,
  owner: 100,
  memo: 2000,
  sortOrder: 30,
  reviewNeeded: 10,
};
const EVENT_FIELD_LABELS = { category: "구분", time: "시간", title: "일정 제목", place: "장소", owner: "담당자", memo: "메모" };

export function validateEventInput(input, { partial = false } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw badRequest("일정 정보가 올바르지 않습니다.");
  const clean = {};
  for (const key of ["date", "endDate", ...Object.keys(EVENT_TEXT_LIMITS)]) {
    if (input[key] === undefined || input[key] === null) continue;
    const value = input[key];
    if (!["string", "number"].includes(typeof value)) throw badRequest(`${EVENT_FIELD_LABELS[key] ?? key} 값의 형식이 올바르지 않습니다.`);
    const text = String(value).trim();
    const limit = EVENT_TEXT_LIMITS[key];
    if (limit && text.length > limit) throw badRequest(`${EVENT_FIELD_LABELS[key] ?? key}은(는) ${limit}자 이하로 입력해 주세요.`);
    clean[key] = key === "title" || key === "memo" ? String(value) : text;
  }
  if (!partial || clean.date !== undefined) {
    if (!isValidDateKey(clean.date)) throw badRequest("날짜는 YYYY-MM-DD 형식의 실제 날짜여야 합니다.");
  }
  if (clean.endDate && !isValidDateKey(clean.endDate)) throw badRequest("종료 날짜는 YYYY-MM-DD 형식의 실제 날짜여야 합니다.");
  if (clean.title !== undefined && clean.title.length > EVENT_TEXT_LIMITS.title) throw badRequest("일정 제목은 200자 이하로 입력해 주세요.");
  if (input.includeWeekend !== undefined) clean.includeWeekend = input.includeWeekend === true;
  return clean;
}

function isValidDateKey(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value ?? ""))) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return year >= 2000 && year <= 2100 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function assertDateOrder(date, endDate) {
  if (endDate && endDate < date) throw badRequest("종료 날짜는 시작 날짜보다 빠를 수 없습니다.");
}

function badRequest(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

export async function createEvent(config, rawInput) {
  const input = validateEventInput(rawInput);
  assertDateOrder(input.date, input.endDate);
  const now = new Date().toISOString();
  const event = {
    id: makeId("evt"),
    date: String(input.date ?? ""),
    endDate: String(input.endDate ?? ""),
    category: String(input.category ?? ""),
    time: String(input.time ?? ""),
    title: String(input.title ?? ""),
    place: String(input.place ?? ""),
    owner: String(input.owner ?? ""),
    sortOrder: String(input.sortOrder ?? Date.now()),
    createdAt: now,
    updatedAt: now,
    deletedAt: "",
    reviewNeeded: "",
    importBatchId: "",
    memo: String(input.memo ?? ""),
    includeWeekend: input.includeWeekend === true ? "TRUE" : "FALSE",
  };
  await appendValues(config.spreadsheetId, `'Events'!A2:${EVENTS_LAST_COLUMN}`, [objectToRow(event, EVENT_HEADERS)]);
  await logEdit(config, "create", event.id, "", event);
  clearInstitutionDataCache(config.spreadsheetId);
  return event;
}

export async function updateEvent(config, id, rawInput) {
  const input = validateEventInput(rawInput, { partial: true });
  const rows = await getValues(config.spreadsheetId, EVENTS_RANGE_ALL);
  const { object, rowNumber } = findRowById(rows, EVENT_HEADERS, id, LEGACY_EVENT_HEADERS, isLegacyEventRow);
  assertDateOrder(normalizeSheetDate(input.date ?? object.date), normalizeSheetDate(input.endDate ?? object.endDate));
  const updated = {
    ...object,
    ...Object.fromEntries(["date", "endDate", "category", "time", "title", "place", "owner", "sortOrder", "reviewNeeded", "memo"].map((key) => [key, input[key] ?? object[key] ?? ""])),
    ...(input.includeWeekend === undefined ? {} : { includeWeekend: input.includeWeekend === true ? "TRUE" : "FALSE" }),
    updatedAt: new Date().toISOString(),
  };
  await updateValues(config.spreadsheetId, `'Events'!A${rowNumber}:${EVENTS_LAST_COLUMN}${rowNumber}`, [objectToRow(updated, EVENT_HEADERS)]);
  await logEdit(config, "update", id, object, updated);
  clearInstitutionDataCache(config.spreadsheetId);
  return updated;
}

export async function deleteEvent(config, id) {
  const rows = await getValues(config.spreadsheetId, EVENTS_RANGE_ALL);
  const { object, rowNumber } = findRowById(rows, EVENT_HEADERS, id, LEGACY_EVENT_HEADERS, isLegacyEventRow);
  const deleted = { ...object, deletedAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  await updateValues(config.spreadsheetId, `'Events'!A${rowNumber}:${EVENTS_LAST_COLUMN}${rowNumber}`, [objectToRow(deleted, EVENT_HEADERS)]);
  await logEdit(config, "delete", id, object, deleted);
  clearInstitutionDataCache(config.spreadsheetId);
  return deleted;
}

export async function clearEventsInRange(config, input, deps = {}) {
  const readValues = deps.getValues ?? getValues;
  const clearRows = deps.clearValues ?? clearValues;
  const writeRows = deps.updateValues ?? updateValues;
  const writeLog = deps.logEdit ?? logEdit;
  const clearCache = deps.clearInstitutionDataCache ?? clearInstitutionDataCache;
  const bounds = getClearBounds(input);
  const rows = await readValues(config.spreadsheetId, EVENTS_RANGE_ALL);
  const events = eventsFromRows(rows);
  const remaining = events.filter((event) => !event.date || !isItemInRange(event, bounds.start, bounds.end));
  const removedCount = events.length - remaining.length;
  const nextRows = [EVENT_HEADERS, ...remaining.map((event) => objectToRow(event, EVENT_HEADERS))];

  await rewriteSheetRows(config.spreadsheetId, "Events", EVENTS_LAST_COLUMN, nextRows, { write: writeRows, clear: clearRows });
  await writeLog(config, input.scope === "year" ? "clear-year" : "clear-month", "", "", { ...bounds, count: removedCount });
  clearCache(config.spreadsheetId);
  return { count: removedCount, ...bounds };
}

export async function saveHoliday(config, input) {
  const rows = await getValues(config.spreadsheetId, HOLIDAYS_RANGE_ALL);
  const now = new Date().toISOString();
  const holiday = {
    id: input.id || makeId("hol"),
    date: String(input.date ?? ""),
    endDate: String(input.endDate ?? ""),
    name: String(input.name ?? ""),
    type: String(input.type ?? "기관휴일"),
    source: String(input.source ?? "admin"),
    isHoliday: input.isHoliday === false ? "FALSE" : "TRUE",
    enabled: input.enabled === false ? "FALSE" : "TRUE",
    memo: String(input.memo ?? ""),
    updatedAt: now,
    includeWeekend: input.includeWeekend === false ? "FALSE" : "TRUE",
  };

  const existing = rows.slice(1).findIndex((row) => row[0] === holiday.id);
  if (existing >= 0) {
    const rowNumber = existing + 2;
    await updateValues(config.spreadsheetId, `'Holidays'!A${rowNumber}:${HOLIDAYS_LAST_COLUMN}${rowNumber}`, [
      objectToRow(holiday, HOLIDAY_HEADERS),
    ]);
  } else {
    await appendValues(config.spreadsheetId, `'Holidays'!A2:${HOLIDAYS_LAST_COLUMN}`, [objectToRow(holiday, HOLIDAY_HEADERS)]);
  }
  await logEdit(config, "holiday", holiday.id, "", holiday);
  clearInstitutionDataCache(config.spreadsheetId);
  return holiday;
}

// Replaces only the auto holidays of the refreshed school year (Mar 1 ~ end of Feb).
// Admin-entered holidays and auto holidays of other school years are kept,
// so refreshing 2027 does not erase the red days of past years.
export async function replaceAutoHolidays(config, holidays, schoolYear, deps = {}) {
  const readValues = deps.getValues ?? getValues;
  const clear = deps.clearValues ?? clearValues;
  const write = deps.updateValues ?? updateValues;
  const writeLog = deps.logEdit ?? logEdit;
  const clearCache = deps.clearInstitutionDataCache ?? clearInstitutionDataCache;

  const { start, end } = getSchoolYearRange(schoolYear);
  const existing = holidaysFromRows(await readValues(config.spreadsheetId, HOLIDAYS_RANGE_ALL));
  const keptRows = existing.filter((holiday) => {
    if (holiday.source !== "auto") return true;
    return !(holiday.date >= start && holiday.date <= end);
  });
  const nextRows = [
    HOLIDAY_HEADERS,
    ...keptRows.map((holiday) => objectToRow(holiday, HOLIDAY_HEADERS)),
    ...holidays.map((holiday) => objectToRow(holiday, HOLIDAY_HEADERS)),
  ];
  await rewriteSheetRows(config.spreadsheetId, "Holidays", HOLIDAYS_LAST_COLUMN, nextRows, { write, clear });
  await writeLog(config, "refresh-holidays", "", "", { schoolYear, count: holidays.length });
  clearCache(config.spreadsheetId);
  return holidays;
}

export async function appendImportedEvents(config, imported, meta = {}, deps = {}) {
  const ensureDb = deps.ensureInstitutionDatabase ?? ensureInstitutionDatabase;
  const appendRows = deps.appendValues ?? appendValues;
  const writeLog = deps.logEdit ?? logEdit;
  const clearCache = deps.clearInstitutionDataCache ?? clearInstitutionDataCache;
  const makeBatchId = deps.makeId ?? makeId;
  const warnings = meta.warnings ?? [];
  const sheets = meta.sheets ?? [];
  const action = meta.action ?? "import-workbook";
  const batchId = meta.batchId || (imported?.length ? makeBatchId("batch") : "");
  const events = (imported ?? []).map((event) => ({ ...event, importBatchId: batchId }));

  await ensureDb(config);
  if (events.length > 0) {
    await appendRows(
      config.spreadsheetId,
      `'Events'!A2:${EVENTS_LAST_COLUMN}`,
      events.map((event) => objectToRow(event, EVENT_HEADERS)),
    );
  }
  await writeLog(config, action, "", "", { count: events.length, sheets, warnings, batchId });
  clearCache(config.spreadsheetId);
  return { count: events.length, sheets, warnings, batchId };
}

// Replaces the Events/Holidays/Categories sheets with the contents of a
// backup file downloaded from the 자료 백업 button. Destructive by design -
// the caller (admin UI) is responsible for confirming with the user first.
export async function restoreInstitutionData(config, backup, deps = {}) {
  const ensureDb = deps.ensureInstitutionDatabase ?? ensureInstitutionDatabase;
  const clearRows = deps.clearValues ?? clearValues;
  const writeRows = deps.updateValues ?? updateValues;
  const writeLog = deps.logEdit ?? logEdit;
  const clearCache = deps.clearInstitutionDataCache ?? clearInstitutionDataCache;

  const events = backup?.events;
  const holidays = backup?.holidays;
  const categories = backup?.categories;
  if (!Array.isArray(events) || !Array.isArray(holidays) || !Array.isArray(categories)) {
    throw new Error("백업 파일 형식이 올바르지 않습니다. 자료 백업 버튼으로 내려받은 파일을 선택해 주세요.");
  }
  if (events.some((event) => !event?.id || !event?.date)) {
    throw new Error("백업 파일의 일정 항목이 손상되었습니다. 다른 백업 파일을 선택해 주세요.");
  }

  await ensureDb(config);

  const eventRows = [EVENT_HEADERS, ...events.map((event) => objectToRow(serializeSheetValues(event), EVENT_HEADERS))];
  await rewriteSheetRows(config.spreadsheetId, "Events", EVENTS_LAST_COLUMN, eventRows, { write: writeRows, clear: clearRows });

  const holidayRows = [HOLIDAY_HEADERS, ...holidays.map((holiday) => objectToRow(serializeSheetValues(holiday), HOLIDAY_HEADERS))];
  await rewriteSheetRows(config.spreadsheetId, "Holidays", HOLIDAYS_LAST_COLUMN, holidayRows, { write: writeRows, clear: clearRows });

  const categoryRows = [CATEGORY_HEADERS, ...categories.map((category) => objectToRow(serializeSheetValues(category), CATEGORY_HEADERS))];
  await rewriteSheetRows(config.spreadsheetId, "Categories", "D", categoryRows, { write: writeRows, clear: clearRows });

  await writeLog(config, "restore", "", "", {
    events: events.length,
    holidays: holidays.length,
    categories: categories.length,
    exportedAt: backup.exportedAt ?? "",
  });
  clearCache(config.spreadsheetId);
  return { events: events.length, holidays: holidays.length, categories: categories.length };
}

// Backup JSON carries isHoliday/enabled/active as real booleans (the read
// path converts them for the UI); the sheets store them as "TRUE"/"FALSE"
// strings, so convert back before writing.
function serializeSheetValues(object) {
  return Object.fromEntries(
    Object.entries(object ?? {}).map(([key, value]) => [
      key,
      value === true ? "TRUE" : value === false ? "FALSE" : String(value ?? ""),
    ]),
  );
}

export async function undoImportBatch(config, batchId, deps = {}) {
  const readValues = deps.getValues ?? getValues;
  const clearRows = deps.clearValues ?? clearValues;
  const writeRows = deps.updateValues ?? updateValues;
  const writeLog = deps.logEdit ?? logEdit;
  const clearCache = deps.clearInstitutionDataCache ?? clearInstitutionDataCache;

  if (!String(batchId ?? "").trim()) throw new Error("취소할 가져오기를 찾을 수 없습니다.");

  const rows = await readValues(config.spreadsheetId, EVENTS_RANGE_ALL);
  const events = eventsFromRows(rows);
  const now = new Date().toISOString();
  let removedCount = 0;
  const updated = events.map((event) => {
    if (event.importBatchId !== batchId || event.deletedAt) return event;
    removedCount += 1;
    return { ...event, deletedAt: now, updatedAt: now };
  });

  if (removedCount === 0) throw new Error("이미 취소되었거나 해당 가져오기 내역을 찾을 수 없습니다.");

  const nextRows = [EVENT_HEADERS, ...updated.map((event) => objectToRow(event, EVENT_HEADERS))];
  await rewriteSheetRows(config.spreadsheetId, "Events", EVENTS_LAST_COLUMN, nextRows, { write: writeRows, clear: clearRows });
  await writeLog(config, "undo-import", "", "", { batchId, count: removedCount });
  clearCache(config.spreadsheetId);
  return { count: removedCount };
}

export async function importLegacyMonthlyTabs(config, schoolYear) {
  await ensureInstitutionDatabase(config);
  const metadata = await getSpreadsheetMetadata(config.spreadsheetId);
  const importableSheets = (metadata.sheets ?? [])
    .map((sheet) => sheet.properties.title)
    .filter((title) => getYearMonthFromLegacyTab(title, schoolYear));

  const imported = [];
  const warnings = [];
  for (const title of importableSheets) {
    const rows = await getValues(config.spreadsheetId, `${quoteSheet(title)}!A1:G1000`);
    const result = parseLegacyRows(rows, { schoolYear, tabTitle: title });
    warnings.push(...result.warnings);
    imported.push(...result.events);
  }

  return appendImportedEvents(config, imported, {
    action: "import-legacy",
    sheets: importableSheets,
    warnings,
  });
}

export function clearInstitutionDataCache(spreadsheetId) {
  dataCache.delete(String(spreadsheetId ?? ""));
}

async function getInstitutionData(config, options = {}) {
  const spreadsheetId = config.spreadsheetId;
  const now = options.now?.() ?? Date.now();
  const cacheTtlMs = options.cacheTtlMs ?? DATA_CACHE_TTL_MS;
  const cached = dataCache.get(spreadsheetId);
  if (cacheTtlMs > 0 && cached && now - cached.createdAt < cacheTtlMs) return cached.data;

  const readBatch = options.batchGetValues ?? batchGetValues;
  const [eventRows, holidayRows, categoryRows] = await readBatch(spreadsheetId, [
    EVENTS_RANGE_ALL,
    HOLIDAYS_RANGE_ALL,
    "'Categories'!A:D",
  ]);

  const data = {
    events: eventsFromRows(eventRows),
    holidays: holidaysFromRows(holidayRows),
    categories: categoriesFromRows(categoryRows),
  };
  if (cacheTtlMs > 0) dataCache.set(spreadsheetId, { createdAt: now, data });
  return data;
}

function eventsFromRows(rows) {
  return rowsToObjectsWithLegacyRows(rows, EVENT_HEADERS, LEGACY_EVENT_HEADERS, isLegacyEventRow).map((event) => ({
    ...event,
    date: normalizeSheetDate(event.date),
    endDate: normalizeSheetDate(event.endDate),
  }));
}

function categoriesFromRows(rows) {
  return rowsToObjects(rows, CATEGORY_HEADERS).map((category) => ({
    ...category,
    active: category.active !== "FALSE",
  }));
}

function holidaysFromRows(rows) {
  return rowsToObjectsWithLegacyRows(rows, HOLIDAY_HEADERS, LEGACY_HOLIDAY_HEADERS, isLegacyHolidayRow).map((holiday) => ({
    ...holiday,
    date: normalizeSheetDate(holiday.date),
    endDate: normalizeSheetDate(holiday.endDate),
    isHoliday: holiday.isHoliday !== "FALSE",
    enabled: holiday.enabled !== "FALSE",
  }));
}

function rowsToObjectsWithLegacyRows(rows, headers, legacyHeaders, isLegacyRow) {
  return rows
    .slice(1)
    .filter((row) => row.some((cell) => String(cell ?? "").trim() !== ""))
    .map((row) => rowToObject(row, headers, isLegacyRow(row) ? legacyHeaders : headers));
}

function rowToObject(row, headers, sourceHeaders = headers) {
  const values = Object.fromEntries(sourceHeaders.map((header, index) => [header, String(row[index] ?? "").trim()]));
  return Object.fromEntries(headers.map((header) => [header, values[header] ?? ""]));
}

function isLegacyEventRow(row) {
  return row.length === LEGACY_EVENT_HEADERS.length && (isFilledNonDate(row[2]) || looksLikeTime(row[3]));
}

function isLegacyHolidayRow(row) {
  return row.length === LEGACY_HOLIDAY_HEADERS.length && isFilledNonDate(row[2]);
}

function isFilledNonDate(value) {
  const text = String(value ?? "").trim();
  return text !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(text);
}

function looksLikeTime(value) {
  return /^\d{1,2}:\d{2}/.test(String(value ?? "").trim());
}

function getClearBounds(input) {
  const schoolYear = Number(input?.schoolYear);
  if (!Number.isInteger(schoolYear)) throw new Error("학년도를 입력해 주세요.");
  if (input?.scope === "year") return getSchoolYearRange(schoolYear);

  const month = Number(input?.month);
  const option = getMonthOptions(schoolYear).find((item) => item.month === month);
  if (!option) throw new Error("월을 선택해 주세요.");
  return getMonthBounds(option.year, option.month);
}

// One uncached batch read of every data sheet, in the same shape as the
// 자료 백업 download, so manual and automatic backups are interchangeable.
export async function exportInstitutionData(config, options = {}) {
  const data = await getInstitutionData(config, { ...options, cacheTtlMs: 0 });
  return { orgName: config.orgName, exportedAt: new Date().toISOString(), ...data };
}

// Undo one event change from the history. Only single-event actions can be
// reverted; bulk actions (복원, 비우기, 공휴일 갱신) go through 자료 복원.
const REVERTIBLE_ACTIONS = new Set(["create", "update", "delete", "revert"]);
const REVERT_FIELDS = ["date", "endDate", "category", "time", "title", "place", "owner", "sortOrder", "reviewNeeded", "memo", "includeWeekend", "deletedAt"];

export async function revertEditLogEntry(config, { logId, timestamp, force = false } = {}, deps = {}) {
  const readValues = deps.getValues ?? getValues;
  const writeRows = deps.updateValues ?? updateValues;
  const writeLog = deps.logEdit ?? logEdit;
  const clearCache = deps.clearInstitutionDataCache ?? clearInstitutionDataCache;
  const nowIso = (deps.now ?? (() => new Date().toISOString()))();

  const logRow = Number(String(logId ?? "").replace(/^log_/, ""));
  if (!Number.isInteger(logRow) || logRow < 2) throw badRequest("되돌릴 이력을 찾을 수 없습니다.");
  const [entry] = await readValues(config.spreadsheetId, `'EditLog'!A${logRow}:E${logRow}`);
  if (!entry || (timestamp && entry[0] !== timestamp)) throw badRequest("되돌릴 이력을 찾을 수 없습니다. 이력을 새로고침해 주세요.");

  const [, action, eventId] = entry;
  if (!REVERTIBLE_ACTIONS.has(action) || !eventId) {
    throw badRequest("이 작업은 하나씩 되돌릴 수 없습니다. 자동 백업이나 자료 복원을 이용해 주세요.");
  }
  const before = parseLogJson(entry[3]);
  const after = parseLogJson(entry[4]);

  const rows = await readValues(config.spreadsheetId, EVENTS_RANGE_ALL);
  const { object: current, rowNumber } = findRowById(rows, EVENT_HEADERS, eventId, LEGACY_EVENT_HEADERS, isLegacyEventRow);

  // If the event changed again after this entry, undoing it would silently
  // throw away the later edit - ask first.
  if (!force && after?.updatedAt && current.updatedAt && current.updatedAt !== after.updatedAt) {
    const error = new Error("이 기록 이후에 같은 일정이 다시 바뀌었습니다. 그래도 이 기록 이전 상태로 되돌릴까요?");
    error.status = 409;
    throw error;
  }

  let reverted;
  if (action === "create") {
    if (current.deletedAt) throw badRequest("이미 삭제된 일정입니다.");
    reverted = { ...current, deletedAt: nowIso, updatedAt: nowIso };
  } else {
    if (!before) throw badRequest("이 기록에는 되돌릴 이전 값이 없습니다.");
    reverted = {
      ...current,
      ...Object.fromEntries(REVERT_FIELDS.map((field) => [field, before[field] ?? ""])),
      updatedAt: nowIso,
    };
  }

  await writeRows(config.spreadsheetId, `'Events'!A${rowNumber}:${EVENTS_LAST_COLUMN}${rowNumber}`, [objectToRow(reverted, EVENT_HEADERS)]);
  await writeLog(config, "revert", eventId, current, reverted);
  clearCache(config.spreadsheetId);
  return { event: reverted, revertedAction: action };
}

function parseLogJson(value) {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

// Reads the EditLog sheet straight from Sheets (no cache) for the admin history view.
export async function listEditHistory(config, options = {}, deps = {}) {
  const readValues = deps.getValues ?? getValues;
  const rows = await readValues(config.spreadsheetId, "'EditLog'!A:E");
  return buildEditHistory(rows, options);
}

async function logEdit(config, action, eventId, before, after) {
  await appendValues(config.spreadsheetId, "'EditLog'!A2:E", [
    objectToRow(
      {
        timestamp: new Date().toISOString(),
        action,
        eventId,
        before: before ? JSON.stringify(before) : "",
        after: after ? JSON.stringify(after) : "",
      },
      EDIT_LOG_HEADERS,
    ),
  ]);
}

function findRowById(rows, headers, id, legacyHeaders = headers, isLegacyRow = () => false) {
  const rowIndex = rows.slice(1).findIndex((row) => row[0] === id);
  if (rowIndex < 0) throw new Error("행사를 찾을 수 없습니다.");
  const row = rows[rowIndex + 1];
  return {
    rowNumber: rowIndex + 2,
    object: rowToObject(row, headers, isLegacyRow(row) ? legacyHeaders : headers),
  };
}
