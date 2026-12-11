import { CircleAlert, FileText, FileUp, LoaderCircle, RefreshCw, Trash2 } from "lucide-react";
import type { FormEvent } from "react";

import { Button } from "@/components/ui/button";
import type {
  AdminCourseResponse,
  CourseDocument,
  KnowledgeStrategy,
} from "@/lib/smae/contracts";
import { KNOWLEDGE_STRATEGY_DESCRIPTIONS } from "@/lib/ui/knowledge-status";

export interface CourseContentsPanelProps {
  course: AdminCourseResponse | null;
  documents: CourseDocument[];
  selectedPartId: string;
  uploading: boolean;
  deletingId: string | null;
  strategy: KnowledgeStrategy;
  savingStrategy: boolean;
  error: string;
  loadError?: string;
  onRetry?: () => void;
  onPartChange: (partId: string) => void;
  onUpload: (event: FormEvent<HTMLFormElement>) => void;
  onDeleteDocument: (documentId: string) => void;
  onStrategyChange: (strategy: KnowledgeStrategy) => void;
}

export function CourseContentsPanel({
  course,
  documents,
  selectedPartId,
  uploading,
  deletingId,
  strategy,
  savingStrategy,
  error,
  loadError = "",
  onRetry,
  onPartChange,
  onUpload,
  onDeleteDocument,
  onStrategyChange,
}: CourseContentsPanelProps) {
  const parts = course?.parts ?? [];

  return (
    <section className="admin-section" aria-label="Contenidos del curso">
      <div className="admin-section-header">
        <div>
          <p className="bridge-eyebrow">BIBLIOTECA DEL CURSO Y RECUPERACIÓN</p>
          <h2>Contenidos del curso</h2>
        </div>
        {course && <span className="student-progress-summary">{course.course}</span>}
      </div>

      {loadError && (
        <div className="error-banner" role="alert">
          <CircleAlert size={16} />
          <span>{loadError}</span>
          {onRetry && (
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
              <RefreshCw size={13} />
              <span>Reintentar</span>
            </Button>
          )}
        </div>
      )}

      <div className="admin-knowledge-strategy-box" aria-label="Estrategia de conocimiento">
        <h3>Estrategia de recuperación documental</h3>
        <div className="admin-strategy-options">
          {(["rag", "cag"] as const).map((option) => {
            const active = strategy === option;
            return (
              <div
                className={`admin-strategy-card ${active ? "is-selected" : ""}`}
                key={option}
              >
                <div className="admin-strategy-card-top">
                  <strong>{option.toUpperCase()}</strong>
                  <Button
                    type="button"
                    variant={active ? "default" : "outline"}
                    size="sm"
                    disabled={savingStrategy}
                    onClick={() => onStrategyChange(option)}
                  >
                    {active ? "Estrategia activa" : `Usar ${option.toUpperCase()}`}
                  </Button>
                </div>
                <p>{KNOWLEDGE_STRATEGY_DESCRIPTIONS[option]}</p>
              </div>
            );
          })}
        </div>
      </div>

      <form className="admin-upload-form" onSubmit={onUpload}>
        <h3>Subir documento PDF a una parte del curso</h3>
        <div className="admin-upload-controls">
          <div className="admin-field">
            <label htmlFor="course-part-select">Parte del curso</label>
            <select
              id="course-part-select"
              name="partId"
              value={selectedPartId}
              onChange={(event) => onPartChange(event.target.value)}
              disabled={uploading || parts.length === 0}
              className="admin-native-select"
            >
              {parts.map((part) => (
                <option value={part.id} key={part.id}>
                  {part.name}
                </option>
              ))}
            </select>
          </div>

          <div className="admin-field">
            <label htmlFor="course-pdf-file">Archivo PDF</label>
            <input
              id="course-pdf-file"
              name="file"
              type="file"
              accept="application/pdf,.pdf"
              disabled={uploading}
              className="admin-file-input"
            />
          </div>

          <Button type="submit" disabled={uploading || parts.length === 0}>
            {uploading ? <LoaderCircle className="spin" size={15} /> : <FileUp size={15} />}
            <span>{uploading ? "Subiendo…" : "Subir PDF"}</span>
          </Button>
        </div>
      </form>

      {error && (
        <div className="error-banner" role="alert">
          <CircleAlert size={16} />
          <span>{error}</span>
        </div>
      )}

      {!loadError && (
        <div className="admin-course-parts-grid">
          {parts.map((part) => {
            const partDocuments = documents.filter((doc) => doc.partId === part.id);
            return (
              <article className="admin-course-part-card" key={part.id}>
                <div className="admin-course-part-header">
                  <div>
                    <h4>{part.name}</h4>
                    <p className="admin-status-meta">
                      ID: <code>{part.id}</code> · {part.documents} documento(s)
                    </p>
                  </div>
                </div>

                <div className="admin-part-concepts">
                  <span className="meta-key">CONCEPTOS</span>
                  <div className="admin-concept-badges">
                    {part.concepts.map((concept) => (
                      <span className="source-pill" key={concept.id}>
                        {concept.name}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="admin-part-documents">
                  <span className="meta-key">DOCUMENTOS ({partDocuments.length})</span>
                  {partDocuments.length === 0 ? (
                    <p className="knowledge-empty">Sin documentos cargados en esta parte.</p>
                  ) : (
                    <ul className="admin-document-list">
                      {partDocuments.map((doc) => (
                        <li className="admin-document-item" key={doc.id}>
                          <div className="admin-document-meta">
                            <FileText size={14} />
                            <span className="document-name">{doc.name}</span>
                            <span className="document-pages">
                              {doc.pages} pág. · {doc.chunks} frag.
                            </span>
                          </div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={deletingId === doc.id}
                            onClick={() => onDeleteDocument(doc.id)}
                            aria-label={`Eliminar ${doc.name}`}
                          >
                            <Trash2 size={14} />
                            <span>Eliminar</span>
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
