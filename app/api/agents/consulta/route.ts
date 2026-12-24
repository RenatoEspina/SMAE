import { AgentsGatewayError, sendConsulta } from "@/lib/agents/client";
import { MAX_QUESTION_CHARS, STUDENT_ID_PATTERN } from "@/lib/agents/types";
import { documentIdsFrom, errorResponse, isAuthorized, workspaceIdFrom } from "@/lib/http/request";

export const dynamic = "force-dynamic";

/** Proxy from the browser to the JADE agents gateway (contract C3). */
export async function POST(request: Request) {
  if (!isAuthorized(request)) return errorResponse("Se requiere una clave de acceso.", 401);

  let body: { studentId?: unknown; question?: unknown; documentIds?: unknown };
  try {
    body = (await request.json()) as { studentId?: unknown; question?: unknown; documentIds?: unknown };
  } catch {
    return errorResponse("El cuerpo de la petición no es JSON válido.", 400);
  }
  if (!body || typeof body !== "object") return errorResponse("El cuerpo de la petición no es JSON válido.", 400);

  const studentId = typeof body.studentId === "string" ? body.studentId : "";
  if (!STUDENT_ID_PATTERN.test(studentId)) {
    return errorResponse(
      "El identificador de estudiante debe tener de 3 a 80 letras, números, guiones o guiones bajos.",
      400,
    );
  }

  if (typeof body.question !== "string" || body.question.length > MAX_QUESTION_CHARS || !body.question.trim()) {
    return errorResponse(`Escribe una pregunta de 1 a ${MAX_QUESTION_CHARS} caracteres.`, 400);
  }
  const question = body.question.trim();

  try {
    const raw = await sendConsulta({
      studentId,
      question,
      // Without a workspace the agents answer without RAG.
      workspaceId: workspaceIdFrom(request),
      documentIds: documentIdsFrom(body.documentIds) ?? null,
    });
    return new Response(raw, { status: 200, headers: { "Content-Type": "application/json" } });
  } catch (error) {
    if (error instanceof AgentsGatewayError) return errorResponse(error.message, error.status);
    console.error("[llm-bridge] Agents consultation failed", error);
    return errorResponse("El gateway de agentes no pudo procesar la consulta.", 502);
  }
}
