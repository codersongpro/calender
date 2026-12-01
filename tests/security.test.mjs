import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";

import { createSessionToken, verifySessionToken } from "../src/lib/security.js";

test("session tokens are HMAC-signed and verify with the right secret only", () => {
  const token = createSessionToken({ scope: "admin", expiresAt: Date.now() + 60_000 }, "secret-1");
  const [payload, signature] = token.split(".");
  assert.equal(signature, createHmac("sha256", "secret-1").update(payload).digest("base64url"));
  assert.equal(verifySessionToken(token, "secret-1", "admin")?.scope, "admin");
  assert.equal(verifySessionToken(token, "secret-2", "admin"), null);
  assert.equal(verifySessionToken(token, "secret-1", "operator"), null);
});

test("tampered, malformed or expired tokens read as signed out instead of throwing", () => {
  const secret = "secret-1";
  const valid = createSessionToken({ scope: "admin", expiresAt: Date.now() + 60_000 }, secret);
  const [, signature] = valid.split(".");
  const forgedPayload = Buffer.from(JSON.stringify({ scope: "admin" })).toString("base64url");

  for (const token of ["", "abc", "a.b.c", `${forgedPayload}.${signature}`, `${valid}x`, null, undefined]) {
    assert.equal(verifySessionToken(token, secret, "admin"), null, String(token));
  }

  // Garbage payload with a correct signature must not crash JSON.parse.
  const garbage = Buffer.from("not json").toString("base64url");
  const signedGarbage = `${garbage}.${createHmac("sha256", secret).update(garbage).digest("base64url")}`;
  assert.equal(verifySessionToken(signedGarbage, secret, "admin"), null);

  const expired = createSessionToken({ scope: "admin", expiresAt: 1000 }, secret, { now: 0 });
  assert.equal(verifySessionToken(expired, secret, "admin", { now: 2000 }), null);
  assert.equal(verifySessionToken(valid, "", "admin"), null);
});
