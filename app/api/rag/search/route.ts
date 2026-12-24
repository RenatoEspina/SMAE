import { getKnowledgeStrategy, PART_ID_PATTERN } from "@/lib/course/knowledge";
import { buildKnowledgeContext, listDocumentIdsByPart } from "@/lib/documents";
import { documentIdsFrom, errorResponse, isAuthorized, workspaceIdFrom } from "@/lib/http/request";
import type { KnowledgeStrategy } from "@/lib/smae/contracts";

export const dynamic = "force-dynamic";

const MAX_QUERY_CHARS = 4_000;

export type RetrievalScope = "part" | "course" | "none";

/**
 * RAG/CAG retrieval for the JADE tutor agent (contract C2). It searches first
 * in the identified course part using the configured knowledge strategy, and
 * falls back to all course documents with RAG when the part has no documents
 * or no part is provided. Explicit `documentIds` restrict both searches.
 */
export async function POST(request: Request) {
  if (!isAuthorized(request)) return errorResponse("Se requiere una clave de acceso.", 401);

  const workspaceId = workspaceIdFrom(request);
  if (!workspaceId) return errorResponse("El espacio de documentos no es válido.", 400);

  let body: { query?: unknown; documentIds?: unknown; partId?: unknown };
  try {
    body = (await request.json()) as { query?: unknown; documentIds?: unknown; partId?: unknown };
  } catch {
    return errorResponse("El cuerpo de la petición no es JSON válido.", 400);
  }
  if (!body || typeof body !== "object") return errorResponse("El cuerpo de la petición no es JSON válido.", 400);

  if (typeof body.query !== "string" || body.query.length > MAX_QUERY_CHARS || !body.query.trim()) {
    return errorResponse(`Escribe una consulta de 1 a ${MAX_QUERY_CHARS} caracteres.`, 400);
  }
  const query = body.query.trim();

  let partId: string | null = null;
  if (body.partId !== undefined && body.partId !== null) {
    if (typeof body.partId !== "string" || !PART_ID_PATTERN.test(body.partId)) {
      return errorResponse("El identificador de la parte del curso no es válido.", 400);
    }
    partId = body.partId;
  }

  const explicitIds = body.documentIds === null ? undefined : documentIdsFrom(body.documentIds);
  // An explicit document selection narrows the part instead of being ignored.
  const rawPartIds = partId ? await listDocumentIdsByPart(workspaceId, partId) : [];
  const partIds = rawPartIds.filter(
    (id) => explicitIds === undefined || explicitIds.includes(id),
  );

  const usePartScope = partId !== null && partIds.length > 0;
  const strategy: KnowledgeStrategy = usePartScope ? await getKnowledgeStrategy() : "rag";
  const targetIds = usePartScope ? partIds : explicitIds;
  const candidateScope: RetrievalScope = usePartScope ? "part" : "course";

  try {
    const knowledge = await buildKnowledgeContext(workspaceId, strategy, query, targetIds);
    if (!knowledge) {
      return Response.json({
        context: "",
        sources: [],
        embeddingUsed: false,
        truncated: false,
        strategy,
        scope: "none" satisfies RetrievalScope,
        partId,
      });
    }
    return Response.json({
      context: knowledge.text,
      sources: knowledge.sources,
      embeddingUsed: knowledge.embeddingUsed,
      truncated: knowledge.truncated,
      strategy,
      scope: candidateScope,
      partId,
    });
  } catch (error) {
    console.error("[llm-bridge] RAG search failed", error);
    return errorResponse("No fue posible consultar los documentos.", 500);
  }
}
