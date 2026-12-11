import { AgentsGatewayError, getDomain } from "@/lib/agents/client";
import { listDocumentIdsByPart } from "@/lib/documents";
import { errorResponse, isAuthorized } from "@/lib/http/request";
import { COURSE_WORKSPACE_ID, type AdminCourseResponse } from "@/lib/smae/contracts";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    return errorResponse("Se requiere una clave de acceso.", 401);
  }

  try {
    const domain = await getDomain();
    const parts = await Promise.all(
      domain.parts.map(async (part) => ({
        id: part.id,
        name: part.name,
        concepts: part.concepts,
        documents: (await listDocumentIdsByPart(COURSE_WORKSPACE_ID, part.id)).length,
      })),
    );
    const responseBody: AdminCourseResponse = {
      course: domain.course,
      parts,
    };
    return Response.json(responseBody, { status: 200 });
  } catch (error) {
    if (error instanceof AgentsGatewayError) {
      return errorResponse(error.message, error.status);
    }
    return errorResponse("No fue posible obtener la estructura del curso.", 502);
  }
}
