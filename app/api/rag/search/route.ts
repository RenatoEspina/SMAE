import { buildKnowledgeContext } from "@/lib/documents";
import { documentIdsFrom, errorResponse, isAuthorized, workspaceIdFrom } from "@/lib/http/request";

export const dynamic = "force-dynamic";

const MAX_QUERY_CHARS = 4_000;

/**
 * RAG retrieval for the JADE tutor agent (contract C2). It reuses the same
 * retrieval as the chat and only returns the context, never an LLM answer.
 */
export async function POST(request: Request) {
  if (!isAuthorized(request)) return errorResponse("Se requiere una clave de acceso.", 401);

  const workspaceId = workspaceIdFrom(request);
  if (!workspaceId) return errorResponse("El espacio de documentos no es válido.", 400);

  let body: { query?: unknown; documentIds?: unknown };
  try {
    body = (await request.json()) as { query?: unknown; documentIds?: unknown };
  } catch {
    return errorResponse("El cuerpo de la petición no es JSON válido.", 400);
  }
  if (!body || typeof body !== "object") return errorResponse("El cuerpo de la petición no es JSON válido.", 400);

  if (typeof body.query !== "string" || body.query.length > MAX_QUERY_CHARS || !body.query.trim()) {
    return errorResponse(`Escribe una consulta de 1 a ${MAX_QUERY_CHARS} caracteres.`, 400);
  }
  const query = body.query.trim();

  // The agents send `null` when the student selected nothing explicitly; it
  // means the same as an omitted field: every document of the workspace.
  const ids = body.documentIds === null ? undefined : documentIdsFrom(body.documentIds);

  try {
    const knowledge = await buildKnowledgeContext(workspaceId, "rag", query, ids);
    if (!knowledge) return Response.json({ context: "", sources: [], embeddingUsed: false, truncated: false });
    return Response.json({
      context: knowledge.text,
      sources: knowledge.sources,
      embeddingUsed: knowledge.embeddingUsed,
      truncated: knowledge.truncated,
    });
  } catch (error) {
    console.error("[llm-bridge] RAG search failed", error);
    return errorResponse("No fue posible consultar los documentos.", 500);
  }
}
