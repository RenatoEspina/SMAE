"use client";

import { BookOpen, FileText } from "lucide-react";
import { useState, type KeyboardEvent } from "react";

import { StudentMarkdownContent } from "@/components/student/markdown-content";
import type { StudentConsultaResponse, StudentSource } from "@/lib/smae/contracts";

export interface StudentChatAnswerProps {
  answer: string;
  concept: StudentConsultaResponse["concept"];
  recommendation: StudentConsultaResponse["recommendation"];
  sources: StudentSource[];
  disabled?: boolean;
  onAskTopic?: (topicName: string) => void;
  initialExpandedSources?: ReadonlyArray<string>;
}

export function toggleExpandedSource(
  current: ReadonlyArray<string>,
  sourceKey: string,
): string[] {
  return current.includes(sourceKey)
    ? current.filter((item) => item !== sourceKey)
    : [...current, sourceKey];
}

export function StudentChatAnswer({
  answer,
  concept,
  recommendation,
  sources,
  disabled = false,
  onAskTopic,
  initialExpandedSources = [],
}: StudentChatAnswerProps) {
  const [expandedSources, setExpandedSources] = useState<string[]>([
    ...initialExpandedSources,
  ]);

  const uniqueSources = [
    ...new Map(
      sources.map((source) => [
        `${source.documentName}-${source.page}-${source.pageEnd ?? source.page}`,
        source,
      ]),
    ).values(),
  ];

  function handleToggleSource(sourceKey: string) {
    setExpandedSources((current) => toggleExpandedSource(current, sourceKey));
  }

  function handleSourceKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    sourceKey: string,
  ) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      handleToggleSource(sourceKey);
    }
  }

  return (
    <div className="student-answer">
      <StudentMarkdownContent content={answer} />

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
          <div className="student-recommendation-actions">
            <button
              type="button"
              className="student-recommendation-button"
              disabled={disabled}
              onClick={() => onAskTopic?.(recommendation.name)}
            >
              Preguntar sobre este tema
            </button>
          </div>
        </div>
      )}

      {uniqueSources.length > 0 && (
        <div className="message-sources" aria-label="Fuentes del curso">
          {uniqueSources.map((source) => {
            const sourceKey = `${source.documentName}-${source.page}-${source.pageEnd ?? source.page}`;
            const isExpanded = expandedSources.includes(sourceKey);
            return (
              <div className="source-item" key={sourceKey}>
                <button
                  type="button"
                  className="source-pill"
                  aria-expanded={isExpanded}
                  onClick={() => handleToggleSource(sourceKey)}
                  onKeyDown={(event) => handleSourceKeyDown(event, sourceKey)}
                >
                  <FileText size={12} /> {source.documentName} · p. {source.page}
                  {source.pageEnd && source.pageEnd > source.page ? `-${source.pageEnd}` : ""}
                </button>
                {isExpanded && source.snippet && (
                  <p className="source-snippet">{source.snippet}</p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
