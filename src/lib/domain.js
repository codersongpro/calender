const DAY_NAMES = ["일", "월", "화", "수", "목", "금", "토"];

export const EVENT_HEADERS = [
  "id",
  "date",
  "endDate",
  "category",
  "time",
  "title",
  "place",
  "owner",
  "sortOrder",
  "createdAt",
  "updatedAt",
  "deletedAt",
  "reviewNeeded",
  "importBatchId",
  "memo",
  "includeWeekend",
];

export const CATEGORY_HEADERS = ["name", "color", "sortOrder", "active"];

export const HOLIDAY_HEADERS = [
  "id",
  "date",
  "endDate",
  "name",
  "type",
  "source",
  "isHoliday",
  "enabled",
  "memo",
  "updatedAt",
  "includeWeekend",
];

export const SETTINGS_HEADERS = ["key", "value", "updatedAt"];
export const EDIT_LOG_HEADERS = ["timestamp", "action", "eventId", "before", "after"];

export const DEFAULT_CATEGORIES = [
  ["출장", "#0f766e", 10, "TRUE"],
  ["행사", "#2563eb", 20, "TRUE"],
  ["협의", "#7c3aed", 30, "TRUE"],
  ["심사", "#be123c", 40, "TRUE"],
  ["연수", "#c2410c", 50, "TRUE"],
  ["교육", "#047857", 60, "TRUE"],
  ["회의", "#ca8a04", 70, "TRUE"],
  ["체험", "#6d28d9", 80, "TRUE"],
];

export function toDateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

// Google Sheets can coerce a written "2026-09-01" into a serial number (days
// since 1899-12-30). Convert such serials back to an ISO date key so date-range
// filtering keeps working even for rows saved before writes switched to RAW.
export function normalizeSheetDate(value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(text)) {
    const [year, month, day] = text.split("-").map(Number);
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }
  if (/^\d{4,6}(\.\d+)?$/.test(text)) {
    const serial = Math.floor(Number(text));
    if (serial > 20000 && serial < 80000) {
      const date = new Date(Date.UTC(1899, 11, 30) + serial * 86400000);
      const year = date.getUTCFullYear();
      const month = String(date.getUTCMonth() + 1).padStart(2, "0");
      const day = String(date.getUTCDate()).padStart(2, "0");
      return `${year}-${month}-${day}`;
    }
  }
  return text;
}

export function parseDateKey(value) {
  const [year, month, day] = String(value).split("-").map(Number);
  return new Date(year, month - 1, day);
}

export function addDays(dateKey, days) {
  const date = parseDateKey(dateKey);
  date.setDate(date.getDate() + days);
  return toDateKey(date);
}

export function getSchoolYearRange(schoolYear) {
  const start = new Date(Number(schoolYear), 2, 1);
  const end = new Date(Number(schoolYear) + 1, 2, 0);
  return {
    start: toDateKey(start),
    end: toDateKey(end),
  };
}

export function getCurrentSchoolYear(now = new Date()) {
  const month = now.getMonth() + 1;
  return month >= 3 ? now.getFullYear() : now.getFullYear() - 1;
}

export function getMonthOptions(schoolYear) {
  const baseYear = Number(schoolYear);
  return Array.from({ length: 12 }, (_, index) => {
    const monthIndex = index + 3;
    const month = monthIndex <= 12 ? monthIndex : monthIndex - 12;
    const year = monthIndex <= 12 ? baseYear : baseYear + 1;
    return {
      year,
      month,
      key: `${year}-${String(month).padStart(2, "0")}`,
      label: year === baseYear ? `${month}월` : `${year}.${month}월`,
    };
  });
}

export function getMonthBounds(year, month) {
  const start = new Date(Number(year), Number(month) - 1, 1);
  const end = new Date(Number(year), Number(month), 0);
  return {
    start: toDateKey(start),
    end: toDateKey(end),
  };
}

export function getMonthDays(year, month) {
  const end = new Date(Number(year), Number(month), 0).getDate();
  return Array.from({ length: end }, (_, index) => {
    const day = index + 1;
    const date = new Date(Number(year), Number(month) - 1, day);
    return {
      date: toDateKey(date),
      day,
      weekday: DAY_NAMES[date.getDay()],
      isSaturday: date.getDay() === 6,
      isSunday: date.getDay() === 0,
    };
  });
}

