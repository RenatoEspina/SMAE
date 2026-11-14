import type { DocumentSummary, IndexedDocument } from "@/lib/documents/types";
import {
  DEFAULT_MAX_CHAT_MESSAGES,
  type ChatHistoryStoragePort,
  type DocumentsStoragePort,
  type SessionsStoragePort,
  type SettingsStoragePort,
  type StoragePorts,
  type StoredChatMessage,
  type StoredSession,
  type StoredStudent,
  type StudentsStoragePort,
} from "./types";

function cloneStudent(student: StoredStudent): StoredStudent {
  return { ...student };
}

function cloneDocument(document: IndexedDocument): IndexedDocument {
  return {
    ...document,
    chunks: document.chunks.map((chunk) => ({
      ...chunk,
      ...(chunk.embedding ? { embedding: [...chunk.embedding] } : {}),
    })),
  };
}

export function summaryForDocument(document: IndexedDocument): DocumentSummary {
  return {
    id: document.id,
    name: document.name,
    ...(document.partId ? { partId: document.partId } : {}),
    sizeBytes: document.sizeBytes,
    pages: document.pages,
    characters: document.characters,
    chunks: document.chunks.length,
    createdAt: document.createdAt,
    ...(document.embeddingProvider ? { embeddingProvider: document.embeddingProvider } : {}),
    ...(document.embeddingModel ? { embeddingModel: document.embeddingModel } : {}),
    ...(document.embeddingDimension ? { embeddingDimension: document.embeddingDimension } : {}),
  };
}

function cloneChatMessage(message: StoredChatMessage): StoredChatMessage {
  return {
    ...message,
    ...(message.concept !== undefined
      ? { concept: message.concept ? { ...message.concept } : null }
      : {}),
    ...(message.recommendation !== undefined
      ? { recommendation: message.recommendation ? { ...message.recommendation } : null }
      : {}),
    ...(message.sources !== undefined
      ? { sources: message.sources.map((source) => ({ ...source })) }
      : {}),
  };
}

