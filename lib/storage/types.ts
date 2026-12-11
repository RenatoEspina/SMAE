import type { DocumentSummary, IndexedDocument } from "@/lib/documents/types";
import type {
  Student,
  StudentConsultaResponse,
  StudentSource,
} from "@/lib/smae/contracts";

export const DEFAULT_MAX_CHAT_MESSAGES = 50;

export interface StoredStudent extends Student {
  pinHash?: string | null;
  pinSalt?: string | null;
}

export interface StudentsStoragePort {
  ensureSeeded(seedStudents: ReadonlyArray<StoredStudent>): Promise<void>;
  list(): Promise<StoredStudent[]>;
  get(rut: string): Promise<StoredStudent | null>;
  put(student: StoredStudent): Promise<void>;
  delete(rut: string): Promise<boolean>;
  clear(): Promise<void>;
}

export interface StoredSession {
  sessionId: string;
  rut: string;
  expiresAtSeconds: number;
}

export interface SessionsStoragePort {
  register(session: StoredSession, nowSeconds: number, maxSessions: number): Promise<void>;
  get(sessionId: string): Promise<StoredSession | null>;
  delete(sessionId: string): Promise<boolean>;
  deleteByRut(rut: string): Promise<number>;
  deleteExpired(nowSeconds: number): Promise<number>;
  clear(): Promise<void>;
}

export interface DocumentsStoragePort {
  listSummaries(workspaceId: string): Promise<DocumentSummary[]>;
  listIdsByPart(workspaceId: string, partId: string): Promise<string[]>;
  getDocuments(workspaceId: string, ids?: string[]): Promise<IndexedDocument[]>;
  putDocument(
    workspaceId: string,
    document: IndexedDocument,
    limits: { maxDocuments: number; maxWorkspaces: number },
  ): Promise<{ summary: DocumentSummary; evictedWorkspaces: string[] }>;
  removeDocument(workspaceId: string, documentId: string): Promise<boolean>;
  clear(): Promise<void>;
}

export interface SettingsStoragePort {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<boolean>;
  clear(): Promise<void>;
}

export interface StoredChatMessage {
  role: "user" | "assistant";
  content: string;
  answer?: string;
  concept?: StudentConsultaResponse["concept"];
  recommendation?: StudentConsultaResponse["recommendation"];
  sources?: StudentSource[];
  createdAt: number;
}

export interface ChatHistoryStoragePort {
  list(rut: string): Promise<StoredChatMessage[]>;
  append(rut: string, messages: StoredChatMessage[], maxMessages?: number): Promise<void>;
  clear(rut: string): Promise<void>;
  clearAll(): Promise<void>;
}

export interface StoragePorts {
  readonly kind: "memory" | "d1";
  readonly students: StudentsStoragePort;
  readonly sessions: SessionsStoragePort;
  readonly documents: DocumentsStoragePort;
  readonly settings: SettingsStoragePort;
  readonly chatHistory: ChatHistoryStoragePort;
}