export function isDateInRange(dateKey, start, end) {
  return dateKey >= start && dateKey <= end;
}

export function getDateRangeEnd(item) {
  const start = String(item?.date ?? "");
  if (!start) return "";
  const end = String(item?.endDate ?? "").trim();
  return end && end >= start ? end : start;
}

export function isItemOnDate(item, dateKey) {
  return item.date <= dateKey && dateKey <= getDateRangeEnd(item);
}

export function isItemInRange(item, start, end) {
  return item.date <= end && getDateRangeEnd(item) >= start;
}

function isWeekendDateKey(dateKey) {
  const weekday = parseDateKey(dateKey).getDay();
  return weekday === 0 || weekday === 6;
}

// A multi-day event's date range doesn't occur on the Saturday/Sunday it
// spans by default (school events like a week-long program usually mean
// school days) - includeWeekend on the event opts a specific event into
// also showing on those weekend days.
export function isEventOnDate(event, dateKey) {
  if (!isItemOnDate(event, dateKey)) return false;
  if (isWeekendDateKey(dateKey) && !normalizeBoolean(event.includeWeekend, false)) return false;
  return true;
}

export function normalizeBoolean(value, defaultValue = false) {
  if (value === true || value === "TRUE" || value === "true" || value === "Y") return true;
  if (value === false || value === "FALSE" || value === "false" || value === "N") return false;
  return defaultValue;
}

// Each holiday's own `includeWeekend` field (checked at entry time, default
// true) decides whether ITS adjacent Saturday/Sunday joins the cluster - a
// holiday marked "주말 제외" simply won't reach across the weekend next to
// it, while one marked "주말 포함" absorbs the whole adjacent weekend block
// into the same run. Weekends themselves never carry that flag; they only
// join because a neighboring holiday pulls them in.
export function calculateHolidayClusters(holidays, start, end) {
  const enabledHolidayDates = new Set();
  const weekendBridgeDates = new Set();
  const dateNames = new Map();

  for (const holiday of holidays) {
    if (!normalizeBoolean(holiday.enabled, true) || !normalizeBoolean(holiday.isHoliday, true)) continue;
    const bridgesWeekend = normalizeBoolean(holiday.includeWeekend, true);
    for (let day = holiday.date; day && day <= getDateRangeEnd(holiday); day = addDays(day, 1)) {
      enabledHolidayDates.add(day);
      if (bridgesWeekend) weekendBridgeDates.add(day);
      if (!dateNames.has(day)) dateNames.set(day, []);
      dateNames.get(day).push(holiday.name);
    }
  }

  const candidates = new Set(enabledHolidayDates);
  // Weekends always come as a Saturday+Sunday pair, so it's enough to walk
  // Saturdays and pull in the whole pair together when either side of it
  // touches a bridging holiday date.
  for (let day = start; day <= end; day = addDays(day, 1)) {
    if (parseDateKey(day).getDay() !== 6) continue;
    const saturday = day;
    const sunday = addDays(day, 1);
    const bridges = weekendBridgeDates.has(addDays(saturday, -1)) || weekendBridgeDates.has(addDays(sunday, 1));
    if (!bridges) continue;
    if (saturday >= start && saturday <= end) candidates.add(saturday);
    if (sunday >= start && sunday <= end) candidates.add(sunday);
  }

  const sortedCandidates = [...candidates].sort();
  const clusters = [];
  let current = null;

  for (const day of sortedCandidates) {
    if (!current) {
      current = [day];
      continue;
    }
    if (addDays(current[current.length - 1], 1) === day) {
      current.push(day);
    } else {
      pushHolidayCluster(clusters, current, dateNames);
      current = [day];
    }
  }
  if (current) pushHolidayCluster(clusters, current, dateNames);

  return clusters.filter((cluster) => cluster.days >= 3 && cluster.names.length > 0);
}

function pushHolidayCluster(clusters, days, dateNames) {
  const names = [...new Set(days.flatMap((day) => dateNames.get(day) ?? []))];
  const includesWeekend = days.some((day) => {
    const weekday = parseDateKey(day).getDay();
    return weekday === 0 || weekday === 6;
  });
  clusters.push({
    start: days[0],
    end: days[days.length - 1],
    days: days.length,
    names,
    includesWeekend,
  });
}

