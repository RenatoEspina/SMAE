import type {
  ProgressConcept,
  SessionResponse,
  StudentConsultaResponse,
  StudentHistoryMessage,
  StudentHistoryResponse,
  StudentProgressResponse,
  StudentSource,
} from "@/lib/smae/contracts";

type LinkState = ProgressConcept["linkClass"];

/** Student-facing AHA class labels defined in spec S1. */
export const STUDENT_PROGRESS_LABELS: Record<LinkState, string> = {
  bueno: "Recomendado",
  neutral: "Estudiado",
  malo: "Bloqueado",
};

/** Resolves missing prerequisite concept ids to their display names across all course parts. */
export function studentMissingPrerequisitesLabel(
  concept: ProgressConcept,
  allConcepts: ProgressConcept[],
): string {
  const names = concept.missing.map(
    (missingId) => allConcepts.find((candidate) => candidate.id === missingId)?.name ?? missingId,
  );
  return `Requiere: ${names.join(", ")}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

const VALID_LINK_STATES: readonly LinkState[] = ["bueno", "neutral", "malo"];

function parseProgressConcept(item: unknown, fallbackPartId: string): ProgressConcept | null {
  if (!isRecord(item)) return null;
  const linkClass = item.linkClass;
  if (
    typeof item.id !== "string" ||
    typeof item.name !== "string" ||
    typeof linkClass !== "string" ||
    !(VALID_LINK_STATES as readonly string[]).includes(linkClass)
  ) {
    return null;
  }

  const missing = Array.isArray(item.missing)
    ? item.missing.filter((entry): entry is string => typeof entry === "string")
    : [];

  return {
    id: item.id,
    name: item.name,
    partId: typeof item.partId === "string" ? item.partId : fallbackPartId,
    linkClass: linkClass as LinkState,
    known: item.known === true,
    missing,
  };
}

export function parseStudentProgressResponse(value: unknown): StudentProgressResponse | null {
  if (!isRecord(value) || typeof value.course !== "string" || !Array.isArray(value.parts)) {
    return null;
  }

  const parts = value.parts
    .filter(isRecord)
    .filter((part) => typeof part.id === "string" && typeof part.name === "string")
    .map((part) => {
      const partId = part.id as string;
      const concepts = Array.isArray(part.concepts)
        ? part.concepts
            .map((concept) => parseProgressConcept(concept, partId))
            .filter((concept): concept is ProgressConcept => concept !== null)
        : [];
      return {
        id: partId,
        name: part.name as string,
        concepts,
      };
    });

  const allConcepts = parts.flatMap((part) => part.concepts);
  const known = typeof value.known === "number"
    ? value.known
    : allConcepts.filter((concept) => concept.known).length;
  const total = typeof value.total === "number" ? value.total : allConcepts.length;

  return {
    course: value.course,
    parts,
    known,
    total,
  };
}

export function parseSessionResponse(value: unknown): SessionResponse | null {
  if (!isRecord(value) || !isRecord(value.student)) return null;
  const { rut, rutDisplay, name } = value.student;
  if (typeof rut !== "string" || typeof name !== "string") return null;

  return {
    student: {
      rut,
      rutDisplay: typeof rutDisplay === "string" && rutDisplay ? rutDisplay : rut,
      name,
    },
    expiresAt: typeof value.expiresAt === "number" ? value.expiresAt : 0,
  };
}

function parseStudentSource(item: unknown): StudentSource | null {
  if (!isRecord(item)) return null;
  if (typeof item.documentName !== "string" || typeof item.page !== "number") return null;
  return {
    documentName: item.documentName,
    page: item.page,
    ...(typeof item.pageEnd === "number" ? { pageEnd: item.pageEnd } : {}),
    snippet: typeof item.snippet === "string" ? item.snippet : "",
  };
}

export function parseStudentConsultaResponse(value: unknown): StudentConsultaResponse | null {
  if (!isRecord(value) || typeof value.answer !== "string") return null;
  const progress = parseStudentProgressResponse(value.progress);
  if (!progress) return null;

  const concept = isRecord(value.concept) &&
    typeof value.concept.id === "string" &&
    typeof value.concept.name === "string"
    ? {
        id: value.concept.id,
        name: value.concept.name,
        partId: typeof value.concept.partId === "string" ? value.concept.partId : null,
      }
    : null;

  const recommendation = isRecord(value.recommendation) &&
    typeof value.recommendation.conceptId === "string" &&
    typeof value.recommendation.name === "string"
    ? {
        conceptId: value.recommendation.conceptId,
        name: value.recommendation.name,
        reason: typeof value.recommendation.reason === "string" ? value.recommendation.reason : "",
      }
    : null;

  const sources = Array.isArray(value.sources)
    ? value.sources
        .map(parseStudentSource)
        .filter((source): source is StudentSource => source !== null)
    : [];

  return {
    answer: value.answer,
    concept,
    recommendation,
    sources,
    progress,
  };
}

export function parseStudentHistoryResponse(value: unknown): StudentHistoryResponse | null {
  if (!isRecord(value) || !Array.isArray(value.messages)) return null;
  const messages: StudentHistoryMessage[] = [];
  for (const item of value.messages) {
    if (!isRecord(item) || typeof item.content !== "string") continue;
    const role = item.role === "assistant" ? "assistant" : item.role === "user" ? "user" : null;
    if (!role) continue;
    const concept =
      isRecord(item.concept) &&
      typeof item.concept.id === "string" &&
      typeof item.concept.name === "string"
        ? {
            id: item.concept.id,
            name: item.concept.name,
            partId: typeof item.concept.partId === "string" ? item.concept.partId : null,
          }
        : null;
    const recommendation =
      isRecord(item.recommendation) &&
      typeof item.recommendation.conceptId === "string" &&
      typeof item.recommendation.name === "string"
        ? {
            conceptId: item.recommendation.conceptId,
            name: item.recommendation.name,
            reason: typeof item.recommendation.reason === "string" ? item.recommendation.reason : "",
          }
        : null;
    const sources = Array.isArray(item.sources)
      ? item.sources
          .map(parseStudentSource)
          .filter((source): source is StudentSource => source !== null)
      : [];

    messages.push({
      role,
      content: item.content,
      answer: typeof item.answer === "string" ? item.answer : item.content,
      concept,
      recommendation,
      sources,
      createdAt: typeof item.createdAt === "number" ? item.createdAt : 0,
    });
  }
  return { messages };
}
