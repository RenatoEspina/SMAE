import {
  DEFAULT_SESSION_TTL_SECONDS,
  SESSION_COOKIE_NAME,
  type SessionResponse,
} from "@/lib/smae/contracts";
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

/**
 * Signs a student session token in the form `base64url(rut).expiresAtSeconds.base64url(sig)`.
 */
export async function signSessionToken(
  canonicalRut: string,
  expiresAtSeconds = Math.floor(Date.now() / 1000) + getSessionTtlSeconds(),
): Promise<string> {
  const rutEncoded = toBase64Url(encoder.encode(canonicalRut));
  const payload = `${rutEncoded}.${Math.floor(expiresAtSeconds)}`;
  const signature = await computeHmacSha256(getSessionSecret(), payload);
  return `${payload}.${toBase64Url(signature)}`;
}

/**
 * Verifies a signed session token in constant time, checks expiration, and
 * confirms that the student exists and is active.
 */
export async function verifySessionToken(
  token: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<SessionResponse | null> {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const [rutEncoded, expiresPart, signatureEncoded] = parts;
  if (!/^\d+$/.test(expiresPart)) return null;

  const suppliedSignature = fromBase64Url(signatureEncoded);
  if (!suppliedSignature) return null;

  const payload = `${rutEncoded}.${expiresPart}`;
  const expectedSignature = await computeHmacSha256(getSessionSecret(), payload);
  if (!constantTimeEqual(suppliedSignature, expectedSignature)) return null;

  const expiresAtSeconds = Number(expiresPart);
  if (!Number.isSafeInteger(expiresAtSeconds) || expiresAtSeconds <= nowSeconds) {
    return null;
  }

  const rutBytes = fromBase64Url(rutEncoded);
  if (!rutBytes) return null;

  let decodedRut: string;
  try {
    decodedRut = decoder.decode(rutBytes);
  } catch {
    return null;
  }

  const canonicalRut = normalizeRut(decodedRut);
  if (!canonicalRut || canonicalRut !== decodedRut) return null;

  const student = getStudent(canonicalRut);
  if (!student || !student.active) return null;

  return {
    student: {
      rut: student.rut,
      rutDisplay: formatRut(student.rut),
      name: student.name,
    },
    expiresAt: expiresAtSeconds * 1_000,
  };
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
