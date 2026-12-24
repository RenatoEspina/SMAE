import { AgentsGatewayError, getDomain, getStudentModel } from "@/lib/agents/client";
import { buildStudentProgress } from "@/lib/course";
import { errorResponse } from "@/lib/http/request";
import { readSessionFromRequest } from "@/lib/session";

export const dynamic = "force-dynamic";

const NO_SESSION_MESSAGE = "Inicia sesión con tu RUT.";
const STUDENT_UNAVAILABLE_MESSAGE = "El asistente no está disponible en este momento.";
const STUDENT_TIMEOUT_MESSAGE = "El asistente tardó demasiado en responder.";
const STUDENT_PROGRESS_ERROR_MESSAGE = "No fue posible obtener tu progreso en este momento.";

export async function GET(request: Request) {
  const session = await readSessionFromRequest(request);
  if (!session) {
    return errorResponse(NO_SESSION_MESSAGE, 401);
  }

  try {
    const [domain, model] = await Promise.all([
      getDomain(),
      getStudentModel(session.student.rut),
    ]);
    return Response.json(buildStudentProgress(domain, model.concepts), { status: 200 });
  } catch (error) {
    if (error instanceof AgentsGatewayError) {
      if (error.status === 503) return errorResponse(STUDENT_UNAVAILABLE_MESSAGE, 503);
      if (error.status === 504) return errorResponse(STUDENT_TIMEOUT_MESSAGE, 504);
    }
    return errorResponse(STUDENT_PROGRESS_ERROR_MESSAGE, 502);
  }
}
