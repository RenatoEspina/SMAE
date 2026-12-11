import type { KnowledgeSource } from "@/lib/documents";

import type {
  AgentAction,
  AgentRecommendation,
  AgentsHealth,
  AgentStatus,
  AgentTraceStep,
  ConceptLink,
  ConsultaResponse,
  LinkClass,
  MapekPhase,
} from "./types";

/*
 * Defensive readers for agents gateway bodies. They run on the server (health)
 * and in the browser (consultation answers), so they must not read env vars.
 */

type Json = Record<string, unknown>;

const LINK_CLASSES: readonly LinkClass[] = ["bueno", "neutral", "malo"];
const ACTIONS: readonly AgentAction[] = ["RECOMENDAR_CONCEPTO", "SUGERIR_PRERREQUISITO", "RESPONDER"];
const PHASES: readonly MapekPhase[] = ["monitor", "analyze", "plan", "execute"];

function isRecord(value: unknown): value is Json {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function records(value: unknown): Json[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function isOneOf<T extends string>(options: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (options as readonly string[]).includes(value);
}

/** Reads a ready `GET /health` body; anything else is not a healthy gateway. */
export function parseAgentsHealth(value: unknown): AgentsHealth | null {
  if (!isRecord(value) || value.ok !== true || !isRecord(value.domain)) return null;
  const agents: AgentStatus[] = records(value.agents)
    .filter((agent) => typeof agent.name === "string" && typeof agent.role === "string")
    .map((agent) => ({ name: agent.name as string, role: agent.role as string, ready: agent.ready === true }));
  const { course, concepts } = value.domain;
  if (typeof course !== "string" || typeof concepts !== "number") return null;
  return { ok: true, agents, domain: { course, concepts } };
}

/** Reads the `agents` field that `/api/health` adds for the UI. */
export function parseAgentsHealthField(value: unknown): AgentsHealth | null {
  if (isRecord(value) && value.ok === false) {
    return { ok: false, error: typeof value.error === "string" ? value.error : "Los agentes no están disponibles." };
  }
  return parseAgentsHealth(value);
}

function parseSource(item: Json): KnowledgeSource[] {
  if (
    typeof item.documentId !== "string" ||
    typeof item.documentName !== "string" ||
    typeof item.page !== "number" ||
    typeof item.chunkId !== "string" ||
    typeof item.snippet !== "string"
  ) return [];
  return [{
    documentId: item.documentId,
    documentName: item.documentName,
    page: item.page,
    ...(typeof item.pageEnd === "number" ? { pageEnd: item.pageEnd } : {}),
    chunkId: item.chunkId,
    snippet: item.snippet,
    ...(typeof item.score === "number" ? { score: item.score } : {}),
  }];
}

function parseConcept(item: Json): ConceptLink[] {
  if (typeof item.id !== "string" || typeof item.name !== "string" || !isOneOf(LINK_CLASSES, item.linkClass)) {
    return [];
  }
  const missing = Array.isArray(item.missing)
    ? item.missing.filter((id): id is string => typeof id === "string")
    : [];
  return [{ id: item.id, name: item.name, linkClass: item.linkClass, known: item.known === true, missing }];
}

function parseTraceStep(item: Json): AgentTraceStep[] {
  if (typeof item.agent !== "string" || !isOneOf(PHASES, item.phase) || typeof item.text !== "string") return [];
  return [{ agent: item.agent, phase: item.phase, text: item.text }];
}

function parseRecommendation(value: unknown): AgentRecommendation | null {
  if (!isRecord(value)) return null;
  const { conceptId, name, reason } = value;
  if (typeof conceptId !== "string" || typeof name !== "string") return null;
  return { conceptId, name, reason: typeof reason === "string" ? reason : "" };
}

/** Reads a `POST /api/agents/consulta` 200 body; null when it is not one. */
export function parseConsultaResponse(value: unknown): ConsultaResponse | null {
  if (!isRecord(value) || typeof value.answer !== "string" || !isOneOf(ACTIONS, value.action)) return null;
  const concept = isRecord(value.concept) && typeof value.concept.id === "string" && typeof value.concept.name === "string"
    ? { id: value.concept.id, name: value.concept.name }
    : null;

  return {
    answer: value.answer,
    concept,
    action: value.action,
    recommendation: parseRecommendation(value.recommendation),
    concepts: records(value.concepts).flatMap(parseConcept),
    sources: records(value.sources).flatMap(parseSource),
    ragUsed: value.ragUsed === true,
    trace: records(value.trace).flatMap(parseTraceStep),
    consultation: typeof value.consultation === "number" ? value.consultation : 0,
  };
}

export interface AgentTraceGroup {
  agent: string;
  steps: AgentTraceStep[];
}

/** Groups MAPE-K steps by agent, keeping the order in which agents first acted. */
export function groupTraceByAgent(trace: AgentTraceStep[]): AgentTraceGroup[] {
  const groups = new Map<string, AgentTraceStep[]>();
  for (const step of trace) {
    const steps = groups.get(step.agent) ?? [];
    steps.push(step);
    groups.set(step.agent, steps);
  }
  return [...groups].map(([agent, steps]) => ({ agent, steps }));
}
