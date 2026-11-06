import { FileText } from "lucide-react";

import type { KnowledgeSource } from "@/lib/documents";

/** Document citations shared by the direct chat and the agents answers. */
export function SourcePills({ sources }: { sources: KnowledgeSource[] }) {
  if (sources.length === 0) return null;

  const unique = [...new Map(sources.map((source) => [`${source.documentId}-${source.chunkId}`, source])).values()];
  return (
    <div className="message-sources" aria-label="Fuentes consultadas">
      {unique.map((source) => (
        <span className="source-pill" key={`${source.documentId}-${source.chunkId}`}>
          <FileText size={12} /> {source.documentName} · p. {source.page}{source.pageEnd && source.pageEnd > source.page ? `-${source.pageEnd}` : ""}
        </span>
      ))}
    </div>
  );
}
