"use client";

import {
  ArrowRight,
  Bot,
  CircleAlert,
  KeyRound,
  LoaderCircle,
  RefreshCw,
  Send,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";

import { AdminTokenDialog } from "@/components/admin/admin-token-dialog";
import { AdminCommandsPanel } from "@/components/admin/commands-panel";
import {
  AdminStatusCards,
  type AdminConnectionStatus,
  type AdminGatewayConfig,
} from "@/components/admin/status-cards";
import { AgentResult } from "@/components/smae/agent-result";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { authHeaders, readStoredAdminToken, useAdminToken } from "@/hooks/use-admin-token";
import { parseAgentsHealthField, parseConsultaResponse } from "@/lib/agents/parse";
import type { AgentsHealth, ConsultaResponse } from "@/lib/agents/types";
import { COURSE_WORKSPACE_ID, type AdminCourseResponse, type CoursePart } from "@/lib/smae/contracts";

type InferenceMetrics = {
  model?: string;
  latencyMs?: number;
  finishReason?: string;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  tokensPerSecond?: number;
};

function metricNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function parseInference(value: unknown, model: unknown): InferenceMetrics | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  return {
    ...(typeof model === "string" && model ? { model } : {}),
    ...(metricNumber(record.latencyMs) !== undefined ? { latencyMs: metricNumber(record.latencyMs) } : {}),
    ...(typeof record.finishReason === "string" ? { finishReason: record.finishReason } : {}),
    ...(metricNumber(record.promptTokens) !== undefined ? { promptTokens: metricNumber(record.promptTokens) } : {}),
    ...(metricNumber(record.completionTokens) !== undefined ? { completionTokens: metricNumber(record.completionTokens) } : {}),
    ...(metricNumber(record.totalTokens) !== undefined ? { totalTokens: metricNumber(record.totalTokens) } : {}),
    ...(metricNumber(record.tokensPerSecond) !== undefined ? { tokensPerSecond: metricNumber(record.tokensPerSecond) } : {}),
  };
}

async function readJsonRecord(response: Response): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await response.json();
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function parseAdminCourse(value: unknown): AdminCourseResponse | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.course !== "string" || !Array.isArray(record.parts)) return null;

  const parts: Array<CoursePart & { documents: number }> = record.parts
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .filter((item) => typeof item.id === "string" && typeof item.name === "string")
    .map((item) => ({
      id: item.id as string,
      name: item.name as string,
      documents: typeof item.documents === "number" ? item.documents : 0,
      concepts: Array.isArray(item.concepts)
        ? item.concepts
            .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === "object")
            .filter((c) => typeof c.id === "string" && typeof c.name === "string")
            .map((c) => ({ id: c.id as string, name: c.name as string }))
        : [],
    }));

  return { course: record.course, parts };
}

