import assert from "node:assert/strict";
import test from "node:test";

import {
  formatPublicDataApiError,
  getPublicDataServiceKey,
  getPublicDataServiceKeyState,
  normalizePublicDataServiceKey,
  parseHolidayResponse,
} from "../src/lib/holidays.js";

test("public data service key prefers school settings over the environment default", () => {
  const previous = process.env.PUBLIC_DATA_SERVICE_KEY;
  process.env.PUBLIC_DATA_SERVICE_KEY = "env-key";

  try {
    assert.equal(getPublicDataServiceKey({ publicDataServiceKey: "school-key" }), "school-key");
    assert.equal(getPublicDataServiceKey({ publicDataServiceKey: "" }), "env-key");
    assert.deepEqual(getPublicDataServiceKeyState({ publicDataServiceKey: "" }), {
      publicDataServiceKeyConfigured: true,
      publicDataServiceKeyStored: false,
      publicDataServiceKeyFromEnv: true,
      publicDataServiceKeySource: "environment",
    });
  } finally {
    if (previous === undefined) delete process.env.PUBLIC_DATA_SERVICE_KEY;
    else process.env.PUBLIC_DATA_SERVICE_KEY = previous;
  }
});

test("public data service keys normalize encoded portal keys before URLSearchParams encodes them", () => {
  assert.equal(normalizePublicDataServiceKey("abc%2Bdef%2Fghi%3D"), "abc+def/ghi=");
  assert.equal(getPublicDataServiceKey({ publicDataServiceKey: '"abc%2Bdef"' }), "abc+def");
});

test("public data API 403 errors explain the likely portal service-key causes", () => {
  const message = formatPublicDataApiError(403, "Forbidden");

  assert.match(message, /서비스키를 거부/);
  assert.match(message, /한국천문연구원 특일 정보 API/);
  assert.match(message, /Encoding 인증키/);
});

test("holiday API error bodies sent with HTTP 200 are treated as errors, not as zero holidays", () => {
  const ok = `<response><header><resultCode>00</resultCode><resultMsg>NORMAL SERVICE.</resultMsg></header><body><items><item><dateName>삼일절</dateName><isHoliday>Y</isHoliday><locdate>20270301</locdate></item></items></body></response>`;
  assert.deepEqual(parseHolidayResponse(ok), [{ dateName: "삼일절", isHoliday: "Y", locdate: "20270301" }]);

  // A month without holidays is a normal, empty answer.
  const empty = `<response><header><resultCode>00</resultCode><resultMsg>NORMAL SERVICE.</resultMsg></header><body><items></items><totalCount>0</totalCount></body></response>`;
  assert.deepEqual(parseHolidayResponse(empty), []);

  const expiredKey = `<OpenAPI_ServiceResponse><cmmMsgHeader><errMsg>SERVICE ERROR</errMsg><returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg><returnReasonCode>30</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>`;
  assert.throws(() => parseHolidayResponse(expiredKey), /SERVICE_KEY_IS_NOT_REGISTERED_ERROR.*30/);

  assert.throws(() => parseHolidayResponse("<html>gateway error</html>"), /공휴일 API 응답 오류/);
});
