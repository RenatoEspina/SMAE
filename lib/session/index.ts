import {
  DEFAULT_SESSION_TTL_SECONDS,
  SESSION_COOKIE_NAME,
  type SessionResponse,
} from "@/lib/smae/contracts";
import { getStoragePorts } from "@/lib/storage";
import { formatRut, getStudent, normalizeRut } from "@/lib/students";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

let fallbackSecret: string | null = null;
let warnedMissingSecret = false;

function readEnv(name: string): string | undefined {
  if (typeof process === "undefined") return undefined;
  return process.env[name]?.trim() || undefined;
}

function getSessionSecret(): string {
  const configured = readEnv("SMAE_SESSION_SECRET");
  if (configured) return configured;

  if (!fallbackSecret) {
    const randomBytes = new Uint8Array(32);
    crypto.getRandomValues(randomBytes);
    fallbackSecret = toBase64Url(randomBytes);
  }
  if (!warnedMissingSecret) {
    warnedMissingSecret = true;
    console.warn(
      "[smae] SMAE_SESSION_SECRET no está definido; se generó un secreto aleatorio temporal para este proceso.",
    );
  }
  return fallbackSecret;
}

export function getSessionTtlSeconds(): number {
  const raw = readEnv("SMAE_SESSION_TTL_SECONDS");
  if (!raw) return DEFAULT_SESSION_TTL_SECONDS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_SESSION_TTL_SECONDS;
  return Math.floor(parsed);
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(encoded: string): Uint8Array | null {
  if (!encoded || !/^[A-Za-z0-9_-]+$/.test(encoded)) return null;
  const padded = encoded.replace(/-/g, "+").replace(/_/g, "/")
    + "=".repeat((4 - (encoded.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  } catch {
    return null;
  }
}

function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) {
    diff |= left[index] ^ right[index];
  }
  return diff === 0;
}

async function computeHmacSha256(secret: string, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return new Uint8Array(signature);
}

// ---------------------------------------------------------------------------
// Server-side session registry (D2): a signed cookie is only valid while its
// session id is registered, so logout, deactivation and deletion revoke it.
// The registry lives in memory, like the student store: a restart signs
// everyone out.
// ---------------------------------------------------------------------------

const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;
const MAX_ACTIVE_SESSIONS = 10_000;

function newSessionId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

async function registerSession(
  sessionId: string,
  rut: string,
  expiresAtSeconds: number,
): Promise<void> {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const ports = await getStoragePorts();
  await ports.sessions.register(
    { sessionId, rut, expiresAtSeconds },
    nowSeconds,
    MAX_ACTIVE_SESSIONS,
  );
}

/** Revokes every session of a student (deactivation or deletion). */
export async function revokeStudentSessions(canonicalRut: string): Promise<number> {
  const ports = await getStoragePorts();
  return ports.sessions.deleteByRut(canonicalRut);
}

export async function resetSessionsForTests(): Promise<void> {
  const ports = await getStoragePorts();
  await ports.sessions.clear();
}

interface ParsedToken {
  rutEncoded: string;
  expiresAtSeconds: number;
  sessionId: string;
}

async function parseSignedToken(token: string): Promise<ParsedToken | null> {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 4) return null;

  const [rutEncoded, expiresPart, sessionId, signatureEncoded] = parts;
  if (!/^\d+$/.test(expiresPart) || !SESSION_ID_PATTERN.test(sessionId)) return null;

  const suppliedSignature = fromBase64Url(signatureEncoded);
  if (!suppliedSignature) return null;

  const payload = `${rutEncoded}.${expiresPart}.${sessionId}`;
  const expectedSignature = await computeHmacSha256(getSessionSecret(), payload);
  if (!constantTimeEqual(suppliedSignature, expectedSignature)) return null;

  const expiresAtSeconds = Number(expiresPart);
  if (!Number.isSafeInteger(expiresAtSeconds)) return null;
  return { rutEncoded, expiresAtSeconds, sessionId };
}

/**
 * Signs a student session token in the form
 * `base64url(rut).expiresAtSeconds.sessionId.base64url(sig)` and registers
 * the session id so it can be revoked.
 */
