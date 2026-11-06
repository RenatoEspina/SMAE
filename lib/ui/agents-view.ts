import type { AgentAction, AgentsHealth, ConceptLink, LinkClass, MapekPhase } from "@/lib/agents/types";

export type AgentsTone = "checking" | "online" | "offline";

/** `null` means `/api/health` has not answered yet. */
export function agentsStatusLabel(health: AgentsHealth | null): string {
  if (!health) return "Agentes · comprobando";
  if (!health.ok) return "Agentes no disponibles";
  const ready = health.agents.filter((agent) => agent.ready).length;
  return `Agentes · ${ready}/${health.agents.length} listos`;
}

export function agentsStatusTone(health: AgentsHealth | null): AgentsTone {
  if (!health) return "checking";
  return health.ok ? "online" : "offline";
}

/** AHA link annotation: good (blue), neutral (purple) and bad (black). */
export const LINK_CLASS_LABELS: Record<LinkClass, string> = {
  bueno: "recomendado",
  neutral: "ya estudiado",
  malo: "aún no recomendado",
};

export const ACTION_LABELS: Record<AgentAction, string> = {
  RECOMENDAR_CONCEPTO: "Concepto recomendado",
  SUGERIR_PRERREQUISITO: "Prerrequisito sugerido",
  RESPONDER: "Respuesta directa",
};

export const PHASE_LABELS: Record<MapekPhase, string> = {
  monitor: "Monitorear",
  analyze: "Analizar",
  plan: "Planificar",
  execute: "Ejecutar",
};

/** Names the missing prerequisites of a concept, falling back to their ids. */
export function missingPrerequisitesLabel(concept: ConceptLink, concepts: ConceptLink[]): string {
  const names = concept.missing.map((id) => concepts.find((candidate) => candidate.id === id)?.name ?? id);
  return `requiere: ${names.join(", ")}`;
}

export function agentsKnowledgeHint(selectedCount: number): string {
  return selectedCount > 0
    ? "El agente tutor consultará con RAG los PDF seleccionados."
    : "Los agentes responderán sin consultar los PDF. Selecciona documentos para que el tutor use RAG.";
}
