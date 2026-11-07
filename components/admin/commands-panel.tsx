import { Check, Copy, Terminal } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";

export interface OperatingCommand {
  command: string;
  description: string;
}

export const OPERATING_COMMANDS: readonly OperatingCommand[] = [
  {
    command: "./comandos.fish vllm",
    description: "Inicia los contenedores de vLLM y Ollama (embeddings) y verifica su salud.",
  },
  {
    command: "./comandos.fish agentes",
    description: "Compila e inicia la plataforma JADE y la pasarela HTTP de los 3 agentes en segundo plano.",
  },
  {
    command: "./comandos.fish agentes-stop",
    description: "Detiene el proceso en segundo plano de los agentes JADE.",
  },
  {
    command: "./comandos.fish agentes-status",
    description: "Muestra el estado actual del proceso y del endpoint /health de los agentes.",
  },
  {
    command: "./comandos.fish status",
    description: "Consulta el estado general de vLLM, Ollama y los agentes.",
  },
  {
    command: "./comandos.fish stop",
    description: "Detiene los contenedores de inferencia y los servicios locales.",
  },
];

export function AdminCommandsPanel() {
  const [copiedCommand, setCopiedCommand] = useState<string | null>(null);

  async function copyCommand(command: string) {
    try {
      await navigator.clipboard.writeText(command);
      setCopiedCommand(command);
      setTimeout(() => {
        setCopiedCommand((current) => (current === command ? null : current));
      }, 2000);
    } catch {
      // Clipboard API may be unavailable in non-secure contexts.
    }
  }

  return (
    <section className="admin-section" aria-label="Comandos operativos">
      <div className="admin-section-header">
        <div>
          <p className="bridge-eyebrow">OPERACIÓN POR TERMINAL</p>
          <h2>Comandos del sistema</h2>
        </div>
      </div>

      <p className="admin-commands-note">
        Nota: el gestor web se ejecuta en workerd y no puede iniciar ni detener procesos del sistema anfitrión. Ejecuta estos comandos directamente en tu terminal.
      </p>

      <ul className="admin-commands-list">
        {OPERATING_COMMANDS.map((item) => {
          const isCopied = copiedCommand === item.command;
          return (
            <li className="admin-command-row" key={item.command}>
              <div className="admin-command-info">
                <code className="admin-command-code">
                  <Terminal size={13} />
                  <span>{item.command}</span>
                </code>
                <span className="admin-command-desc">{item.description}</span>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void copyCommand(item.command)}
                aria-label={`Copiar ${item.command}`}
              >
                {isCopied ? <Check size={14} /> : <Copy size={14} />}
                <span>{isCopied ? "Copiado" : "Copiar"}</span>
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