export async function signSessionToken(
  canonicalRut: string,
  expiresAtSeconds = Math.floor(Date.now() / 1000) + getSessionTtlSeconds(),
): Promise<string> {
  const rutEncoded = toBase64Url(encoder.encode(canonicalRut));
  const expires = Math.floor(expiresAtSeconds);
  const sessionId = newSessionId();
  const payload = `${rutEncoded}.${expires}.${sessionId}`;
  const signature = await computeHmacSha256(getSessionSecret(), payload);
  await registerSession(sessionId, canonicalRut, expires);
  return `${payload}.${toBase64Url(signature)}`;
}

/**
 * Verifies a signed session token in constant time, checks expiration and
 * that the session is still registered, and confirms that the student exists
 * and is active.
 */
export async function verifySessionToken(
  token: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<SessionResponse | null> {
  const parsed = await parseSignedToken(token);
  if (!parsed) return null;

  const ports = await getStoragePorts();
  if (parsed.expiresAtSeconds <= nowSeconds) {
    await ports.sessions.delete(parsed.sessionId);
    return null;
  }

  const rutBytes = fromBase64Url(parsed.rutEncoded);
  if (!rutBytes) return null;

  let decodedRut: string;
  try {
    decodedRut = decoder.decode(rutBytes);
  } catch {
    return null;
  }

  const canonicalRut = normalizeRut(decodedRut);
  if (!canonicalRut || canonicalRut !== decodedRut) return null;

  const session = await ports.sessions.get(parsed.sessionId);
  if (!session) return null;
  if (session.expiresAtSeconds <= nowSeconds) {
    await ports.sessions.delete(parsed.sessionId);
    return null;
  }
  if (session.rut !== canonicalRut || session.expiresAtSeconds !== parsed.expiresAtSeconds) {
    return null;
  }

  const student = await getStudent(canonicalRut);
  if (!student || !student.active) return null;

  return {
    student: {
      rut: student.rut,
      rutDisplay: formatRut(student.rut),
      name: student.name,
    },
    expiresAt: parsed.expiresAtSeconds * 1_000,
  };
}

/** Revokes the session carried by a signed token (logout). Unsigned input is ignored. */
export async function revokeSessionToken(token: string | null): Promise<boolean> {
  if (!token) return false;
  const parsed = await parseSignedToken(token);
  if (!parsed) return false;
  const ports = await getStoragePorts();
  return ports.sessions.delete(parsed.sessionId);
}

export function extractSessionCookie(request: Request): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;

  for (const part of header.split(";")) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(`${SESSION_COOKIE_NAME}=`)) continue;
    const rawValue = trimmed.slice(SESSION_COOKIE_NAME.length + 1).trim();
    if (!rawValue) return null;
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return rawValue;
    }
  }
  return null;
}

export async function readSessionFromRequest(request: Request): Promise<SessionResponse | null> {
  const token = extractSessionCookie(request);
  if (!token) return null;
  return verifySessionToken(token);
}

export function isSecureRequest(request: Request): boolean {
  try {
    if (new URL(request.url).protocol === "https:") return true;
  } catch {
    // Ignore invalid URL and check header below.
  }
  const forwardedProto = request.headers.get("x-forwarded-proto");
  if (!forwardedProto) return false;
  return forwardedProto.split(",")[0]?.trim().toLowerCase() === "https";
}

