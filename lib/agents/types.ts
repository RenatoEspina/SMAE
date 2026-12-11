import type { KnowledgeSource } from "@/lib/documents";

/**
 * Types of the agents gateway contract (C1). The JADE gateway in `agentes/`
 * produces these bodies; the manager relays them and the UI renders them.
 */

export const STUDENT_ID_PATTERN = /^[A-Za-z0-9_-]{3,80}$/;
export const MAX_QUESTION_CHARS = 4_000;

export type LinkClass = "bueno" | "neutral" | "malo";
export type AgentAction = "RECOMENDAR_CONCEPTO" | "SUGERIR_PRERREQUISITO" | "RESPONDER";
export type MapekPhase = "monitor" | "analyze" | "plan" | "execute";

export interface AgentStatus {
  name: string;
  role: string;
  ready: boolean;
}

export interface AgentsDomain {
  course: string;
  concepts: number;
}

export type AgentsHealth =
  | { ok: true; agents: AgentStatus[]; domain: AgentsDomain }
  | { ok: false; error: string };

export interface ConceptLink {
  id: string;
  name: string;
  partId?: string;
  linkClass: LinkClass;
  known: boolean;
  missing: string[];
}

export interface AgentRecommendation {
  conceptId: string;
  name: string;
  reason: string;
}

export interface AgentTraceStep {
  agent: string;
  phase: MapekPhase;
  text: string;
}

export interface ConsultaHistoryTurn {
  role: "user" | "assistant";
  content: string;
}

export interface ConsultaRequest {
  studentId: string;
  question: string;
  workspaceId: string | null;
  documentIds: string[] | null;
  history?: ConsultaHistoryTurn[] | null;
}

export interface ConsultaResponse {
  answer: string;
  concept: { id: string; name: string; partId?: string | null } | null;
  action: AgentAction;
  recommendation: AgentRecommendation | null;
  concepts: ConceptLink[];
  sources: KnowledgeSource[];
  ragUsed: boolean;
  trace: AgentTraceStep[];
  consultation: number;
}