export function createMemoryStoragePorts(): StoragePorts {
  const studentsMap = new Map<string, StoredStudent>();
  let studentsSeeded = false;

  const students: StudentsStoragePort = {
    async ensureSeeded(seedStudents) {
      if (studentsSeeded) return;
      studentsSeeded = true;
      if (studentsMap.size === 0) {
        for (const entry of seedStudents) {
          studentsMap.set(entry.rut, cloneStudent(entry));
        }
      }
    },
    async list() {
      return [...studentsMap.values()]
        .sort((left, right) => left.createdAt - right.createdAt)
        .map(cloneStudent);
    },
    async get(rut) {
      const found = studentsMap.get(rut);
      return found ? cloneStudent(found) : null;
    },
    async put(student) {
      studentsMap.set(student.rut, cloneStudent(student));
    },
    async delete(rut) {
      return studentsMap.delete(rut);
    },
    async clear() {
      studentsMap.clear();
      studentsSeeded = false;
    },
  };

  const sessionsMap = new Map<string, StoredSession>();

  const sessions: SessionsStoragePort = {
    async register(session, nowSeconds, maxSessions) {
      for (const [id, existing] of sessionsMap) {
        if (existing.expiresAtSeconds <= nowSeconds) {
          sessionsMap.delete(id);
        }
      }
      while (sessionsMap.size >= maxSessions) {
        const oldest = sessionsMap.keys().next().value;
        if (oldest === undefined) break;
        sessionsMap.delete(oldest);
      }
      sessionsMap.set(session.sessionId, { ...session });
    },
    async get(sessionId) {
      const found = sessionsMap.get(sessionId);
      return found ? { ...found } : null;
    },
    async delete(sessionId) {
      return sessionsMap.delete(sessionId);
    },
    async deleteByRut(rut) {
      let revoked = 0;
      for (const [id, existing] of sessionsMap) {
        if (existing.rut === rut) {
          sessionsMap.delete(id);
          revoked += 1;
        }
      }
      return revoked;
    },
    async deleteExpired(nowSeconds) {
      let deleted = 0;
      for (const [id, existing] of sessionsMap) {
        if (existing.expiresAtSeconds <= nowSeconds) {
          sessionsMap.delete(id);
          deleted += 1;
        }
      }
      return deleted;
    },
    async clear() {
      sessionsMap.clear();
    },
  };

  const workspaces = new Map<string, Map<string, IndexedDocument>>();
  const workspaceActivity = new Map<string, number>();

  function existingWorkspace(id: string): Map<string, IndexedDocument> | undefined {
    const workspace = workspaces.get(id);
    if (workspace) workspaceActivity.set(id, Date.now());
    return workspace;
  }

  const documents: DocumentsStoragePort = {
    async listSummaries(workspaceId) {
      const workspace = existingWorkspace(workspaceId);
      if (!workspace) return [];
      return [...workspace.values()]
        .sort((left, right) => right.createdAt - left.createdAt)
        .map(summaryForDocument);
    },
    async listIdsByPart(workspaceId, partId) {
      const workspace = existingWorkspace(workspaceId);
      if (!workspace) return [];
      return [...workspace.values()]
        .filter((document) => document.partId === partId)
        .map((document) => document.id);
    },
    async getDocuments(workspaceId, ids) {
      const workspace = existingWorkspace(workspaceId);
      if (!workspace) return [];
      if (ids === undefined) return [...workspace.values()].map(cloneDocument);
      if (ids.length === 0) return [];
      const selected: IndexedDocument[] = [];
      for (const id of ids) {
        const doc = workspace.get(id);
        if (doc) selected.push(cloneDocument(doc));
      }
      return selected;
    },
    async putDocument(workspaceId, document, limits) {
      const evictedWorkspaces: string[] = [];
      let workspace = existingWorkspace(workspaceId);
      if (!workspace) {
        while (workspaces.size >= limits.maxWorkspaces) {
          const oldest = [...workspaceActivity.entries()].sort(
            (left, right) => left[1] - right[1],
          )[0]?.[0];
          if (!oldest) break;
          workspaces.delete(oldest);
          workspaceActivity.delete(oldest);
          evictedWorkspaces.push(oldest);
        }
        workspace = new Map<string, IndexedDocument>();
        workspaces.set(workspaceId, workspace);
        workspaceActivity.set(workspaceId, Date.now());
      }

      if (workspace.size >= limits.maxDocuments) {
        throw new Error(`Este espacio ya contiene el máximo de ${limits.maxDocuments} documentos.`);
      }

      workspace.set(document.id, cloneDocument(document));
      workspaceActivity.set(workspaceId, Date.now());
      return {
        summary: summaryForDocument(document),
        evictedWorkspaces,
      };
    },
    async removeDocument(workspaceId, documentId) {
      const workspace = existingWorkspace(workspaceId);
      if (!workspace) return false;
      return workspace.delete(documentId);
    },
    async clear() {
      workspaces.clear();
      workspaceActivity.clear();
    },
  };

  const settingsMap = new Map<string, string>();

  const settings: SettingsStoragePort = {
    async get(key) {
      return settingsMap.get(key) ?? null;
    },
    async set(key, value) {
      settingsMap.set(key, value);
    },
    async delete(key) {
      return settingsMap.delete(key);
    },
    async clear() {
      settingsMap.clear();
    },
  };

  const chatHistoryMap = new Map<string, StoredChatMessage[]>();

  const chatHistory: ChatHistoryStoragePort = {
    async list(rut) {
      const list = chatHistoryMap.get(rut);
      return list ? list.map(cloneChatMessage) : [];
    },
    async append(rut, messages, maxMessages = DEFAULT_MAX_CHAT_MESSAGES) {
      if (messages.length === 0) return;
      const existing = chatHistoryMap.get(rut) ?? [];
      const next = [...existing, ...messages.map(cloneChatMessage)];
      const trimmed = next.length > maxMessages ? next.slice(next.length - maxMessages) : next;
      chatHistoryMap.set(rut, trimmed);
    },
    async clear(rut) {
      chatHistoryMap.delete(rut);
    },
    async clearAll() {
      chatHistoryMap.clear();
    },
  };

  return {
    kind: "memory",
    students,
    sessions,
    documents,
    settings,
    chatHistory,
  };
}