export default function AdminLlmAgentsPage() {
  const adminToken = useAdminToken();
  const [status, setStatus] = useState<AdminConnectionStatus>("checking");
  const [config, setConfig] = useState<AdminGatewayConfig | null>(null);
  const [embeddingAvailable, setEmbeddingAvailable] = useState<boolean | null>(null);
  const [agentsHealth, setAgentsHealth] = useState<AgentsHealth | null>(null);
  const [course, setCourse] = useState<AdminCourseResponse | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // "Probar modelo" state
  const [modelPrompt, setModelPrompt] = useState("");
  const [modelTesting, setModelTesting] = useState(false);
  const [modelAnswer, setModelAnswer] = useState("");
  const [modelMetrics, setModelMetrics] = useState<InferenceMetrics | undefined>(undefined);
  const [modelError, setModelError] = useState("");

  // "Probar consulta de agentes" state
  const [agentQuestion, setAgentQuestion] = useState("");
  const [agentTesting, setAgentTesting] = useState(false);
  const [agentResult, setAgentResult] = useState<ConsultaResponse | null>(null);
  const [agentError, setAgentError] = useState("");

  async function loadSystemStatus(currentToken: string) {
    try {
      const configResponse = await fetch("/api/config", { cache: "no-store" });
      const configData = await readJsonRecord(configResponse);

      if (
        configResponse.ok &&
        (configData.provider === "vllm" || configData.provider === "ollama")
      ) {
        const nextConfig: AdminGatewayConfig = {
          provider: configData.provider,
          model: typeof configData.model === "string" ? configData.model : "modelo configurado",
          authRequired: configData.authRequired === true,
          models: Array.isArray(configData.models)
            ? configData.models.filter((item): item is string => typeof item === "string")
            : [],
          embedding:
            configData.embedding && typeof configData.embedding === "object"
              ? {
                  enabled: (configData.embedding as Record<string, unknown>).enabled !== false,
                  provider:
                    (configData.embedding as Record<string, unknown>).provider === "vllm"
                      ? "vllm"
                      : "ollama",
                  model:
                    typeof (configData.embedding as Record<string, unknown>).model === "string"
                      ? ((configData.embedding as Record<string, unknown>).model as string)
                      : "qwen3-embedding:4b",
                }
              : { enabled: true, provider: "ollama", model: "qwen3-embedding:4b" },
        };
        setConfig(nextConfig);
        adminToken.setAuthRequired(nextConfig.authRequired);

        if (nextConfig.authRequired && !currentToken) {
          setStatus("locked");
          adminToken.setShowTokenDialog(true);
          return;
        }
      }

      const [healthResponse, courseResponse] = await Promise.all([
        fetch("/api/health", {
          headers: authHeaders(currentToken),
          cache: "no-store",
        }),
        fetch("/api/admin/course", {
          headers: authHeaders(currentToken),
          cache: "no-store",
        }),
      ]);

      if (healthResponse.status === 401 || courseResponse.status === 401) {
        setStatus("locked");
        adminToken.handleUnauthorized("La clave de administración no es válida.");
        return;
      }

      const healthData = await readJsonRecord(healthResponse);
      const embeddingRecord =
        healthData.embedding && typeof healthData.embedding === "object"
          ? (healthData.embedding as Record<string, unknown>)
          : null;

      setStatus(healthResponse.ok ? "online" : "offline");
      setEmbeddingAvailable(
        typeof embeddingRecord?.available === "boolean" ? embeddingRecord.available : null,
      );
      setAgentsHealth(parseAgentsHealthField(healthData.agents));

      if (courseResponse.ok) {
        const courseData = await readJsonRecord(courseResponse);
        const parsedCourse = parseAdminCourse(courseData);
        if (parsedCourse) setCourse(parsedCourse);
      }
    } catch {
      setStatus("offline");
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    let active = true;
    const initialToken = readStoredAdminToken();

    async function bootstrap() {
      if (!active) return;
      await loadSystemStatus(initialToken);
    }

    void bootstrap();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleManualRefresh() {
    setRefreshing(true);
    await loadSystemStatus(adminToken.token);
  }

  async function handleSaveToken(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextToken = adminToken.tokenDraft.trim();
    if (!nextToken) {
      adminToken.setTokenError("Escribe la clave de acceso.");
      return;
    }

    const applied = adminToken.applyToken(nextToken);
    adminToken.setShowTokenDialog(false);
    await loadSystemStatus(applied);
  }

  async function handleTestModel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = modelPrompt.trim();
    if (!message || modelTesting) return;

    setModelTesting(true);
    setModelError("");
    setModelAnswer("");
    setModelMetrics(undefined);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...adminToken.headers,
        },
        body: JSON.stringify({
          message,
          mode: "none",
          model: config?.model,
        }),
      });
      const data = await readJsonRecord(response);

      if (response.status === 401) {
        setStatus("locked");
        adminToken.handleUnauthorized("Se requiere una clave válida para probar el modelo.");
        return;
      }

      if (!response.ok || typeof data.message !== "string") {
        setModelError(
          typeof data.error === "string"
            ? data.error
            : "No fue posible obtener respuesta del modelo.",
        );
        return;
      }

      setModelAnswer(data.message);
      setModelMetrics(parseInference(data.inference, data.model));
    } catch {
      setModelError("No se pudo contactar con /api/chat.");
    } finally {
      setModelTesting(false);
    }
  }

  async function handleTestAgents(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const question = agentQuestion.trim();
    if (!question || agentTesting) return;

    setAgentTesting(true);
    setAgentError("");
    setAgentResult(null);

    try {
      const response = await fetch("/api/agents/consulta", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...adminToken.headers,
          "x-workspace-id": COURSE_WORKSPACE_ID,
        },
        body: JSON.stringify({
          studentId: "admin-prueba",
          question,
        }),
      });
      const data = await readJsonRecord(response);

      if (response.status === 401) {
        setStatus("locked");
        adminToken.handleUnauthorized("Se requiere una clave válida para consultar a los agentes.");
        return;
      }

      const parsed = response.ok ? parseConsultaResponse(data) : null;
      if (!parsed) {
        setAgentError(
          typeof data.error === "string"
            ? data.error
            : "Los agentes devolvieron un formato inesperado.",
        );
        return;
      }

      setAgentResult(parsed);
      if (!agentsHealth?.ok) {
        void loadSystemStatus(adminToken.token);
      }
    } catch {
      setAgentError("No se pudo contactar con /api/agents/consulta.");
    } finally {
      setAgentTesting(false);
    }
  }

  return (
    <main className="bridge-shell admin-shell">
      <section
        className="bridge-frame admin-frame"
        aria-label="SMAE — Administración de LLM y agentes"
      >
        <header className="bridge-header">
          <div className="bridge-brand">
            <div className="bridge-brand-mark" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <div>
              <p className="bridge-eyebrow">PANEL DE ADMINISTRACIÓN TÉCNICA</p>
              <h1>SMAE · LLM y Agentes</h1>
            </div>
          </div>

          <div className="bridge-header-actions">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleManualRefresh()}
              disabled={refreshing}
            >
              <RefreshCw className={refreshing ? "spin" : ""} size={14} />
              <span>Actualizar</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => adminToken.setShowTokenDialog(true)}
            >
              <KeyRound size={14} />
              <span>Clave</span>
            </Button>

            <Link href="/admin/estudiantes" className="admin-nav-link">
              <Users size={14} />
              <span>Estudiantes y curso</span>
              <ArrowRight size={14} />
            </Link>
          </div>
        </header>

        <div className="admin-scroll-body">
          <AdminStatusCards
            status={status}
            config={config}
            embeddingAvailable={embeddingAvailable}
            agentsHealth={agentsHealth}
            course={course}
          />

          <AdminCommandsPanel />

          <div className="admin-test-grid">
            <section className="admin-section" aria-label="Probar modelo">
              <div className="admin-section-header">
                <div>
                  <p className="bridge-eyebrow">INFERENCIA DIRECTA (MODE: NONE)</p>
                  <h2>Probar modelo</h2>
                </div>
              </div>

              <form className="admin-test-form" onSubmit={handleTestModel}>
                <Textarea
                  value={modelPrompt}
                  onChange={(event) => setModelPrompt(event.target.value)}
                  placeholder="Escribe un mensaje de prueba para vLLM…"
                  aria-label="Mensaje de prueba para el modelo"
                  rows={2}
                  disabled={modelTesting}
                  className="composer-input"
                />
                <div className="admin-test-actions">
                  <span className="composer-hint">Envía POST /api/chat con mode: &quot;none&quot;</span>
                  <Button type="submit" disabled={!modelPrompt.trim() || modelTesting}>
                    {modelTesting ? <LoaderCircle className="spin" size={15} /> : <Send size={15} />}
                    <span>Probar modelo</span>
                  </Button>
                </div>
              </form>

              {modelError && (
                <div className="error-banner" role="alert">
                  <CircleAlert size={16} />
                  <span>{modelError}</span>
                </div>
              )}

              {modelAnswer && (
                <div className="admin-test-output">
                  <p className="message-content">{modelAnswer}</p>
                  {modelMetrics && (
                    <div className="message-sources" aria-label="Métricas de inferencia">
                      {modelMetrics.model && (
                        <span className="source-pill">modelo · {modelMetrics.model}</span>
                      )}
                      {modelMetrics.latencyMs !== undefined && (
                        <span className="source-pill">
                          latencia · {(modelMetrics.latencyMs / 1000).toFixed(2)} s
                        </span>
                      )}
                      {modelMetrics.completionTokens !== undefined && (
                        <span className="source-pill">
                          salida · {modelMetrics.completionTokens} tok
                        </span>
                      )}
                      {modelMetrics.tokensPerSecond !== undefined && (
                        <span className="source-pill">
                          {modelMetrics.tokensPerSecond.toFixed(2)} tok/s
                        </span>
                      )}
                      {modelMetrics.finishReason && (
                        <span className="source-pill">fin · {modelMetrics.finishReason}</span>
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>

            <section className="admin-section" aria-label="Probar consulta de agentes">
              <div className="admin-section-header">
                <div>
                  <p className="bridge-eyebrow">CONTRATO C3 · ESTUDIANTE ADMIN-PRUEBA</p>
                  <h2>Probar consulta de agentes</h2>
                </div>
              </div>

              <form className="admin-test-form" onSubmit={handleTestAgents}>
                <Textarea
                  value={agentQuestion}
                  onChange={(event) => setAgentQuestion(event.target.value)}
                  placeholder="Escribe una consulta académica para verificar el ciclo MAPE-K…"
                  aria-label="Pregunta de prueba para los agentes"
                  rows={2}
                  disabled={agentTesting}
                  className="composer-input"
                />
                <div className="admin-test-actions">
                  <span className="composer-hint">
                    Envía POST /api/agents/consulta con studentId &quot;admin-prueba&quot;
                  </span>
                  <Button type="submit" disabled={!agentQuestion.trim() || agentTesting}>
                    {agentTesting ? <LoaderCircle className="spin" size={15} /> : <Bot size={15} />}
                    <span>Consultar agentes</span>
                  </Button>
                </div>
              </form>

              {agentError && (
                <div className="error-banner" role="alert">
                  <CircleAlert size={16} />
                  <span>{agentError}</span>
                </div>
              )}

              {agentResult && (
                <div className="admin-test-output">
                  <p className="message-content">{agentResult.answer}</p>
                  <AgentResult result={agentResult} />
                </div>
              )}
            </section>
          </div>
        </div>
      </section>

      <AdminTokenDialog
        open={adminToken.showTokenDialog}
        tokenDraft={adminToken.tokenDraft}
        tokenError={adminToken.tokenError}
        onOpenChange={adminToken.setShowTokenDialog}
        onTokenDraftChange={adminToken.setTokenDraft}
        onSubmit={handleSaveToken}
      />
    </main>
  );
}
