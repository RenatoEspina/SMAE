import { publicEmbeddingConfig } from "@/lib/embeddings";
import { authRequiredFor, isAuthorized } from "@/lib/http/request";
import { publicLlmConfig } from "@/lib/llm/config";

export const dynamic = "force-dynamic";

/**
 * Anyone may learn whether a key is required (the admin token dialog needs it
 * before it has a key). The provider, model and embedding settings are only
 * returned to authorized callers.
 */
export async function GET(request: Request) {
  const authRequired = authRequiredFor(request);
  if (!isAuthorized(request)) {
    return Response.json({ authRequired: true });
  }

  try {
    return Response.json({
      ...publicLlmConfig(),
      authRequired,
      embedding: publicEmbeddingConfig(),
    });
  } catch (error) {
    console.error("[llm-bridge] Invalid configuration", error);
    return Response.json(
      { error: "La configuración del gateway no es válida." },
      { status: 500 },
    );
  }
}
