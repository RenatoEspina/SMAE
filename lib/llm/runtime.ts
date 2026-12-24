import { endpoint } from "./config";
import type { LlmConfig } from "./types";

type VllmModelEntry = {
  id: string;
};

type VllmModelsResponse = {
  data?: unknown;
};

export class RuntimeModelError extends Error {
  constructor(message: string, readonly status: 409 | 502) {
    super(message);
    this.name = "RuntimeModelError";
  }
}

function parseModelEntries(value: unknown): VllmModelEntry[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const record = item as Record<string, unknown>;
    if (typeof record.id !== "string" || !record.id.trim()) return [];
    return [{ id: record.id }];
  });
}

/**
 * Confirma contra /v1/models que vLLM sirve el modelo base configurado y el
 * modelo seleccionado antes de inferir. Solo consulta el estado HTTP de vLLM:
 * el gateway puede ejecutarse como Cloudflare Worker y no lee el filesystem.
 */
export async function validateRuntimeModelSelection(
  config: LlmConfig,
  selectedModel: string,
  signal: AbortSignal,
): Promise<VllmModelEntry | null> {
  if (config.provider !== "vllm") return null;

  const headers: Record<string, string> = {};
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;

  let response: Response;
  try {
    response = await fetch(endpoint(config.baseUrl, "/v1/models"), {
      method: "GET",
      headers,
      signal,
      cache: "no-store",
    });
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") throw error;
    throw new RuntimeModelError("No fue posible consultar los modelos cargados en vLLM.", 502);
  }

  if (!response.ok) {
    throw new RuntimeModelError(`vLLM no permitió verificar sus modelos cargados (HTTP ${response.status}).`, 502);
  }

  let payload: VllmModelsResponse;
  try {
    payload = await response.json() as VllmModelsResponse;
  } catch {
    throw new RuntimeModelError("vLLM devolvió una lista de modelos inválida.", 502);
  }

  const entries = parseModelEntries(payload.data);
  if (!entries.some((entry) => entry.id === config.model)) {
    const served = entries.map((entry) => entry.id).join(", ") || "ninguno";
    throw new RuntimeModelError(
      `El gateway espera el modelo base '${config.model}', pero vLLM sirve: ${served}. Reinicia o sincroniza el modelo antes de continuar.`,
      409,
    );
  }

  const selected = entries.find((entry) => entry.id === selectedModel);
  if (!selected) {
    throw new RuntimeModelError(
      `El modelo '${selectedModel}' está permitido por el gateway pero no está cargado actualmente en vLLM.`,
      409,
    );
  }

  return selected;
}
