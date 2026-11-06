import { getAppToken } from "@/lib/llm/config";

const WORKSPACE_ID_PATTERN = /^[A-Za-z0-9_-]{16,80}$/;

function suppliedAppToken(request: Request): string {
  const authorization = request.headers.get("authorization") ?? "";
  if (authorization.startsWith("Bearer ")) {
    return authorization.slice("Bearer ".length).trim();
  }
  return request.headers.get("x-app-token")?.trim() ?? "";
}

export function isAuthorized(request: Request): boolean {
  const appToken = getAppToken();
  return !appToken || suppliedAppToken(request) === appToken;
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