export function rowsToObjects(rows, headers) {
  return rows
    .slice(1)
    .filter((row) => row.some((cell) => String(cell ?? "").trim() !== ""))
    .map((row) =>
      Object.fromEntries(headers.map((header, index) => [header, String(row[index] ?? "").trim()])),
    );
}

export function objectToRow(object, headers) {
  return headers.map((header) => object[header] ?? "");
}

export function buildMonthCsv(monthData) {
  const rows = [
    ["기관명", "학년도", "월"],
    [monthData.config?.orgName ?? "", monthData.year, monthData.month],
    [],
    ["날짜", "요일", "구분", "시간", "일정 제목", "장소", "담당자"],
  ];

  for (const day of monthData.days ?? []) {
    const events = day.events?.length ? day.events : [null];
    for (const event of events) {
      rows.push([
        day.date,
        day.weekday,
        event?.category ?? "",
        event?.time ?? "",
        event?.title ?? "",
        event?.place ?? "",
        event?.owner ?? "",
      ]);
    }
  }

  return rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}

export function getRowCountForDays(days) {
  return (days ?? []).reduce((count, day) => count + Math.max(day.events?.length ?? 0, 1), 0);
}

export function getPrintRowCount(monthData) {
  return getRowCountForDays(monthData.days);
}

// A blank day (no events) only needs to show a date number, so it's given a
// fraction of a normal row's height instead of a full unit. A table cell's
// height is only a *minimum* in real browser layout - content that doesn't
// fit still forces the row taller - so this can't shrink arbitrarily close
// to zero: the blank row gets its own smaller font (see --print-font-size-
// blank in globals.css) sized to actually fit within this fraction.
export const PRINT_BLANK_ROW_WEIGHT = 0.5;
// A day's first row stacks the holiday-name line above the event title, so
// it needs a full extra line of room (same reasoning: a table cell can't be
// forced shorter than the text it has to hold at the shared font size).
export const PRINT_HOLIDAY_ROW_EXTRA_WEIGHT = 1;

// Holiday names to show for a day, skipping any that exactly match the title
// of the event already printed on that same row. Imported school workbooks
// commonly list a holiday like "삼일절" as its own event, which would
// otherwise print the identical name twice, stacked in one cell, for no
// reason - and force every row on the page to shrink to leave room for that
// avoidable second line.
//
// The "N일 연휴" run label is only added for a cluster that's entirely
// weekdays: a cluster that also swallows a Saturday/Sunday is already
// visually obvious as a long weekend from the red/warm shading on those
// days, so spelling it out again as "연휴" would be redundant - it only
// earns the explicit label when it's telling you something the shading
// alone doesn't (that these particular weekdays are also a break).
export function getHolidayLineNames(day, firstEventTitle) {
  const names = (day.holidays ?? []).map((holiday) => holiday.name).filter(Boolean);
  if (
    day.holidayCluster &&
    !day.holidayCluster.includesWeekend &&
    !names.includes(`${day.holidayCluster.days}일 연휴`)
  ) {
    names.push(`${day.holidayCluster.days}일 연휴`);
  }
  return names.filter((name) => name !== firstEventTitle);
}

// CSS class controlling how tall a single print row renders: a blank day
// collapses to a sliver, a row that stacks a holiday name gets extra room,
// and everything else is a normal single line.
export function getPrintRowClass(day, event, index) {
  const holidayNames = index === 0 ? getHolidayLineNames(day, event?.title) : [];
  if (!event) return holidayNames.length > 0 ? "print-row-normal" : "print-row-blank";
  return holidayNames.length > 0 ? "print-row-holiday" : "print-row-normal";
}

function getPrintRowWeightValue(day, event, index) {
  const holidayNames = index === 0 ? getHolidayLineNames(day, event?.title) : [];
  if (!event) return holidayNames.length > 0 ? 1 : PRINT_BLANK_ROW_WEIGHT;
  return holidayNames.length > 0 ? 1 + PRINT_HOLIDAY_ROW_EXTRA_WEIGHT : 1;
}

