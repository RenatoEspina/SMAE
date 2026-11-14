import { resetStudentModel } from "@/lib/agents/client";
import { errorResponse, isAuthorized } from "@/lib/http/request";
import { revokeStudentSessions } from "@/lib/session";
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
    const student = await updateStudent(rutParam, body);
    // A deactivated student or a student whose PIN was set or cleared loses every open session.
    if (!student.active || body.pin !== undefined) {
      await revokeStudentSessions(student.rut);
    }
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
    const canonicalRut = normalizeRut(rutParam);
    const removed = await deleteStudent(rutParam);
    if (!removed || !canonicalRut) {
      return errorResponse("El estudiante no existe.", 404);
    }
    await revokeStudentSessions(canonicalRut);
    // Best effort: a student re-created with the same RUT must start with a
    // fresh model. When the agents are down the deletion still applies.
    let progressReset = false;
    try {
      progressReset = (await resetStudentModel(canonicalRut)).reset === true;
    } catch (error) {
      console.warn("[smae] No fue posible reiniciar el progreso del estudiante eliminado", error);
    }
    return Response.json({ ok: true, progressReset }, { status: 200 });
  } catch (error) {
    if (error instanceof StudentStoreError) {
      return errorResponse(error.message, error.status);
    }
    return errorResponse("No fue posible eliminar el estudiante.", 500);
  }
}
