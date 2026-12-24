import { errorResponse, isAuthorized } from "@/lib/http/request";
import type {
  StudentImportRequest,
  StudentImportResponse,
  StudentImportSkippedRow,
} from "@/lib/smae/contracts";
import { createStudent, StudentStoreError } from "@/lib/students";

export const dynamic = "force-dynamic";

const UNAUTHORIZED_MESSAGE = "Se requiere una clave de acceso.";
const MAX_IMPORT_ROWS = 500;

function unquoteCsvCell(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/""/g, '"').trim();
  }
  return trimmed;
}

function splitCsvLine(line: string, delimiter: "," | ";"): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
        current += ch;
      }
      continue;
    }
    if (ch === delimiter && !inQuotes) {
      cells.push(unquoteCsvCell(current));
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(unquoteCsvCell(current));
  return cells;
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) {
    return errorResponse(UNAUTHORIZED_MESSAGE, 401);
  }

  let body: Partial<StudentImportRequest>;
  try {
    body = (await request.json()) as Partial<StudentImportRequest>;
  } catch {
    return errorResponse("El cuerpo de la petición no es JSON válido.", 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.csv !== "string" || !body.csv.trim()) {
    return errorResponse("Envía un campo csv con contenido válido.", 400);
  }

  const normalized = body.csv.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const rawLines = normalized.split("\n");
  const nonEmptyLines: Array<{ line: number; text: string }> = [];

  for (let idx = 0; idx < rawLines.length; idx += 1) {
    const text = rawLines[idx] ?? "";
    if (text.trim().length > 0) {
      nonEmptyLines.push({ line: idx + 1, text });
    }
  }

  if (nonEmptyLines.length === 0) {
    return errorResponse("El archivo CSV está vacío.", 400);
  }

  const headerEntry = nonEmptyLines[0]!;
  const delimiter: "," | ";" = headerEntry.text.includes(";") ? ";" : ",";
  const headerCols = splitCsvLine(headerEntry.text, delimiter).map((col) => col.toLowerCase());

  const validHeader =
    (headerCols.length === 2 && headerCols[0] === "rut" && headerCols[1] === "nombre") ||
    (headerCols.length === 3 &&
      headerCols[0] === "rut" &&
      headerCols[1] === "nombre" &&
      headerCols[2] === "correo");

  if (!validHeader) {
    return errorResponse("El encabezado del CSV debe ser rut,nombre,correo.", 400);
  }

  const dataRows = nonEmptyLines.slice(1);
  if (dataRows.length > MAX_IMPORT_ROWS) {
    return errorResponse(`El archivo CSV no puede superar las ${MAX_IMPORT_ROWS} filas.`, 400);
  }

  let created = 0;
  const skipped: StudentImportSkippedRow[] = [];

  for (const row of dataRows) {
    const cols = splitCsvLine(row.text, delimiter);
    const rawRut = (cols[0] ?? "").trim();
    const rawName = (cols[1] ?? "").trim();
    const rawEmail = (cols[2] ?? "").trim();

    try {
      await createStudent({
        rut: rawRut,
        name: rawName,
        email: rawEmail ? rawEmail : null,
        active: true,
      });
      created += 1;
    } catch (error) {
      const reason =
        error instanceof StudentStoreError
          ? error.message
          : "No fue posible registrar esta fila.";
      skipped.push({
        line: row.line,
        rut: rawRut,
        reason,
      });
    }
  }

  const response: StudentImportResponse = { created, skipped };
  return Response.json(response, { status: 200 });
}
