import { errorResponse, isAuthorized } from "@/lib/http/request";
import {
  deleteStudent,
  normalizeRut,
  StudentStoreError,
  updateStudent,
  type StudentPatch,
} from "@/lib/students";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ rut: string }> | { rut: string };
};

async function resolveRutParam(context: RouteContext): Promise<string> {
  const params = await context.params;
  const raw = params?.rut ?? "";
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  if (!isAuthorized(request)) {
    return errorResponse("Se requiere una clave de acceso.", 401);
  }

  const rutParam = await resolveRutParam(context);

  let body: StudentPatch;
  try {
    body = (await request.json()) as StudentPatch;
  } catch {
    return errorResponse("El cuerpo de la petición no es JSON válido.", 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return errorResponse("El cuerpo de la petición no es JSON válido.", 400);
  }
  // The RUT is the student's key: a different one in the body is refused
  // instead of being silently ignored.
  if ("rut" in body) {
    const pathRut = normalizeRut(rutParam);
    if (pathRut && normalizeRut((body as { rut?: unknown }).rut) !== pathRut) {
      return errorResponse("El RUT de un estudiante no se puede modificar.", 400);
    }
  }

  try {
    const student = updateStudent(rutParam, body);
    return Response.json({ ...student, student }, { status: 200 });
  } catch (error) {
    if (error instanceof StudentStoreError) {
      return errorResponse(error.message, error.status);
    }
    return errorResponse("No fue posible actualizar el estudiante.", 500);
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  if (!isAuthorized(request)) {
    return errorResponse("Se requiere una clave de acceso.", 401);
  }

  const rutParam = await resolveRutParam(context);

  try {
    const removed = deleteStudent(rutParam);
    if (!removed) {
      return errorResponse("El estudiante no existe.", 404);
    }
    return Response.json({ ok: true }, { status: 200 });
  } catch (error) {
    if (error instanceof StudentStoreError) {
      return errorResponse(error.message, error.status);
    }
    return errorResponse("No fue posible eliminar el estudiante.", 500);
  }
}
