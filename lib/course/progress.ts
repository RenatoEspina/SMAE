import type { ConceptLink } from "@/lib/agents/types";
import type {
  CourseDomain,
  CoursePart,
  ProgressConcept,
  StudentProgressResponse,
} from "@/lib/smae/contracts";

const DEFAULT_PART_NAMES: Readonly<Record<string, string>> = {
  "unidad-1": "Unidad 1: Introducción",
  "unidad-2": "Unidad 2: Clases",
  "unidad-3": "Unidad 3: Relaciones",
  "unidad-4": "Unidad 4: Interfaces gráficas",
  "unidad-5": "Unidad 5: Principios de diseño OO",
  "unidad-6": "Unidad 6: Patrones de diseño",
};

/**
 * Combines the course parts from `/dominio` with the student's concept
 * classification to build `StudentProgressResponse`.
 */
export function buildStudentProgress(
  domain: CourseDomain,
  concepts: ReadonlyArray<ConceptLink | ProgressConcept>,
): StudentProgressResponse {
  const byId = new Map(concepts.map((concept) => [concept.id, concept]));
  let known = 0;
  let total = 0;

  const parts = domain.parts.map((part) => {
    const partConcepts: ProgressConcept[] = part.concepts.map((conceptDef) => {
      const current = byId.get(conceptDef.id);
      const isKnown = current?.known === true;
      total += 1;
      if (isKnown) known += 1;
      return {
        id: conceptDef.id,
        name: current?.name ?? conceptDef.name,
        partId: current?.partId ?? part.id,
        linkClass: current?.linkClass ?? "malo",
        known: isKnown,
        missing: current?.missing ? [...current.missing] : [],
      };
    });

    return {
      id: part.id,
      name: part.name,
      concepts: partConcepts,
    };
  });

  return {
    course: domain.course,
    parts,
    known,
    total,
  };
}

/**
 * Synthesizes a fallback `CourseDomain` from `concepts[]` when `/dominio` is
 * not reachable after `/consultas` already succeeded.
 */
export function fallbackDomainFromConcepts(
  concepts: ReadonlyArray<ConceptLink | ProgressConcept>,
): CourseDomain {
  const partMap = new Map<string, CoursePart>();
  for (const concept of concepts) {
    const partId = concept.partId ?? "unidad-1";
    let part = partMap.get(partId);
    if (!part) {
      part = {
        id: partId,
        name: DEFAULT_PART_NAMES[partId] ?? partId,
        concepts: [],
      };
      partMap.set(partId, part);
    }
    part.concepts.push({ id: concept.id, name: concept.name });
  }
  return {
    course: "ICI 2241 Programación Avanzada",
    parts: [...partMap.values()],
  };
}

export function resolveConceptPartId(
  conceptId: string,
  domain: CourseDomain,
  concepts: ReadonlyArray<ConceptLink | ProgressConcept>,
): string | null {
  const fromConcepts = concepts.find((item) => item.id === conceptId)?.partId;
  if (fromConcepts) return fromConcepts;
  for (const part of domain.parts) {
    if (part.concepts.some((item) => item.id === conceptId)) return part.id;
  }
  return null;
}
