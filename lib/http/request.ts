import { getAppToken } from "@/lib/llm/config";

const WORKSPACE_ID_PATTERN = /^[A-Za-z0-9_-]{16,80}$/;
const textEncoder = new TextEncoder();

export function constantTimeEqualStrings(left: string, right: string): boolean {
  const leftBytes = textEncoder.encode(left);
  const rightBytes = textEncoder.encode(right);
  const maxLength = Math.max(leftBytes.length, rightBytes.length);
  let diff = leftBytes.length ^ rightBytes.length;
  for (let index = 0; index < maxLength; index += 1) {
    const a = index < leftBytes.length ? leftBytes[index] : 0;
    const b = index < rightBytes.length ? rightBytes[index] : 0;
    diff |= a ^ b;
  }
  return diff === 0;
}

export function clientIpFrom(request: Request): string {
  const connectingIp = request.headers.get("cf-connecting-ip")?.trim();
  if (connectingIp) return connectingIp;
  const forwardedFor = request.headers.get("x-forwarded-for");
  if (forwardedFor) {
    const firstHop = forwardedFor.split(",")[0]?.trim();
    if (firstHop) return firstHop;
  }
  return "local";
}

function suppliedAppToken(request: Request): string {
  const authorization = request.headers.get("authorization") ?? "";
  if (authorization.startsWith("Bearer ")) {
    return authorization.slice("Bearer ".length).trim();
  }
  return request.headers.get("x-app-token")?.trim() ?? "";
}

const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

const IPV4_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function isLoopbackIpv4(value: string): boolean {
  const match = IPV4_PATTERN.exec(value);
  if (!match) return false;
  const octets = match.slice(1).map(Number);
  return octets[0] === 127 && octets.every((octet) => octet <= 255);
}

/** Exactly one loopback address: 127.0.0.0/8, ::1 or its IPv4-mapped form. */
function isLoopbackIp(value: string): boolean {
  const ip = value.trim().toLowerCase();
  if (ip === "::1") return true;
  if (ip.startsWith("::ffff:")) return isLoopbackIpv4(ip.slice("::ffff:".length));
  return isLoopbackIpv4(ip);
}

/**
 * True only for requests that reach the dev server directly from this
 * computer. The local dev server (Miniflare) adds `cf-connecting-ip` with the
 * loopback address to every request and keeps a value that is already
 * present; a request through the Cloudflare Tunnel carries the real client
 * address there, set by Cloudflare. So a non-loopback `cf-connecting-ip` or
 * `x-forwarded-for` hop, or a non-loopback host, counts as remote.
 */
export function isLocalRequest(request: Request): boolean {
  const connectingIp = request.headers.get("cf-connecting-ip");
  if (connectingIp !== null && !isLoopbackIp(connectingIp)) return false;
  const forwardedFor = request.headers.get("x-forwarded-for");
  if (forwardedFor !== null && !forwardedFor.split(",").every(isLoopbackIp)) return false;
  let hostname: string;
  try {
    hostname = new URL(request.url).hostname;
  } catch {
    return false;
  }
  const hostHeader = request.headers.get("host");
  if (hostHeader) {
    const headerHostname = hostHeader.startsWith("[")
      ? hostHeader.slice(0, hostHeader.indexOf("]") + 1)
      : hostHeader.split(":")[0];
    if (!LOOPBACK_HOSTNAMES.has(headerHostname.toLowerCase())) return false;
  }
  return LOOPBACK_HOSTNAMES.has(hostname.toLowerCase());
}

/**
 * Admin and integration routes require APP_TOKEN when it is configured. When
 * it is empty they stay open only for local requests, so forgetting the token
 * never exposes them through a tunnel.
 */
export function isAuthorized(request: Request): boolean {
  const appToken = getAppToken();
  if (!appToken) return isLocalRequest(request);
  const supplied = suppliedAppToken(request);
  if (!supplied) return false;
  return constantTimeEqualStrings(supplied, appToken);
}

/** Whether a caller must present APP_TOKEN (shown to the admin token dialog). */
export function authRequiredFor(request: Request): boolean {
  return Boolean(getAppToken()) || !isLocalRequest(request);
}

export function workspaceIdFrom(request: Request): string | null {
  const workspaceId = request.headers.get("x-workspace-id")?.trim() ?? "";
  return WORKSPACE_ID_PATTERN.test(workspaceId) ? workspaceId : null;
}

export function errorResponse(message: string, status: number): Response {
  return Response.json({ error: message }, { status });
}

const DOCUMENT_ID_PATTERN = /^[A-Za-z0-9-]{16,100}$/;
const MAX_SELECTED_DOCUMENTS = 20;

/**
 * Explicit document selection shared by every route that reads documents:
 * omitted means "every document" (older clients), anything that is not an
 * array means "none", and invalid ids are dropped.
 */
export function documentIdsFrom(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return [];
  return [...new Set(value
    .filter((item): item is string => typeof item === "string" && DOCUMENT_ID_PATTERN.test(item))
    .slice(0, MAX_SELECTED_DOCUMENTS))];
}