// Total vertical "weight" (in row-units) a day's printed rows need. Unlike a
// flat row count, this reflects that blank days barely need any space and
// holiday-stacked rows need extra, so the leftover space can go to genuinely
// full rows instead of being spread flat across every row alike.
export function getDayPrintWeight(day) {
  const events = day.events?.length ? day.events : [null];
  return events.reduce((sum, event, index) => sum + getPrintRowWeightValue(day, event, index), 0);
}

export function getPrintWeightForDays(days) {
  return (days ?? []).reduce((sum, day) => sum + getDayPrintWeight(day), 0);
}

// Split a month's days across print pages so each page's total print weight
// is as close to equal as possible, without splitting a single day's rows
// across two pages (a day with several events always stays together).
export function splitDaysForPrint(days, pageCount) {
  const list = days ?? [];
  const count = Math.max(1, Math.floor(Number(pageCount) || 1));
  if (count <= 1 || list.length <= 1) return [list];

  const rowCounts = list.map((day) => getDayPrintWeight(day));
  const total = rowCounts.reduce((sum, n) => sum + n, 0);

  const pages = [];
  let dayIndex = 0;
  let rowsSoFar = 0;
  for (let page = 1; page <= count; page++) {
    const isLastPage = page === count;
    const targetRows = (total * page) / count;
    const group = [];
    while (dayIndex < list.length) {
      const remainingDaysAfterThis = list.length - dayIndex - 1;
      const remainingPagesAfterThis = count - page;
      if (!isLastPage && group.length > 0 && remainingDaysAfterThis < remainingPagesAfterThis) break;
      group.push(list[dayIndex]);
      rowsSoFar += rowCounts[dayIndex];
      dayIndex++;
      if (!isLastPage && rowsSoFar >= targetRows) break;
    }
    pages.push(group);
  }
  return pages.filter((group) => group.length > 0);
}

export const PRINT_MARGIN_MM = 5;

export const PRINT_PAPER_SIZES = {
  A4: { label: "A4", widthMm: 210, heightMm: 297 },
  A3: { label: "A3", widthMm: 297, heightMm: 420 },
  B4: { label: "B4", widthMm: 257, heightMm: 364 },
  LETTER: { label: "Letter", widthMm: 215.9, heightMm: 279.4 },
  LEGAL: { label: "Legal", widthMm: 215.9, heightMm: 355.6 },
};

export function getPrintPaper(paperKey) {
  return PRINT_PAPER_SIZES[paperKey] || PRINT_PAPER_SIZES.A4;
}

// Usable page height once top/bottom print margins are subtracted; this is
// what --print-page-height should be set to so rows scale to fill exactly
// one sheet of the selected paper.
export function getPrintContentHeightMm(paperKey) {
  return getPrintPaper(paperKey).heightMm - PRINT_MARGIN_MM * 2;
}

