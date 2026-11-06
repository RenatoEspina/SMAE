import { endpoint } from "@/lib/llm/config";

import { getAgentsConfig } from "./config";
import { parseAgentsHealth } from "./parse";
import type { AgentsHealth, ConsultaRequest } from "./types";

export const AGENTS_UNAVAILABLE_MESSAGE = "Los agentes no están disponibles. Inícialos con ./comandos.fish agentes.";
export const AGENTS_TIMEOUT_MESSAGE = "Los agentes tardaron demasiado en responder.";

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
    response = await fetch(endpoint(config.baseUrl, "/consultas"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(consulta),
      signal,
    });
    raw = await response.text();
  } catch (error) {
    if (isTimeout(error)) throw new AgentsGatewayError(AGENTS_TIMEOUT_MESSAGE, 504);
    throw new AgentsGatewayError(AGENTS_UNAVAILABLE_MESSAGE, 503);
  }

  if (response.ok) {
    try {
      JSON.parse(raw);
    } catch {
      throw new AgentsGatewayError("El gateway de agentes devolvió una respuesta inválida.", 502);
    }
    return raw;
  }

  const error = gatewayError(raw);
  if (response.status >= 400 && response.status < 500) {
    throw new AgentsGatewayError(error ?? `El gateway de agentes rechazó la consulta (HTTP ${response.status}).`, response.status);
  }
  // 503 means the agents are not registered yet and 504 that the system did
  // not answer in time: both keep their meaning for the student.
  if (response.status === 503) throw new AgentsGatewayError(error ?? AGENTS_UNAVAILABLE_MESSAGE, 503);
  if (response.status === 504) throw new AgentsGatewayError(error ?? AGENTS_TIMEOUT_MESSAGE, 504);
  throw new AgentsGatewayError("El gateway de agentes no pudo procesar la consulta.", 502);
}
