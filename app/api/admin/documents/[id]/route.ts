import { removeDocument } from "@/lib/documents";
import { errorResponse, isAuthorized } from "@/lib/http/request";
import { COURSE_WORKSPACE_ID } from "@/lib/smae/contracts";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }> | { id: string };
};

export async function DELETE(request: Request, context: RouteContext) {
  if (!isAuthorized(request)) {
    return errorResponse("Se requiere una clave de acceso.", 401);
  }

  const params = await context.params;
  let documentId = (params?.id ?? "").trim();
  try {
    documentId = decodeURIComponent(documentId).trim();
  } catch {
    // Keep raw id.
  }

  if (!documentId || !/^[A-Za-z0-9-]{16,100}$/.test(documentId)) {
    return errorResponse("El documento indicado no es válido.", 400);
  }

  if (!(await removeDocument(COURSE_WORKSPACE_ID, documentId))) {
    return errorResponse("El documento no existe en este espacio.", 404);
  }

  return Response.json({ ok: true }, { status: 200 });
}
