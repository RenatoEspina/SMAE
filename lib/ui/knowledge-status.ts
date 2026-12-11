import type { KnowledgeStrategy } from "@/lib/smae/contracts";

/**
 * `enabled` comes from configuration; `available` comes from `/api/health`
 * (`null` while it has not been checked). Only a real check may say the
 * service is available.
 */
export function embeddingStatusLabel(enabled: boolean, available: boolean | null): string {
  if (!enabled) return "embeddings desactivados";
  if (available === null) return "embeddings habilitados";
  return available ? "embeddings disponibles" : "embeddings no disponibles";
}

/** One-line explanation for each course knowledge strategy in /admin/estudiantes. */
export const KNOWLEDGE_STRATEGY_DESCRIPTIONS: Record<KnowledgeStrategy, string> = {
  rag: "RAG: recupera los fragmentos más pertinentes de la parte del curso combinando similitud semántica y coincidencia léxica.",
  cag: "CAG: inyecta en orden los fragmentos documentales de la parte del curso para aprovechar la caché de contexto del modelo.",
};
