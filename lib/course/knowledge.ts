import type { KnowledgeSettings, KnowledgeStrategy } from "@/lib/smae/contracts";

export const PART_ID_PATTERN = /^[a-z0-9-]{1,40}$/;

let currentStrategy: KnowledgeStrategy = "rag";

export function isKnowledgeStrategy(value: unknown): value is KnowledgeStrategy {
  return value === "rag" || value === "cag";
}

export function getKnowledgeStrategy(): KnowledgeStrategy {
  return currentStrategy;
}

export function getKnowledgeSettings(): KnowledgeSettings {
  return { strategy: currentStrategy };
}

export function setKnowledgeStrategy(strategy: KnowledgeStrategy): KnowledgeSettings {
  currentStrategy = strategy;
  return { strategy: currentStrategy };
}

export function resetKnowledgeForTests(): void {
  currentStrategy = "rag";
}
