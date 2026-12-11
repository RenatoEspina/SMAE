import { AgentsGatewayError, getDomain, sendConsulta } from "@/lib/agents/client";
import {
  MAX_QUESTION_CHARS,
  type AgentRecommendation,
  type ConceptLink,
  type ConsultaHistoryTurn,
  type LinkClass,
} from "@/lib/agents/types";
import { buildStudentProgress, fallbackDomainFromConcepts, resolveConceptPartId } from "@/lib/course";
import { errorResponse } from "@/lib/http/request";
import { readSessionFromRequest } from "@/lib/session";
import {
  COURSE_WORKSPACE_ID,
  type CourseDomain,
  type StudentConsultaRequest,
  type StudentConsultaResponse,
  type StudentSource,
} from "@/lib/smae/contracts";
import { DEFAULT_MAX_CHAT_MESSAGES, getStoragePorts } from "@/lib/storage";

export const dynamic = "force-dynamic";

const NO_SESSION_MESSAGE = "Inicia sesión con tu RUT.";
const STUDENT_UNAVAILABLE_MESSAGE = "El asistente no está disponible en este momento.";
const STUDENT_TIMEOUT_MESSAGE = "El asistente tardó demasiado en responder.";
const STUDENT_GENERIC_ERROR_MESSAGE = "El asistente no pudo procesar tu consulta en este momento.";
const MAX_HISTORY_TURNS = 6;
const MAX_HISTORY_TURN_CHARS = 600;

const LINK_CLASSES: readonly LinkClass[] = ["bueno", "neutral", "malo"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function scrubAgentNames(text: string): string {
  return text.replace(
    /\b(?:modelo-estudiante|agente\s+tutor|agente\s+orientador|agente\s+modelo)\b/giu,
    "asistente",
  );
}

function parseConcepts(value: unknown): ConceptLink[] {
  if (!Array.isArray(value)) return [];
  const list: ConceptLink[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.id !== "string" || typeof item.name !== "string") continue;
    if (typeof item.linkClass !== "string" || !(LINK_CLASSES as readonly string[]).includes(item.linkClass)) continue;
    const missing = Array.isArray(item.missing)
      ? item.missing.filter((id): id is string => typeof id === "string")
      : [];
    list.push({
      id: item.id,
      name: item.name,
      ...(typeof item.partId === "string" ? { partId: item.partId } : {}),
      linkClass: item.linkClass as LinkClass,
      known: item.known === true,
      missing,
    });
  }
  return list;
}

function parseSources(value: unknown): StudentSource[] {
  if (!Array.isArray(value)) return [];
  const sources: StudentSource[] = [];
  for (const item of value) {
    if (
      !isRecord(item) ||
      typeof item.documentName !== "string" ||
      typeof item.page !== "number" ||
      typeof item.snippet !== "string"
    ) {
      continue;
    }
    sources.push({
      documentName: item.documentName,
      page: item.page,
      ...(typeof item.pageEnd === "number" ? { pageEnd: item.pageEnd } : {}),
      snippet: item.snippet,
    });
  }
  return sources;
}

function parseRecommendation(value: unknown): AgentRecommendation | null {
  if (!isRecord(value)) return null;
  if (typeof value.conceptId !== "string" || typeof value.name !== "string") return null;
  return {
    conceptId: value.conceptId,
    name: value.name,
    reason: typeof value.reason === "string" ? scrubAgentNames(value.reason) : "",
  };
}

export async function POST(request: Request) {
  const session = await readSessionFromRequest(request);
  if (!session) {
    return errorResponse(NO_SESSION_MESSAGE, 401);
  }

  let body: Partial<StudentConsultaRequest>;
  try {
    body = (await request.json()) as Partial<StudentConsultaRequest>;
  } catch {
    return errorResponse("El cuerpo de la petición no es JSON válido.", 400);
  }
  if (!body || typeof body !== "object") {
    return errorResponse("El cuerpo de la petición no es JSON válido.", 400);
  }

  if (typeof body.question !== "string" || body.question.length > MAX_QUESTION_CHARS || !body.question.trim()) {
    return errorResponse(`Escribe una pregunta de 1 a ${MAX_QUESTION_CHARS} caracteres.`, 400);
  }
  const question = body.question.trim();

  try {
    const ports = await getStoragePorts();
    const storedHistory = await ports.chatHistory.list(session.student.rut);
    const history: ConsultaHistoryTurn[] = storedHistory
      .slice(-MAX_HISTORY_TURNS)
      .map((entry) => ({
        role: entry.role,
        content: entry.content.slice(0, MAX_HISTORY_TURN_CHARS),
      }));

    const raw = await sendConsulta({
      studentId: session.student.rut,
      question,
      workspaceId: COURSE_WORKSPACE_ID,
      documentIds: null,
      ...(history.length > 0 ? { history } : {}),
    });

    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || typeof parsed.answer !== "string") {
      return errorResponse(STUDENT_GENERIC_ERROR_MESSAGE, 502);
    }

    const concepts = parseConcepts(parsed.concepts);
    let domain: CourseDomain;
    try {
      domain = await getDomain();
    } catch {
      domain = fallbackDomainFromConcepts(concepts);
    }

    let concept: StudentConsultaResponse["concept"] = null;
    if (isRecord(parsed.concept) && typeof parsed.concept.id === "string" && typeof parsed.concept.name === "string") {
      const explicitPartId = typeof parsed.concept.partId === "string" ? parsed.concept.partId : null;
      concept = {
        id: parsed.concept.id,
        name: parsed.concept.name,
        partId: explicitPartId ?? resolveConceptPartId(parsed.concept.id, domain, concepts),
      };
    }

    const responseBody: StudentConsultaResponse = {
      answer: scrubAgentNames(parsed.answer),
      concept,
      recommendation: parseRecommendation(parsed.recommendation),
      sources: parseSources(parsed.sources),
      progress: buildStudentProgress(domain, concepts),
    };

    const now = Date.now();
    await ports.chatHistory.append(
      session.student.rut,
      [
        {
          role: "user",
          content: question,
          createdAt: now,
        },
        {
          role: "assistant",
          content: responseBody.answer,
          answer: responseBody.answer,
          concept: responseBody.concept,
          recommendation: responseBody.recommendation,
          sources: responseBody.sources,
          createdAt: now,
        },
      ],
      DEFAULT_MAX_CHAT_MESSAGES,
    );

    return Response.json(responseBody, { status: 200 });
  } catch (error) {
    // Gateway messages name the agents and their internal rules, so the
    // student only ever sees these neutral messages. The question was already
    // validated above, so a gateway 4xx is a manager-side fault (502).
    if (error instanceof AgentsGatewayError) {
      if (error.status === 503) return errorResponse(STUDENT_UNAVAILABLE_MESSAGE, 503);
      if (error.status === 504) return errorResponse(STUDENT_TIMEOUT_MESSAGE, 504);
    }
    return errorResponse(STUDENT_GENERIC_ERROR_MESSAGE, 502);
  }
}
