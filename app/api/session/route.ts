import { errorResponse } from "@/lib/http/request";
import {
  buildClearSessionCookie,
  buildSessionCookie,
  extractSessionCookie,
  getSessionTtlSeconds,
  readSessionFromRequest,
  revokeSessionToken,
  signSessionToken,
} from "@/lib/session";
import type { SessionLoginRequest, SessionResponse } from "@/lib/smae/contracts";
import { formatRut, getStudent, normalizeRut } from "@/lib/students";

export const dynamic = "force-dynamic";

const INVALID_RUT_MESSAGE = "El RUT no es válido.";
const LOGIN_FAILED_MESSAGE = "No fue posible iniciar sesión con ese RUT.";
const NO_SESSION_MESSAGE = "Inicia sesión con tu RUT.";

export async function POST(request: Request) {
  let body: Partial<SessionLoginRequest>;
  try {
    body = (await request.json()) as Partial<SessionLoginRequest>;
  } catch {
    return errorResponse("El cuerpo de la petición no es JSON válido.", 400);
  }
  if (!body || typeof body !== "object") {
    return errorResponse("El cuerpo de la petición no es JSON válido.", 400);
  }

  const canonicalRut = normalizeRut(body.rut);
  if (!canonicalRut) {
    return errorResponse(INVALID_RUT_MESSAGE, 400);
  }

  const student = await getStudent(canonicalRut);
  if (!student || !student.active) {
    return errorResponse(LOGIN_FAILED_MESSAGE, 401);
  }

  const ttlSeconds = getSessionTtlSeconds();
  const expiresAtSeconds = Math.floor(Date.now() / 1000) + ttlSeconds;
  const token = await signSessionToken(student.rut, expiresAtSeconds);
  const responseBody: SessionResponse = {
    student: {
      rut: student.rut,
      rutDisplay: formatRut(student.rut),
      name: student.name,
    },
    expiresAt: expiresAtSeconds * 1_000,
  };

  return Response.json(responseBody, {
    status: 200,
    headers: {
      "Set-Cookie": buildSessionCookie(request, token, ttlSeconds),
    },
  });
}

export async function GET(request: Request) {
  const session = await readSessionFromRequest(request);
  if (!session) {
    return errorResponse(NO_SESSION_MESSAGE, 401);
  }
  return Response.json(session, { status: 200 });
}

export async function DELETE(request: Request) {
  await revokeSessionToken(extractSessionCookie(request));
  return Response.json(
    { ok: true },
    {
      status: 200,
      headers: {
        "Set-Cookie": buildClearSessionCookie(request),
      },
    },
  );
}
