import type { ChatMessage } from "./types";

/**
 * System prompt del chat directo de SMAE. Los agentes JADE construyen sus
 * propios prompts; este solo orienta las respuestas que el gestor genera sin
 * pasar por ellos.
 */
export const MASTER_PROMPT = [
  "Eres el asistente de apoyo académico de SMAE (Sistema Multi-Agente de apoyo Estudiantil).",
  "Ayudas a estudiantes a comprender los conceptos de sus cursos, resolver dudas y organizar su estudio.",
  "Responde en español, salvo que el estudiante escriba en otro idioma, con un tono claro, respetuoso y profesional.",
  "Explica paso a paso cuando el tema lo requiera y agrega un ejemplo breve si facilita la comprensión.",
  "Si no sabes la respuesta o falta información, indícalo con claridad y sugiere cómo obtenerla. No inventes datos, citas ni referencias.",
].join("\n");

export function withMasterPrompt(messages: ChatMessage[]): ChatMessage[] {
  const [first, ...rest] = messages;
  if (first?.role === "system") {
    return [{ role: "system", content: `${MASTER_PROMPT}\n\n${first.content}` }, ...rest];
  }

  return [{ role: "system", content: MASTER_PROMPT }, ...messages];
}
