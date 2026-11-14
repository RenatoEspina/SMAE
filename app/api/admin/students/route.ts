import { errorResponse, isAuthorized } from "@/lib/http/request";
import { revokeStudentSessions } from "@/lib/session";
import type { StudentInput, StudentListResponse } from "@/lib/smae/contracts";
import { createStudent, listStudents, StudentStoreError } from "@/lib/students";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    return errorResponse("Se requiere una clave de acceso.", 401);
  }
  const responseBody: StudentListResponse = {
    students: await listStudents(),
  };
  return Response.json(responseBody, { status: 200 });
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) {
    return errorResponse("Se requiere una clave de acceso.", 401);
  }

  let body: Partial<StudentInput>;
  try {
    body = (await request.json()) as Partial<StudentInput>;
  } catch {
    return errorResponse("El cuerpo de la petición no es JSON válido.", 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return errorResponse("El cuerpo de la petición no es JSON válido.", 400);
  }

  try {
    const student = await createStudent(body as StudentInput);
    if (body.pin !== undefined) {
      await revokeStudentSessions(student.rut);
    }
    return Response.json({ ...student, student }, { status: 201 });
  } catch (error) {
    if (error instanceof StudentStoreError) {
      return errorResponse(error.message, error.status);
    }
    return errorResponse("No fue posible registrar el estudiante.", 500);
  }
}
