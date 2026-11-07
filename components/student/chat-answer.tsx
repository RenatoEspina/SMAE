import { BookOpen, FileText } from "lucide-react";

import type { StudentConsultaResponse, StudentSource } from "@/lib/smae/contracts";

export interface StudentChatAnswerProps {
  answer: string;
  concept: StudentConsultaResponse["concept"];
  recommendation: StudentConsultaResponse["recommendation"];
  sources: StudentSource[];
}

export function StudentChatAnswer({
  answer,
  concept,
  recommendation,
  sources,
}: StudentChatAnswerProps) {
  const uniqueSources = [
    ...new Map(
      sources.map((source) => [
        `${source.documentName}-${source.page}-${source.pageEnd ?? source.page}`,
        source,
      ]),
    ).values(),
  ];

  return (
    <div className="student-answer">
      <p className="message-content">{answer}</p>

      {concept && (
        <div className="message-sources" aria-label="Tema de la consulta">
          <span className="source-pill">Tema: {concept.name}</span>
        </div>
      )}

      {recommendation && (
        <div className="student-recommendation" aria-label="Recomendación de estudio">
          <div className="student-recommendation-header">
            <BookOpen size={15} />
            <span>Te recomendamos estudiar: {recommendation.name}</span>
          </div>
          {recommendation.reason && (
            <p className="student-recommendation-reason">{recommendation.reason}</p>
          )}
        </div>
      )}

      {uniqueSources.length > 0 && (
        <div className="message-sources" aria-label="Fuentes del curso">
          {uniqueSources.map((source) => (
            <span
              className="source-pill"
              key={`${source.documentName}-${source.page}-${source.pageEnd ?? source.page}`}
            >
              <FileText size={12} /> {source.documentName} · p. {source.page}
              {source.pageEnd && source.pageEnd > source.page ? `-${source.pageEnd}` : ""}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
