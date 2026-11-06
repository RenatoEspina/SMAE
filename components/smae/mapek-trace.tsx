import { groupTraceByAgent } from "@/lib/agents/parse";
import type { AgentTraceStep } from "@/lib/agents/types";
import { PHASE_LABELS } from "@/lib/ui/agents-view";

/** Collapsible MAPE-K trace (monitor, analyze, plan, execute) grouped by agent. */
export function MapekTrace({ trace }: { trace: AgentTraceStep[] }) {
  if (trace.length === 0) return null;

  return (
    <details className="mapek-trace">
      <summary>Traza MAPE-K · {trace.length} {trace.length === 1 ? "paso" : "pasos"}</summary>
      {groupTraceByAgent(trace).map((group) => (
        <section className="mapek-agent" key={group.agent}>
          <h4>{group.agent}</h4>
          <ol>
            {group.steps.map((step, index) => (
              <li key={`${step.phase}-${index}`}>
                <span className={`mapek-phase is-${step.phase}`}>{PHASE_LABELS[step.phase]}</span>
                <span className="mapek-text">{step.text}</span>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </details>
  );
}
