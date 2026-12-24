import type { ConceptLink } from "@/lib/agents/types";
import { LINK_CLASS_LABELS, missingPrerequisitesLabel } from "@/lib/ui/agents-view";

/**
 * AHA link annotation of the course concepts for this student: blue for
 * recommended, purple for already studied and black for not recommended yet.
 */
export function ConceptMap({ concepts, currentId }: { concepts: ConceptLink[]; currentId?: string }) {
  if (concepts.length === 0) return null;

  return (
    <ul className="concept-map" aria-label="Mapa de conceptos (AHA)">
      {concepts.map((concept) => (
        <li
          className={`concept-link is-${concept.linkClass}${concept.id === currentId ? " is-current" : ""}`}
          key={concept.id}
        >
          <span className="concept-dot" aria-hidden="true" />
          <span className="concept-name">{concept.name}</span>
          <span className="concept-class">{LINK_CLASS_LABELS[concept.linkClass]}</span>
          {concept.linkClass === "malo" && concept.missing.length > 0 && (
            <span className="concept-missing">{missingPrerequisitesLabel(concept, concepts)}</span>
          )}
        </li>
      ))}
    </ul>
  );
}
