import { makeId } from "./domain.js";
import { replaceAutoHolidays } from "./sheetsDb.js";

const ENDPOINT = "https://apis.data.go.kr/B090041/openapi/service/SpcdeInfoService/getHoliDeInfo";

export async function refreshSchoolYearHolidays(config, schoolYear) {
  const serviceKey = getPublicDataServiceKey(config);
  if (!serviceKey) {
    throw new Error("공공데이터포털 서비스키가 필요합니다. 학교 관리에서 서비스키를 저장하거나 PUBLIC_DATA_SERVICE_KEY 환경변수를 설정해 주세요.");
  }

  const requests = [];
  for (let month = 3; month <= 12; month += 1) requests.push(fetchHolidayMonth(serviceKey, schoolYear, month));
  for (let month = 1; month <= 2; month += 1) requests.push(fetchHolidayMonth(serviceKey, Number(schoolYear) + 1, month));

  const holidays = (await Promise.all(requests))
    .flat()
    .map((item) => ({
      id: `auto_${item.locdate}_${safeId(item.dateName)}`,
      date: `${String(item.locdate).slice(0, 4)}-${String(item.locdate).slice(4, 6)}-${String(item.locdate).slice(6, 8)}`,
      name: item.dateName,
      type: inferHolidayType(item.dateName),
      source: "auto",
      isHoliday: item.isHoliday === "Y" ? "TRUE" : "FALSE",
      enabled: "TRUE",
      memo: "",
      updatedAt: new Date().toISOString(),
    }))
    .filter((holiday) => holiday.isHoliday === "TRUE");

  // A school year always has holidays (삼일절, 추석 ...). Zero means the API
  // answered with nothing usable, so keep the existing holidays untouched.
  if (holidays.length === 0) {
    throw new Error(
      `${schoolYear}학년도 공휴일을 하나도 받지 못해 기존 공휴일을 그대로 두었습니다. 서비스키 상태를 확인하거나 잠시 후 다시 시도해 주세요.`,
    );
  }

  return replaceAutoHolidays(config, holidays, Number(schoolYear));
}

export function getPublicDataServiceKey(config = {}) {
  return normalizePublicDataServiceKey(config.publicDataServiceKey || process.env.PUBLIC_DATA_SERVICE_KEY || "");
}

export function getPublicDataServiceKeyState(config = {}) {
  const schoolConfigured = Boolean(String(config.publicDataServiceKey ?? "").trim());
  const environmentConfigured = Boolean(String(process.env.PUBLIC_DATA_SERVICE_KEY ?? "").trim());
  return {
    publicDataServiceKeyConfigured: schoolConfigured || environmentConfigured,
    publicDataServiceKeyStored: schoolConfigured,
    publicDataServiceKeyFromEnv: !schoolConfigured && environmentConfigured,
    publicDataServiceKeySource: schoolConfigured ? "school" : environmentConfigured ? "environment" : "missing",
  };
}

async function fetchHolidayMonth(serviceKey, year, month) {
  const params = new URLSearchParams({
    ServiceKey: serviceKey,
    pageNo: "1",
    numOfRows: "50",
    solYear: String(year),
    solMonth: String(month).padStart(2, "0"),
  });

  const response = await fetch(`${ENDPOINT}?${params.toString()}`);
  if (!response.ok) {
    const message = await response.text();
    throw new Error(formatPublicDataApiError(response.status, message));
  }
  return parseHolidayResponse(await response.text());
}

// The portal often answers errors (expired/unregistered key, traffic limit)
// with HTTP 200 and an error body, so the result code must be checked too.
export function parseHolidayResponse(xml) {
  const text = String(xml ?? "");
  const resultCode = tagValue(text, "resultCode");
  const reasonCode = tagValue(text, "returnReasonCode");
  const isError = (resultCode && !/^0+$/.test(resultCode)) || (reasonCode && !/^0+$/.test(reasonCode)) || (!resultCode && !/<item>/.test(text));
  if (isError) {
    const apiMessage = tagValue(text, "returnAuthMsg") || tagValue(text, "resultMsg") || tagValue(text, "errMsg") || "응답 형식을 알 수 없습니다";
    throw new Error(`공휴일 API 응답 오류: ${apiMessage}${reasonCode || resultCode ? ` (코드 ${reasonCode || resultCode})` : ""}`);
  }
  return parseHolidayXml(text);
}

export function normalizePublicDataServiceKey(value) {
  let key = String(value ?? "").trim();
  if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
    key = key.slice(1, -1).trim();
  }
  if (/%[0-9a-f]{2}/i.test(key)) {
    try {
      key = decodeURIComponent(key);
    } catch {
      // Keep the original key if a user-entered percent sign is not a valid escape.
    }
  }
  return key;
}

export function formatPublicDataApiError(status, body) {
  const message = String(body ?? "");
  if (status === 403) {
    return [
      "공공데이터포털 공휴일 API가 서비스키를 거부했습니다.",
      "한국천문연구원 특일 정보 API 활용신청이 승인되었는지, 만료되거나 다른 계정의 키가 아닌지 확인해 주세요.",
      "포털에서 Encoding 인증키를 복사했다면 Decoding 인증키를 넣거나 키를 다시 저장해 주세요.",
    ].join(" ");
  }

  const apiMessage = tagValue(message, "returnAuthMsg") || tagValue(message, "errMsg") || tagValue(message, "message");
  return `공휴일 API 호출 실패: ${status}${apiMessage ? ` ${apiMessage}` : ` ${message}`}`;
}

function parseHolidayXml(xml) {
  const items = [];
  const matches = String(xml).matchAll(/<item>([\s\S]*?)<\/item>/g);
  for (const match of matches) {
    items.push({
      dateName: tagValue(match[1], "dateName"),
      isHoliday: tagValue(match[1], "isHoliday"),
      locdate: tagValue(match[1], "locdate"),
    });
  }
  return items.filter((item) => item.locdate && item.dateName);
}

function tagValue(xml, tag) {
  const match = String(xml).match(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`));
  return match ? decodeXml(match[1].trim()) : "";
}

function decodeXml(value) {
  return value
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'");
}

function inferHolidayType(name) {
  if (/설날|추석/.test(name)) return "명절";
  return "공휴일";
}

function safeId(value) {
  return String(value ?? "")
    .replace(/[^\w가-힣-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "") || makeId("holiday");
}