export function buildSessionCookie(request: Request, token: string, maxAgeSeconds: number): string {
  const attributes = [
    `${SESSION_COOKIE_NAME}=${token}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (isSecureRequest(request)) {
    attributes.push("Secure");
  }
  return attributes.join("; ");
}

export function buildClearSessionCookie(request: Request): string {
  return buildSessionCookie(request, "", 0);
}

export function resetFallbackSecretForTests(): void {
  fallbackSecret = null;
  warnedMissingSecret = false;
}

const LOGIN_WINDOW_MS = 10 * 60 * 1_000;
const MAX_FAILED_LOGIN_ATTEMPTS_PER_RUT = 5;
const MAX_FAILED_LOGIN_ATTEMPTS_PER_IP = 30;
export const MAX_TRACKED_LOGIN_KEYS = 10_000;

const failedAttemptsByIp = new Map<string, number[]>();
const failedAttemptsByRut = new Map<string, number[]>();

function pruneWindow(attempts: number[] | undefined, nowMs: number): number[] {
  if (!attempts || attempts.length === 0) return [];
  const cutoff = nowMs - LOGIN_WINDOW_MS;
  return attempts.filter((ts) => ts > cutoff);
}

function sweepExpiredAndSetBounded(
  map: Map<string, number[]>,
  key: string,
  attempts: number[],
  nowMs: number,
): void {
  if (attempts.length === 0) {
    map.delete(key);
    return;
  }

  if (map.has(key)) {
    map.delete(key);
    map.set(key, attempts);
    return;
  }

  if (map.size >= MAX_TRACKED_LOGIN_KEYS) {
    for (const [existingKey, existingAttempts] of map.entries()) {
      const pruned = pruneWindow(existingAttempts, nowMs);
      if (pruned.length === 0) {
        map.delete(existingKey);
      } else if (pruned.length !== existingAttempts.length) {
        map.set(existingKey, pruned);
      }
    }
    while (map.size >= MAX_TRACKED_LOGIN_KEYS) {
      const oldestKey = map.keys().next().value;
      if (oldestKey === undefined) break;
      map.delete(oldestKey);
    }
  }

  map.set(key, attempts);
}

export function checkLoginRateLimit(
  clientIp: string,
  canonicalRut: string,
  nowMs = Date.now(),
): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
  const ipAttempts = pruneWindow(failedAttemptsByIp.get(clientIp), nowMs);
  if (ipAttempts.length === 0) failedAttemptsByIp.delete(clientIp);
  else failedAttemptsByIp.set(clientIp, ipAttempts);

  const rutAttempts = pruneWindow(failedAttemptsByRut.get(canonicalRut), nowMs);
  if (rutAttempts.length === 0) failedAttemptsByRut.delete(canonicalRut);
  else failedAttemptsByRut.set(canonicalRut, rutAttempts);

  let waitUntilMs = 0;
  if (ipAttempts.length >= MAX_FAILED_LOGIN_ATTEMPTS_PER_IP) {
    waitUntilMs = Math.max(waitUntilMs, ipAttempts[0] + LOGIN_WINDOW_MS);
  }
  if (rutAttempts.length >= MAX_FAILED_LOGIN_ATTEMPTS_PER_RUT) {
    waitUntilMs = Math.max(waitUntilMs, rutAttempts[0] + LOGIN_WINDOW_MS);
  }

  if (waitUntilMs > nowMs) {
    const retryAfterSeconds = Math.max(1, Math.ceil((waitUntilMs - nowMs) / 1_000));
    return { allowed: false, retryAfterSeconds };
  }

  return { allowed: true };
}

export function recordFailedLoginAttempt(
  clientIp: string,
  canonicalRut: string,
  nowMs = Date.now(),
): void {
  const ipAttempts = pruneWindow(failedAttemptsByIp.get(clientIp), nowMs);
  ipAttempts.push(nowMs);
  sweepExpiredAndSetBounded(failedAttemptsByIp, clientIp, ipAttempts, nowMs);

  const rutAttempts = pruneWindow(failedAttemptsByRut.get(canonicalRut), nowMs);
  rutAttempts.push(nowMs);
  sweepExpiredAndSetBounded(failedAttemptsByRut, canonicalRut, rutAttempts, nowMs);
}

export function clearLoginAttemptsForRut(canonicalRut: string): void {
  failedAttemptsByRut.delete(canonicalRut);
}

export function getLoginAttemptMapSizesForTests(): { ipKeys: number; rutKeys: number } {
  return {
    ipKeys: failedAttemptsByIp.size,
    rutKeys: failedAttemptsByRut.size,
  };
}

export function resetLoginAttemptsForTests(): void {
  failedAttemptsByIp.clear();
  failedAttemptsByRut.clear();
}
