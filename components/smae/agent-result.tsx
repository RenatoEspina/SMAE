import type { ConsultaResponse } from "@/lib/agents/types";
import { ACTION_LABELS } from "@/lib/ui/agents-view";

import { ConceptMap } from "./concept-map";
import { MapekTrace } from "./mapek-trace";
import { SourcePills } from "./source-pills";

/** Everything the agents add to an answer, below the answer text itself. */
export function AgentResult({ result }: { result: ConsultaResponse }) {
  return (
    <div className="agent-result">
      <div className="agent-recommendation">
        <span className="meta-key">{ACTION_LABELS[result.action]}</span>
        {result.recommendation && (
          <p>
            <strong>{result.recommendation.name}</strong>
            {result.recommendation.reason && <span> · {result.recommendation.reason}</span>}
          </p>
        )}
      </div>
      <div className="message-sources" aria-label="Datos de la consulta">
        <span className="source-pill">consulta #{result.consultation}</span>
        {result.concept && <span className="source-pill">concepto · {result.concept.name}</span>}
        <span className="source-pill">{result.ragUsed ? "RAG · documentos consultados" : "sin RAG"}</span>
      </div>
      <ConceptMap concepts={result.concepts} currentId={result.concept?.id} />
      <SourcePills sources={result.sources} />
      <MapekTrace trace={result.trace} />
    </div>
  );
}
