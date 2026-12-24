import { getStoragePorts, onSimulatedRestart } from "@/lib/storage";
import { getDocumentConfig } from "./config";
import type { DocumentSummary, IndexedDocument, KnowledgeSource } from "./types";

type CagCacheEntry = {
  text: string;
  sources: KnowledgeSource[];
  truncated: boolean;
};

const cagContextCache = new Map<string, CagCacheEntry>();

onSimulatedRestart(() => {
  cagContextCache.clear();
});

function cacheKey(workspaceId: string, documents: IndexedDocument[]): string {
  const documentSignature = documents.map((document) => `${document.id}:${document.createdAt}`).join(",");
  return `${workspaceId}:${documentSignature}:complete`;
}

export async function listDocuments(workspaceId: string): Promise<DocumentSummary[]> {
  const ports = await getStoragePorts();
  return ports.documents.listSummaries(workspaceId);
}

export async function listDocumentIdsByPart(workspaceId: string, partId: string): Promise<string[]> {
  const ports = await getStoragePorts();
  return ports.documents.listIdsByPart(workspaceId, partId);
}

export async function addDocument(
  workspaceId: string,
  document: IndexedDocument,
): Promise<DocumentSummary> {
  const config = getDocumentConfig();
  const ports = await getStoragePorts();
  const { summary, evictedWorkspaces } = await ports.documents.putDocument(
    workspaceId,
    document,
    {
      maxDocuments: config.maxDocuments,
      maxWorkspaces: config.maxWorkspaces,
    },
  );
  for (const evicted of evictedWorkspaces) {
    clearCagCache(evicted);
  }
  clearCagCache(workspaceId);
  return summary;
}

export async function removeDocument(
  workspaceId: string,
  documentId: string,
): Promise<boolean> {
  const ports = await getStoragePorts();
  const removed = await ports.documents.removeDocument(workspaceId, documentId);
  if (removed) clearCagCache(workspaceId);
  return removed;
}

export async function getDocuments(
  workspaceId: string,
  ids?: string[],
): Promise<IndexedDocument[]> {
  const ports = await getStoragePorts();
  return ports.documents.getDocuments(workspaceId, ids);
}

export function getCachedCagContext(
  workspaceId: string,
  documents: IndexedDocument[],
): CagCacheEntry | undefined {
  return cagContextCache.get(cacheKey(workspaceId, documents));
}

export function setCachedCagContext(
  workspaceId: string,
  documents: IndexedDocument[],
  value: CagCacheEntry,
): void {
  cagContextCache.set(cacheKey(workspaceId, documents), value);
}

export function clearCagCache(workspaceId: string): void {
  for (const key of cagContextCache.keys()) {
    if (key.startsWith(`${workspaceId}:`)) cagContextCache.delete(key);
  }
}
