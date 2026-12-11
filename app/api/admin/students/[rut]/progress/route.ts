import {
  AgentsGatewayError,
  getDomain,
  getStudentModel,
  resetStudentModel,
} from "@/lib/agents/client";
import { buildStudentProgress } from "@/lib/course";
import { errorResponse, isAuthorized } from "@/lib/http/request";
import { getStudent, normalizeRut } from "@/lib/students";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ rut: string }> | { rut: string };
};

async function resolveStudentRut(context: RouteContext): Promise<{ rut?: string; error?: Response }> {
  const params = await context.params;
  let raw = params?.rut ?? "";
  try {
    raw = decodeURIComponent(raw);
  } catch {
    // Keep raw value.
  }

  const canonical = normalizeRut(raw);
  if (!canonical) {
    return { error: errorResponse("El RUT no es válido.", 400) };
  }
  const student = await getStudent(canonical);
  if (!student) {
    return { error: errorResponse("El estudiante no existe.", 404) };
  }
  return { rut: student.rut };
}

export async function GET(request: Request, context: RouteContext) {
  if (!isAuthorized(request)) {
    return errorResponse("Se requiere una clave de acceso.", 401);
  }

  const resolved = await resolveStudentRut(context);
  if (resolved.error) return resolved.error;

  try {
    const [domain, model] = await Promise.all([
      getDomain(),
      getStudentModel(resolved.rut!),
    ]);
    return Response.json(buildStudentProgress(domain, model.concepts), { status: 200 });
  } catch (error) {
    if (error instanceof AgentsGatewayError) {
      return errorResponse(error.message, error.status);
    }
    return errorResponse("No fue posible obtener el progreso del estudiante.", 502);
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  if (!isAuthorized(request)) {
    return errorResponse("Se requiere una clave de acceso.", 401);
  }

  const resolved = await resolveStudentRut(context);
  if (resolved.error) return resolved.error;

  try {
    const result = await resetStudentModel(resolved.rut!);
    return Response.json(result, { status: 200 });
  } catch (error) {
    if (error instanceof AgentsGatewayError) {
      return errorResponse(error.message, error.status);
    }
    return errorResponse("No fue posible reiniciar el progreso del estudiante.", 502);
  }
}
