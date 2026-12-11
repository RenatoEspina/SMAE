import { endpoint } from "@/lib/llm/config";
import type {
  CourseConcept,
  CourseDomain,
  CoursePart,
  ProgressConcept,
  ProgressLogEntry,
  StudentModel,
} from "@/lib/smae/contracts";

import { getAgentsConfig } from "./config";
import { parseAgentsHealth } from "./parse";
import type { AgentsHealth, ConsultaRequest, LinkClass } from "./types";

export const AGENTS_UNAVAILABLE_MESSAGE = "Los agentes no están disponibles. Inícialos con ./comandos.fish agentes.";
export const AGENTS_TIMEOUT_MESSAGE = "Los agentes tardaron demasiado en responder.";

const DOMAIN_CACHE_TTL_MS = 60_000;
const LINK_CLASSES: readonly LinkClass[] = ["bueno", "neutral", "malo"];

type CachedDomain = {
  baseUrl: string;
  expiresAt: number;
  domain: CourseDomain;
};

let cachedDomain: CachedDomain | null = null;

/** A failed consultation, already mapped to the status the manager returns (C3). */
export class AgentsGatewayError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "AgentsGatewayError";
  }
}

function isTimeout(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function gatewayError(raw: string): string | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (value && typeof value === "object" && typeof (value as Record<string, unknown>).error === "string") {
      return (value as Record<string, string>).error;
    }
  } catch {
    // A non-JSON error body falls back to the generic message.
  }
  return null;
}

async function requestGateway(
  path: string,
  init: RequestInit,
  defaultFailureMessage: string,
): Promise<string> {
  let config: ReturnType<typeof getAgentsConfig>;
  try {
    config = getAgentsConfig();
  } catch {
    throw new AgentsGatewayError("La configuración de los agentes no es válida.", 500);
  }
  const signal = AbortSignal.timeout(config.timeoutMs);

  let response: Response;
  let raw: string;
  try {
    response = await fetch(endpoint(config.baseUrl, path), { ...init, signal });
    raw = await response.text();
  } catch (error) {
    if (isTimeout(error)) throw new AgentsGatewayError(AGENTS_TIMEOUT_MESSAGE, 504);
    throw new AgentsGatewayError(AGENTS_UNAVAILABLE_MESSAGE, 503);
  }

  if (response.ok) return raw;

  const error = gatewayError(raw);
  if (response.status >= 400 && response.status < 500) {
    throw new AgentsGatewayError(error ?? `El gateway de agentes rechazó la consulta (HTTP ${response.status}).`, response.status);
  }
  if (response.status === 503) throw new AgentsGatewayError(error ?? AGENTS_UNAVAILABLE_MESSAGE, 503);
  if (response.status === 504) throw new AgentsGatewayError(error ?? AGENTS_TIMEOUT_MESSAGE, 504);
  throw new AgentsGatewayError(defaultFailureMessage, 502);
}

function parseCourseDomain(value: unknown): CourseDomain | null {
  if (!isRecord(value) || typeof value.course !== "string" || !Array.isArray(value.parts)) {
    return null;
  }
  const parts: CoursePart[] = [];
  for (const partItem of value.parts) {
    if (!isRecord(partItem) || typeof partItem.id !== "string" || typeof partItem.name !== "string" || !Array.isArray(partItem.concepts)) {
      return null;
    }
    const concepts: CourseConcept[] = [];
    for (const conceptItem of partItem.concepts) {
      if (!isRecord(conceptItem) || typeof conceptItem.id !== "string" || typeof conceptItem.name !== "string") {
        return null;
      }
      concepts.push({ id: conceptItem.id, name: conceptItem.name });
    }
    parts.push({ id: partItem.id, name: partItem.name, concepts });
  }
  return { course: value.course, parts };
}

function parseProgressConcept(value: unknown): ProgressConcept | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.id !== "string" ||
    typeof value.name !== "string" ||
    typeof value.partId !== "string" ||
    typeof value.linkClass !== "string" ||
    !(LINK_CLASSES as readonly string[]).includes(value.linkClass)
  ) {
    return null;
  }
  const missing = Array.isArray(value.missing)
    ? value.missing.filter((item): item is string => typeof item === "string")
    : [];
  return {
    id: value.id,
    name: value.name,
    partId: value.partId,
    linkClass: value.linkClass as LinkClass,
    known: value.known === true,
    missing,
  };
}

function parseProgressLogEntry(value: unknown): ProgressLogEntry | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.conceptId !== "string" ||
    (value.action !== "REGISTRAR_ESTUDIO" && value.action !== "REGISTRAR_DUDA") ||
    typeof value.consultation !== "number"
  ) {
    return null;
  }
  return {
    conceptId: value.conceptId,
    action: value.action,
    consultation: value.consultation,
  };
}

