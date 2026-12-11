import { AgentsGatewayError, getDomain } from "@/lib/agents/client";
import { PART_ID_PATTERN } from "@/lib/course";
import { getEmbeddingConfig } from "@/lib/embeddings";
import {
  addDocument,
  getDocumentConfig,
  indexPdf,
  listDocuments,
  type DocumentSummary,
} from "@/lib/documents";
import { errorResponse, isAuthorized } from "@/lib/http/request";
import {
  COURSE_WORKSPACE_ID,
  type CourseDocument,
  type CourseDocumentListResponse,
} from "@/lib/smae/contracts";

export const dynamic = "force-dynamic";

const PART_VALIDATION_UNAVAILABLE_MESSAGE =
  "No fue posible validar la parte del curso: los agentes no están disponibles.";

function toCourseDocument(summary: DocumentSummary): CourseDocument {
  return {
    id: summary.id,
    name: summary.name,
    partId: summary.partId ?? "",
    pages: summary.pages,
    chunks: summary.chunks,
    characters: summary.characters,
    embeddingModel: summary.embeddingModel ?? null,
    createdAt: summary.createdAt,
  };
}

export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    return errorResponse("Se requiere una clave de acceso.", 401);
  }

  const summaries = await listDocuments(COURSE_WORKSPACE_ID);
  const responseBody: CourseDocumentListResponse = {
    documents: summaries.map(toCourseDocument),
    embeddingsEnabled: getEmbeddingConfig().enabled,
  };
  return Response.json(responseBody, { status: 200 });
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) {
    return errorResponse("Se requiere una clave de acceso.", 401);
  }

  const documentConfig = getDocumentConfig();
  if ((await listDocuments(COURSE_WORKSPACE_ID)).length >= documentConfig.maxDocuments) {
    return errorResponse(
      `Este espacio ya contiene el máximo de ${documentConfig.maxDocuments} documentos.`,
      409,
    );
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return errorResponse("La carga debe utilizar un formulario multipart/form-data.", 400);
  }

  const rawPartId = form.get("partId");
  const partId = typeof rawPartId === "string" ? rawPartId.trim() : "";
  if (!partId || !PART_ID_PATTERN.test(partId)) {
    return errorResponse("Selecciona una parte válida del curso.", 400);
  }

  const value = form.get("file");
  if (!(value instanceof File)) {
    return errorResponse("Selecciona un archivo PDF.", 400);
  }

  const isPdf = value.type === "application/pdf" || value.name.toLocaleLowerCase().endsWith(".pdf");
  if (!isPdf) return errorResponse("Solo se admiten archivos PDF.", 415);
  if (value.size === 0) return errorResponse("El archivo PDF está vacío.", 400);
  if (value.size > documentConfig.maxPdfBytes) {
    return errorResponse(`El PDF supera el límite de ${Math.round(documentConfig.maxPdfBytes / 1024 / 1024)} MB.`, 413);
  }

  let domainParts: ReadonlyArray<{ id: string }>;
  try {
    const domain = await getDomain();
    domainParts = domain.parts;
  } catch (error) {
    if (error instanceof AgentsGatewayError && error.status === 504) {
      return errorResponse(PART_VALIDATION_UNAVAILABLE_MESSAGE, 503);
    }
    return errorResponse(PART_VALIDATION_UNAVAILABLE_MESSAGE, 503);
  }

  if (!domainParts.some((part) => part.id === partId)) {
    return errorResponse("La parte del curso indicada no existe en el dominio activo.", 400);
  }

  try {
    const indexed = await indexPdf(new Uint8Array(await value.arrayBuffer()), value.name, value.size);
    const summary = await addDocument(COURSE_WORKSPACE_ID, { ...indexed, partId });
    const courseDocument = toCourseDocument(summary);
    return Response.json({ ...courseDocument, document: courseDocument }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "No fue posible procesar el PDF.";
    console.error("[llm-bridge] PDF indexing failed", error);
    const status = /máximo de .*documentos/i.test(message)
      ? 409
      : /supera el límite/i.test(message)
        ? 413
        : 422;
    return errorResponse(message, status);
  }
}
