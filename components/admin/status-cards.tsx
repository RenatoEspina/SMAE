import { BookOpen, CircleCheck, Cpu, Database, Users, WifiOff } from "lucide-react";

import { AgentsStatusPill } from "@/components/smae/agents-status-pill";
import type { AgentStatus, AgentsHealth } from "@/lib/agents/types";
import type { AdminCourseResponse } from "@/lib/smae/contracts";
import { embeddingStatusLabel } from "@/lib/ui/knowledge-status";

export type AdminConnectionStatus = "checking" | "online" | "offline" | "locked";

export interface AdminGatewayConfig {
  provider: "vllm" | "ollama";
  model: string;
  authRequired: boolean;
  models: string[];
  embedding: {
    enabled: boolean;
    provider: "vllm" | "ollama";
    model: string;
  };
}

export interface AdminStatusCardsProps {
  status: AdminConnectionStatus;
  config: AdminGatewayConfig | null;
  embeddingAvailable: boolean | null;
  agentsHealth: AgentsHealth | null;
  course: AdminCourseResponse | null;
}

const DEFAULT_AGENTS: AgentStatus[] = [
  { name: "orientador", role: "adaptacion", ready: false },
  { name: "modelo-estudiante", role: "modelo-usuario", ready: false },
  { name: "tutor", role: "dominio", ready: false },
];

export function AdminStatusCards({
  status,
  config,
  embeddingAvailable,
  agentsHealth,
  course,
}: AdminStatusCardsProps) {
  const providerLabel = config?.provider === "ollama" ? "Ollama" : "vLLM";
  const statusLabels: Record<AdminConnectionStatus, string> = {
    checking: "Comprobando",
    online: "Conectado",
    offline: "Sin conexión",
    locked: "Requiere clave",
  };

  const agentsList = agentsHealth?.ok && agentsHealth.agents.length > 0
    ? agentsHealth.agents
    : DEFAULT_AGENTS;

  const totalConcepts = course
    ? course.parts.reduce((acc, part) => acc + part.concepts.length, 0)
    : agentsHealth?.ok
      ? agentsHealth.domain.concepts
      : 0;
  const totalDocuments = course
    ? course.parts.reduce((acc, part) => acc + part.documents, 0)
    : 0;

  return (
    <section className="admin-section" aria-label="Estado de servicios y agentes">
      <div className="admin-section-header">
        <div>
          <p className="bridge-eyebrow">DIAGNÓSTICO DEL SISTEMA</p>
          <h2>Estado de LLM, embeddings, agentes y curso</h2>
        </div>
        <div className="bridge-header-actions">
          <AgentsStatusPill health={agentsHealth} />
          <div className={`connection-pill is-${status}`} aria-live="polite">
            {status === "online" ? (
              <CircleCheck size={14} />
            ) : status === "offline" ? (
              <WifiOff size={14} />
            ) : (
              <span className="connection-dot" />
            )}
            <span>{statusLabels[status]}</span>
          </div>
        </div>
      </div>

      <div className="admin-status-grid">
        <article className="admin-status-card">
          <div className="admin-status-card-header">
            <Cpu size={16} />
            <h3>Motor generativo ({providerLabel})</h3>
          </div>
          <p className="admin-status-primary">{config?.model ?? "Cargando modelo…"}</p>
          <p className="admin-status-meta">
            Estado: <strong>{statusLabels[status]}</strong> · Proveedor: {providerLabel}
          </p>
        </article>

        <article className="admin-status-card">
          <div className="admin-status-card-header">
            <Database size={16} />
            <h3>Embeddings</h3>
          </div>
          <p className="admin-status-primary">
            {config?.embedding.model ?? "qwen3-embedding:4b"}
          </p>
          <p className="admin-status-meta">
            {embeddingStatusLabel(config?.embedding.enabled ?? true, embeddingAvailable)} ·{" "}
            {config?.embedding.provider ?? "ollama"}
          </p>
        </article>

        <article className="admin-status-card">
          <div className="admin-status-card-header">
            <Users size={16} />
            <h3>Pasarela de agentes JADE</h3>
          </div>
          <ul className="admin-agents-list" aria-label="Agentes y roles">
            {agentsList.map((agent) => (
              <li className="admin-agent-item" key={agent.name}>
                <span className={`concept-dot ${agent.ready ? "is-ready" : "is-down"}`} />
                <strong className="admin-agent-name">{agent.name}</strong>
                <span className="admin-agent-role">({agent.role})</span>
                <span className="admin-agent-state">
                  {agent.ready ? "Listo" : "Inactivo"}
                </span>
              </li>
            ))}
          </ul>
          {agentsHealth && !agentsHealth.ok && (
            <p className="admin-status-meta">{agentsHealth.error}</p>
          )}
        </article>

        <article className="admin-status-card">
          <div className="admin-status-card-header">
            <BookOpen size={16} />
            <h3>Curso activo</h3>
          </div>
          <p className="admin-status-primary">
            {course?.course ?? (agentsHealth?.ok ? agentsHealth.domain.course : "Curso SMAE")}
          </p>
          <p className="admin-status-meta">
            {course ? `${course.parts.length} partes` : "Estructura del dominio"} · {totalConcepts}{" "}
            conceptos · {totalDocuments} PDF
          </p>
          {course && course.parts.length > 0 && (
            <ul className="admin-course-parts-mini">
              {course.parts.map((part) => (
                <li key={part.id}>
                  <span>{part.name}</span>
                  <span>
                    {part.concepts.length} conceptos · {part.documents} PDF
                  </span>
                </li>
              ))}
            </ul>
          )}
        </article>
      </div>
    </section>
  );
}