export function makeId(prefix = "id") {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function getYearMonthFromLegacyTab(tabTitle, schoolYear) {
  const normalized = String(tabTitle).trim();
  const simple = normalized.match(/^(\d{1,2})월$/);
  if (simple) {
    const month = Number(simple[1]);
    return {
      year: month >= 3 ? Number(schoolYear) : Number(schoolYear) + 1,
      month,
    };
  }

  const dotted = normalized.match(/(?:^|\D)(\d{2,4})\.(\d{1,2})월$/);
  if (dotted) {
    const rawYear = Number(dotted[1]);
    const year = rawYear < 100 ? 2000 + rawYear : rawYear;
    return { year, month: Number(dotted[2]) };
  }

  return null;
}

export function parseLegacyRows(rows, { schoolYear, tabTitle }) {
  const yearMonth = getYearMonthFromLegacyTab(tabTitle, schoolYear);
  if (!yearMonth) return { events: [], warnings: [`월 탭 이름을 해석할 수 없습니다: ${tabTitle}`] };

  const headerIndex = rows.findIndex((row) =>
    ["일", "요일", "구분"].every((header) => row.map((cell) => String(cell).trim()).includes(header)),
  );
  if (headerIndex < 0) return { events: [], warnings: [`헤더를 찾을 수 없습니다: ${tabTitle}`] };

  const events = [];
  const warnings = [];
  let currentDay = null;
  let currentSortOrder = 0;

  for (const row of rows.slice(headerIndex + 1)) {
    const parsedDay = Number(String(row[0] ?? "").trim());
    const isNewDay = Boolean(parsedDay);
    if (isNewDay) {
      currentDay = parsedDay;
      currentSortOrder = 0;
    }
    const day = currentDay;
    if (!day) continue;

    const titles = splitLines(row[4]);
    if (titles.length === 0) continue;

    const categoryLines = splitLines(row[2], true);
    const timeLines = splitLines(row[3], true);
    const placeLines = splitLines(row[5], true);
    const ownerLines = splitLines(row[6], true);
    const lineSources = [categoryLines, timeLines, placeLines, ownerLines];
    const reviewNeeded = lineSources.some((lines) => lines.length > 1 && lines.length !== titles.length);

    if (reviewNeeded) warnings.push(`${tabTitle} ${day}일 "${titles[0]}" 등 행의 줄 수가 맞지 않아 검토가 필요합니다.`);

    titles.forEach((title, index) => {
      const date = toDateKey(new Date(yearMonth.year, yearMonth.month - 1, day));
      events.push({
        id: makeId("evt"),
        date,
        endDate: inferEndDateFromTitle(title, date),
        category: pickLegacyLine(categoryLines, index),
        time: pickLegacyLine(timeLines, index),
        title,
        place: pickLegacyLine(placeLines, index),
        owner: pickLegacyLine(ownerLines, index),
        sortOrder: currentSortOrder + index + 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        deletedAt: "",
        reviewNeeded: reviewNeeded ? "TRUE" : "",
      });
    });
    currentSortOrder += titles.length;
  }

  return { events, warnings };
}

function splitLines(value, keepBlankLeading = false) {
  const rawLines = String(value ?? "").split(/\r?\n/);
  const lines = keepBlankLeading ? rawLines.map((line) => line.trim()) : rawLines.map((line) => line.trim()).filter(Boolean);
  if (!keepBlankLeading) return lines;
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

function csvCell(value) {
  let text = String(value ?? "");
  // Excel runs cells starting with = + - @ (or tab/CR) as formulas. Event titles
  // are publicly editable, so prefix them with ' to keep them plain text.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function pickLegacyLine(lines, index) {
  if (lines.length === 0) return "";
  if (lines.length === 1) return lines[0];
  return lines[index] ?? "";
}

function inferEndDateFromTitle(title, dateKey) {
  const match = String(title ?? "").match(/(?:^|[^\d])(\d{1,2})[./](\d{1,2})\.?\s*~\s*(?:(\d{1,2})[./])?(\d{1,2})\.?/);
  if (!match) return "";

  const date = parseDateKey(dateKey);
  const startMonth = Number(match[1]);
  const startDay = Number(match[2]);
  if (startMonth !== date.getMonth() + 1 || startDay !== date.getDate()) return "";

  const endMonth = Number(match[3] || startMonth);
  const endDay = Number(match[4]);
  const endYear = endMonth < startMonth ? date.getFullYear() + 1 : date.getFullYear();
  const endDate = toDateKey(new Date(endYear, endMonth - 1, endDay));
  return endDate > dateKey ? endDate : "";
}

export function buildMonthView({ year, month, events, holidays }) {
  const bounds = getMonthBounds(year, month);
  const days = getMonthDays(year, month);
  const holidayClusters = calculateHolidayClusters(holidays, bounds.start, bounds.end);

  return {
    year: Number(year),
    month: Number(month),
    days: days.map((day) => {
      const dayEvents = events
        .filter((event) => isEventOnDate(event, day.date) && !event.deletedAt)
        .sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0) || String(a.time).localeCompare(String(b.time)));
      const dayHolidays = holidays.filter(
        (holiday) => isItemOnDate(holiday, day.date) && normalizeBoolean(holiday.enabled, true),
      );
      const cluster = holidayClusters.find((item) => day.date >= item.start && day.date <= item.end);
      return {
        ...day,
        events: dayEvents,
        holidays: dayHolidays,
        holidayCluster: cluster ?? null,
      };
    }),
    holidayClusters,
  };
}
