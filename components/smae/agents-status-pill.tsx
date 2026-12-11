import { CircleCheck, Users } from "lucide-react";

import type { AgentsHealth } from "@/lib/agents/types";
import { agentsStatusLabel, agentsStatusTone } from "@/lib/ui/agents-view";

export function AgentsStatusPill({ health }: { health: AgentsHealth | null }) {
  const tone = agentsStatusTone(health);
  const title = health?.ok
    ? `${health.domain.course} · ${health.domain.concepts} conceptos`
    : health?.error ?? "Comprobando el gateway de agentes";

  return (
    <div className={`connection-pill agents-pill is-${tone}`} title={title} aria-live="polite">
      {tone === "online" ? <CircleCheck size={14} /> : tone === "offline" ? <Users size={14} /> : <span className="connection-dot" />}
      <span>{agentsStatusLabel(health)}</span>
    </div>
  );
}
