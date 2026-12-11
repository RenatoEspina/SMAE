import type { KnowledgeSettings, KnowledgeStrategy } from "@/lib/smae/contracts";
import { getStoragePorts } from "@/lib/storage";

export const PART_ID_PATTERN = /^[a-z0-9-]{1,40}$/;

const KNOWLEDGE_STRATEGY_KEY = "knowledge_strategy";

export function isKnowledgeStrategy(value: unknown): value is KnowledgeStrategy {
  return value === "rag" || value === "cag";
}

export async function getKnowledgeStrategy(): Promise<KnowledgeStrategy> {
  const ports = await getStoragePorts();
  const stored = await ports.settings.get(KNOWLEDGE_STRATEGY_KEY);
  return isKnowledgeStrategy(stored) ? stored : "rag";
}

export async function getKnowledgeSettings(): Promise<KnowledgeSettings> {
  return { strategy: await getKnowledgeStrategy() };
}

export async function setKnowledgeStrategy(
  strategy: KnowledgeStrategy,
): Promise<KnowledgeSettings> {
  const ports = await getStoragePorts();
  await ports.settings.set(KNOWLEDGE_STRATEGY_KEY, strategy);
  return { strategy };
}

export async function resetKnowledgeForTests(): Promise<void> {
  const ports = await getStoragePorts();
  await ports.settings.delete(KNOWLEDGE_STRATEGY_KEY);
}
