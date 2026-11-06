const DEFAULT_AGENTS_URL = "http://127.0.0.1:8090";
const DEFAULT_TIMEOUT_MS = 130_000;

export interface AgentsConfig {
  baseUrl: string;
  timeoutMs: number;
}

function readEnv(name: string): string | undefined {
  if (typeof process === "undefined") return undefined;
  return process.env[name]?.trim() || undefined;
}

function numberEnv(name: string, fallback: number, min: number, max: number): number {
  const value = Number(readEnv(name));
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

/** Where the manager reaches the JADE agents gateway (contract C1). */
export function getAgentsConfig(): AgentsConfig {
  const baseUrl = (readEnv("SMAE_AGENTS_URL") ?? DEFAULT_AGENTS_URL).replace(/\/+$/, "");
  const protocol = new URL(baseUrl).protocol;
  if (protocol !== "http:" && protocol !== "https:") {
    throw new Error("SMAE_AGENTS_URL must use http or https.");
  }

  return {
    baseUrl,
    // The gateway itself gives up after SMAE_CONSULTA_TIMEOUT_MS (120 s by
    // default); the extra margin lets its own 504 reach the student.
    timeoutMs: numberEnv("SMAE_AGENTS_TIMEOUT_MS", DEFAULT_TIMEOUT_MS, 100, 600_000),
  };
}
