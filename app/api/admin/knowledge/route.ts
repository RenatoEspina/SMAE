import {
  getKnowledgeSettings,
  isKnowledgeStrategy,
  setKnowledgeStrategy,
} from "@/lib/course";
import { errorResponse, isAuthorized } from "@/lib/http/request";
import type { KnowledgeSettings } from "@/lib/smae/contracts";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    return errorResponse("Se requiere una clave de acceso.", 401);
  }

  return Response.json(await getKnowledgeSettings(), { status: 200 });
}

export async function PUT(request: Request) {
  if (!isAuthorized(request)) {
    return errorResponse("Se requiere una clave de acceso.", 401);
  }

  let body: Partial<KnowledgeSettings>;
  try {
    body = (await request.json()) as Partial<KnowledgeSettings>;
  } catch {
    return errorResponse("El cuerpo de la petición no es JSON válido.", 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return errorResponse("El cuerpo de la petición no es JSON válido.", 400);
  }

  if (!isKnowledgeStrategy(body.strategy)) {
    return errorResponse("La estrategia de conocimiento debe ser 'rag' o 'cag'.", 400);
  }

  return Response.json(await setKnowledgeStrategy(body.strategy), { status: 200 });
}
