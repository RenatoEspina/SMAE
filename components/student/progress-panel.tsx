import type { ProgressConcept, StudentProgressResponse } from "@/lib/smae/contracts";
import { STUDENT_PROGRESS_LABELS, studentMissingPrerequisitesLabel } from "@/lib/ui/student-view";

export interface StudentProgressPanelProps {
  progress: StudentProgressResponse | null;
  /** Shown instead of the loading text when the progress could not be loaded. */
  error?: string;
  disabled?: boolean;
  onSelectConcept?: (conceptName: string) => void;
}

export function StudentProgressPanel({
  progress,
  error = "",
  disabled = false,
  onSelectConcept,
}: StudentProgressPanelProps) {
  if (!progress) {
    return (
      <aside className="student-progress-panel" aria-label="Tu progreso">
        <div className="student-progress-header">
          <h2>Tu progreso</h2>
        </div>
        {error ? (
          <p className="student-progress-empty" role="status">{error}</p>
        ) : (
          <p className="student-progress-empty">Cargando el estado de avance del curso…</p>
        )}
      </aside>
    );
  }

  const allConcepts: ProgressConcept[] = progress.parts.flatMap(
    (part): ProgressConcept[] => part.concepts,
  );

  return (
    <aside className="student-progress-panel" aria-label="Tu progreso">
      <div className="student-progress-header">
        <div>
          <p className="bridge-eyebrow">ESTADO DE AVANCE</p>
          <h2>Tu progreso</h2>
        </div>
        <span className="student-progress-summary">
          {progress.known}/{progress.total} temas vistos
        </span>
      </div>

      <p className="student-progress-course">{progress.course}</p>

      <div className="student-progress-parts">
        {progress.parts.map((part) => {
          const partConcepts: ProgressConcept[] = part.concepts;
          return (
            <section className="student-progress-part" key={part.id}>
              <h3 className="student-progress-part-title">{part.name}</h3>
              <ul className="student-progress-list">
                {partConcepts.map((concept) => (
                  <li
                    className={`student-progress-item is-${concept.linkClass}`}
                    key={concept.id}
                  >
                    {concept.linkClass === "bueno" ? (
                      <button
                        type="button"
                        className="student-progress-item-row student-progress-concept-button"
                        disabled={disabled}
                        onClick={() => onSelectConcept?.(concept.name)}
                      >
                        <span className="concept-dot" aria-hidden="true" />
                        <span className="student-progress-concept-name">{concept.name}</span>
                        <span className="student-progress-badge">
                          {STUDENT_PROGRESS_LABELS[concept.linkClass]}
                        </span>
                      </button>
                    ) : (
                      <div className="student-progress-item-row">
                        <span className="concept-dot" aria-hidden="true" />
                        <span className="student-progress-concept-name">{concept.name}</span>
                        <span className="student-progress-badge">
                          {STUDENT_PROGRESS_LABELS[concept.linkClass]}
                        </span>
                      </div>
                    )}
                    {concept.linkClass === "malo" && concept.missing.length > 0 && (
                      <p className="student-progress-missing">
                        {studentMissingPrerequisitesLabel(concept, allConcepts)}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </aside>
  );
}
