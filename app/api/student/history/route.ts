import { errorResponse } from "@/lib/http/request";
import { readSessionFromRequest } from "@/lib/session";
import type { StudentHistoryResponse } from "@/lib/smae/contracts";
import { getStoragePorts } from "@/lib/storage";

export const dynamic = "force-dynamic";

const NO_SESSION_MESSAGE = "Inicia sesión con tu RUT.";

export async function GET(request: Request) {
  const session = await readSessionFromRequest(request);
  if (!session) {
    return errorResponse(NO_SESSION_MESSAGE, 401);
  }

  const ports = await getStoragePorts();
  const messages = await ports.chatHistory.list(session.student.rut);
  const body: StudentHistoryResponse = { messages };
  return Response.json(body, { status: 200 });
}

export async function DELETE(request: Request) {
  const session = await readSessionFromRequest(request);
  if (!session) {
    return errorResponse(NO_SESSION_MESSAGE, 401);
  }

  const ports = await getStoragePorts();
  await ports.chatHistory.clear(session.student.rut);
  return Response.json({ ok: true }, { status: 200 });
}