function parseStudentModel(value: unknown): StudentModel | null {
  if (!isRecord(value) || typeof value.studentId !== "string" || !Array.isArray(value.concepts)) {
    return null;
  }
  const concepts: ProgressConcept[] = [];
  for (const item of value.concepts) {
    const parsed = parseProgressConcept(item);
    if (!parsed) return null;
    concepts.push(parsed);
  }
  const known = Array.isArray(value.known)
    ? value.known.filter((id): id is string => typeof id === "string")
    : [];
  const visited = Array.isArray(value.visited)
    ? value.visited.filter((id): id is string => typeof id === "string")
    : [];
  const log = Array.isArray(value.log)
    ? value.log.map(parseProgressLogEntry).filter((item): item is ProgressLogEntry => item !== null)
    : [];
  return {
    studentId: value.studentId,
    concepts,
    known,
    visited,
    log,
  };
}

/**
 * Checks `GET /health` of the agents gateway. It never throws: the manager
 * keeps working without agents, so this only informs `/api/health`.
 */
export async function checkAgents(signal: AbortSignal): Promise<AgentsHealth> {
  let baseUrl: string;
  try {
    baseUrl = getAgentsConfig().baseUrl;
  } catch {
    return { ok: false, error: "La configuración de los agentes no es válida." };
  }

  let response: Response;
  try {
    response = await fetch(endpoint(baseUrl, "/health"), { method: "GET", signal });
  } catch {
    return { ok: false, error: "El gateway de agentes no responde." };
  }

  if (response.status === 503) return { ok: false, error: "Los agentes aún no están listos." };
  if (!response.ok) return { ok: false, error: `El gateway de agentes respondió HTTP ${response.status}.` };

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    return { ok: false, error: "El gateway de agentes devolvió JSON inválido." };
  }
  return parseAgentsHealth(data) ?? { ok: false, error: "El gateway de agentes devolvió un estado inválido." };
}

/**
 * Sends one consultation to `POST /consultas` and returns the raw 200 body so
 * the route can relay it unchanged. Every failure becomes an AgentsGatewayError.
 */
export async function sendConsulta(consulta: ConsultaRequest): Promise<string> {
  const raw = await requestGateway(
    "/consultas",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(consulta),
    },
    "El gateway de agentes no pudo procesar la consulta.",
  );
  try {
    JSON.parse(raw);
  } catch {
    throw new AgentsGatewayError("El gateway de agentes devolvió una respuesta inválida.", 502);
  }
  return raw;
}

/** Fetches the course structure from `GET /dominio`, cached for 60 seconds per baseUrl. */
export async function getDomain(options?: { bypassCache?: boolean }): Promise<CourseDomain> {
  let baseUrl: string;
  try {
    baseUrl = getAgentsConfig().baseUrl;
  } catch {
    throw new AgentsGatewayError("La configuración de los agentes no es válida.", 500);
  }

  const now = Date.now();
  if (
    !options?.bypassCache &&
    cachedDomain &&
    cachedDomain.baseUrl === baseUrl &&
    cachedDomain.expiresAt > now
  ) {
    return cachedDomain.domain;
  }

  const raw = await requestGateway(
    "/dominio",
    { method: "GET" },
    "El gateway de agentes no pudo informar el dominio del curso.",
  );

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch {
    throw new AgentsGatewayError("El gateway de agentes devolvió un dominio inválido.", 502);
  }

  const domain = parseCourseDomain(parsedJson);
  if (!domain) {
    throw new AgentsGatewayError("El gateway de agentes devolvió un dominio inválido.", 502);
  }

  cachedDomain = {
    baseUrl,
    expiresAt: now + DOMAIN_CACHE_TTL_MS,
    domain,
  };
  return domain;
}

export function clearDomainCache(): void {
  cachedDomain = null;
}

/** Fetches a student's AHA overlay model from `GET /estudiantes/{studentId}/modelo`. */
export async function getStudentModel(studentId: string): Promise<StudentModel> {
  const raw = await requestGateway(
    `/estudiantes/${encodeURIComponent(studentId)}/modelo`,
    { method: "GET" },
    "El gateway de agentes no pudo obtener el modelo del estudiante.",
  );

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch {
    throw new AgentsGatewayError("El gateway de agentes devolvió un modelo inválido.", 502);
  }

  const model = parseStudentModel(parsedJson);
  if (!model) {
    throw new AgentsGatewayError("El gateway de agentes devolvió un modelo inválido.", 502);
  }
  return model;
}

/** Resets a student's AHA overlay model via `DELETE /estudiantes/{studentId}/modelo`. */
export async function resetStudentModel(studentId: string): Promise<{ studentId: string; reset: boolean }> {
  const raw = await requestGateway(
    `/estudiantes/${encodeURIComponent(studentId)}/modelo`,
    { method: "DELETE" },
    "El gateway de agentes no pudo reiniciar el modelo del estudiante.",
  );

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch {
    throw new AgentsGatewayError("El gateway de agentes devolvió una respuesta inválida.", 502);
  }

  if (!isRecord(parsedJson) || typeof parsedJson.studentId !== "string" || parsedJson.reset !== true) {
    throw new AgentsGatewayError("El gateway de agentes devolvió una respuesta inválida.", 502);
  }

  return { studentId: parsedJson.studentId, reset: true };
}
