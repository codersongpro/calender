import { createHmac, pbkdf2, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const pbkdf2Async = promisify(pbkdf2);
const ITERATIONS = 210000;
const KEY_LENGTH = 32;
const DIGEST = "sha256";

export async function hashPassword(password) {
  assertPassword(password);
  const salt = randomBytes(16).toString("base64url");
  const hash = await pbkdf2Async(password, salt, ITERATIONS, KEY_LENGTH, DIGEST);
  return `pbkdf2:${DIGEST}:${ITERATIONS}:${salt}:${hash.toString("base64url")}`;
}

export async function verifyPassword(password, storedHash) {
  if (!password || !storedHash) return false;
  const parts = String(storedHash).split(":");
  if (parts.length !== 5 || parts[0] !== "pbkdf2") return false;
  const [, digest, iterationsValue, salt, hashValue] = parts;
  const expected = Buffer.from(hashValue, "base64url");
  const actual = await pbkdf2Async(password, salt, Number(iterationsValue), expected.length, digest);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function createSessionToken(payload, secret, { now = Date.now() } = {}) {
  const encodedPayload = Buffer.from(
    JSON.stringify({ ...payload, iat: now, nonce: randomBytes(8).toString("base64url") }),
  ).toString("base64url");
  const signature = signTokenPayload(encodedPayload, secret);
  return `${encodedPayload}.${signature}`;
}

export function verifySessionToken(token, secret, expectedScope, { now = Date.now() } = {}) {
  if (!secret) return null;
  const parts = String(token ?? "").split(".");
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;
  if (!payload || !signature) return null;
  if (!signaturesMatch(signTokenPayload(payload, secret), signature)) return null;

  // A tampered or truncated cookie must read as "not signed in", not crash the request.
  let data;
  try {
    data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!data || typeof data !== "object") return null;
  if (expectedScope && data.scope !== expectedScope) return null;
  if (data.expiresAt && now > Number(data.expiresAt)) return null;
  return data;
}

// HMAC-SHA256 is the standard keyed signature. Tokens signed by the older
// sha256(payload.secret) scheme simply stop verifying, so users sign in again once.
function signTokenPayload(payload, secret) {
  return createHmac("sha256", String(secret)).update(payload).digest("base64url");
}

// Constant-time comparison so response timing does not leak how much of a guessed signature was right.
function signaturesMatch(expected, actual) {
  const a = Buffer.from(String(expected));
  const b = Buffer.from(String(actual));
  return a.length === b.length && timingSafeEqual(a, b);
}

function assertPassword(password) {
  if (typeof password !== "string" || password.length < 4) {
    throw new Error("비밀번호는 4자 이상이어야 합니다.");
  }
}
