import { and, asc, desc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import type { D1DatabaseLike } from "@/db";
import * as schema from "@/db/schema";
import type { DocumentChunk, DocumentSummary, IndexedDocument } from "@/lib/documents/types";
import { summaryForDocument } from "./memory";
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

const CREATE_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS students (
    rut text PRIMARY KEY NOT NULL,
    name text NOT NULL,
    email text,
    active integer DEFAULT 1 NOT NULL,
    pin_hash text,
    pin_salt text,
    created_at integer NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_id text PRIMARY KEY NOT NULL,
    rut text NOT NULL,
    expires_at integer NOT NULL,
    created_at integer NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_rut ON sessions (rut)`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions (expires_at)`,
  `CREATE TABLE IF NOT EXISTS documents (
    workspace_id text NOT NULL,
    id text NOT NULL,
    name text NOT NULL,
    part_id text,
    size_bytes integer NOT NULL,
    pages integer NOT NULL,
    characters integer NOT NULL,
    chunk_count integer NOT NULL,
    created_at integer NOT NULL,
    embedding_provider text,
    embedding_model text,
    embedding_dimension integer,
    workspace_touched_at integer NOT NULL,
    PRIMARY KEY (workspace_id, id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_documents_workspace_part ON documents (workspace_id, part_id)`,
  `CREATE TABLE IF NOT EXISTS document_chunks (
    workspace_id text NOT NULL,
    document_id text NOT NULL,
    chunk_id text NOT NULL,
    document_name text NOT NULL,
    page integer NOT NULL,
    page_end integer,
    chunk_index integer NOT NULL,
    text text NOT NULL,
    embedding text,
    PRIMARY KEY (workspace_id, document_id, chunk_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_document_chunks_doc_order ON document_chunks (workspace_id, document_id, chunk_index)`,
  `CREATE TABLE IF NOT EXISTS settings (
    key text PRIMARY KEY NOT NULL,
    value text NOT NULL,
    updated_at integer NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS chat_messages (
    id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    rut text NOT NULL,
    role text NOT NULL,
    content text NOT NULL,
    payload text,
    created_at integer NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_chat_messages_rut_id ON chat_messages (rut, id)`,
];

function mapStudentRow(row: typeof schema.students.$inferSelect): StoredStudent {
  return {
    rut: row.rut,
    name: row.name,
    email: row.email ?? null,
    active: Boolean(row.active),
    createdAt: Number(row.createdAt),
    ...(row.pinHash !== undefined ? { pinHash: row.pinHash } : {}),
    ...(row.pinSalt !== undefined ? { pinSalt: row.pinSalt } : {}),
  };
}

function mapDocumentSummaryRow(row: typeof schema.documents.$inferSelect): DocumentSummary {
  return {
    id: row.id,
    name: row.name,
    ...(row.partId ? { partId: row.partId } : {}),
    sizeBytes: Number(row.sizeBytes),
    pages: Number(row.pages),
    characters: Number(row.characters),
    chunks: Number(row.chunkCount),
    createdAt: Number(row.createdAt),
    ...(row.embeddingProvider ? { embeddingProvider: row.embeddingProvider } : {}),
    ...(row.embeddingModel ? { embeddingModel: row.embeddingModel } : {}),
    ...(row.embeddingDimension !== null && row.embeddingDimension !== undefined
      ? { embeddingDimension: Number(row.embeddingDimension) }
      : {}),
  };
}

function parseEmbedding(raw: string | null): number[] | undefined {
  if (!raw) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.every((item) => typeof item === "number")) {
      return parsed;
    }
  } catch {
    // Ignore malformed embedding JSON.
  }
  return undefined;
}

export function createD1StoragePorts(d1: D1DatabaseLike): StoragePorts {
  const db = drizzle(d1 as unknown as D1Database, { schema });
  let schemaPromise: Promise<void> | null = null;
  let studentsSeeded = false;

  async function ensureSchema(): Promise<void> {
    if (!schemaPromise) {
      schemaPromise = (async () => {
        await d1.batch(CREATE_SCHEMA_STATEMENTS.map((sql) => d1.prepare(sql)));
      })();
    }
    await schemaPromise;
  }

  const students: StudentsStoragePort = {
    async ensureSeeded(seedStudents) {
      await ensureSchema();
      if (studentsSeeded) return;
      studentsSeeded = true;

      const existing = await db
        .select({ rut: schema.students.rut })
        .from(schema.students)
        .limit(1);
      if (existing.length > 0 || seedStudents.length === 0) {
        return;
      }

      const statements = seedStudents.map((entry) =>
        d1
          .prepare(
            `INSERT OR IGNORE INTO students (rut, name, email, active, pin_hash, pin_salt, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            entry.rut,
            entry.name,
            entry.email ?? null,
            entry.active ? 1 : 0,
            entry.pinHash ?? null,
            entry.pinSalt ?? null,
            entry.createdAt,
          ),
      );
      await d1.batch(statements);
    },
    async list() {
      await ensureSchema();
      const rows = await db
        .select()
        .from(schema.students)
        .orderBy(asc(schema.students.createdAt));
      return rows.map(mapStudentRow);
    },
    async get(rut) {
      await ensureSchema();
      const rows = await db
        .select()
        .from(schema.students)
        .where(eq(schema.students.rut, rut))
        .limit(1);
      return rows[0] ? mapStudentRow(rows[0]) : null;
    },
    async put(student) {
      await ensureSchema();
      await d1
        .prepare(
          `INSERT INTO students (rut, name, email, active, pin_hash, pin_salt, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(rut) DO UPDATE SET
             name = excluded.name,
             email = excluded.email,
             active = excluded.active,
             pin_hash = excluded.pin_hash,
             pin_salt = excluded.pin_salt,
             created_at = excluded.created_at`,
        )
        .bind(
          student.rut,
          student.name,
          student.email ?? null,
          student.active ? 1 : 0,
          student.pinHash ?? null,
          student.pinSalt ?? null,
          student.createdAt,
        )
        .run();
    },
    async delete(rut) {
      await ensureSchema();
      const result = await d1
        .prepare("DELETE FROM students WHERE rut = ?")
        .bind(rut)
        .run();
      return (result.meta?.changes ?? 0) > 0;
    },
    async clear() {
      await ensureSchema();
      await d1.prepare("DELETE FROM students").run();
      studentsSeeded = false;
    },
  };

  const sessions: SessionsStoragePort = {
    async register(session, nowSeconds, maxSessions) {
      await ensureSchema();
      await d1
        .prepare("DELETE FROM sessions WHERE expires_at <= ?")
        .bind(nowSeconds)
        .run();

      const countRow = await d1
        .prepare("SELECT COUNT(*) AS count FROM sessions")
        .first<{ count: number }>();
      const currentCount = Number(countRow?.count ?? 0);
      if (currentCount >= maxSessions) {
        const overflow = currentCount - maxSessions + 1;
        await d1
          .prepare(
            `DELETE FROM sessions WHERE token_id IN (
               SELECT token_id FROM sessions ORDER BY created_at ASC, rowid ASC LIMIT ?
             )`,
          )
          .bind(overflow)
          .run();
      }

      await d1
        .prepare(
          `INSERT INTO sessions (token_id, rut, expires_at, created_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(token_id) DO UPDATE SET
             rut = excluded.rut,
             expires_at = excluded.expires_at,
             created_at = excluded.created_at`,
        )
        .bind(session.sessionId, session.rut, session.expiresAtSeconds, nowSeconds)
        .run();
    },
    async get(sessionId) {
      await ensureSchema();
      const rows = await db
        .select()
        .from(schema.sessions)
        .where(eq(schema.sessions.tokenId, sessionId))
        .limit(1);
      const row = rows[0];
      if (!row) return null;
      const stored: StoredSession = {
        sessionId: row.tokenId,
        rut: row.rut,
        expiresAtSeconds: Number(row.expiresAt),
      };
      return stored;
    },
    async delete(sessionId) {
      await ensureSchema();
      const result = await d1
        .prepare("DELETE FROM sessions WHERE token_id = ?")
        .bind(sessionId)
        .run();
      return (result.meta?.changes ?? 0) > 0;
    },
    async deleteByRut(rut) {
      await ensureSchema();
      const result = await d1
        .prepare("DELETE FROM sessions WHERE rut = ?")
        .bind(rut)
        .run();
      return Number(result.meta?.changes ?? 0);
    },
    async deleteExpired(nowSeconds) {
      await ensureSchema();
      const result = await d1
        .prepare("DELETE FROM sessions WHERE expires_at <= ?")
        .bind(nowSeconds)
        .run();
      return Number(result.meta?.changes ?? 0);
    },
    async clear() {
      await ensureSchema();
      await d1.prepare("DELETE FROM sessions").run();
    },
  };

  async function touchWorkspace(workspaceId: string): Promise<void> {
    await d1
      .prepare("UPDATE documents SET workspace_touched_at = ? WHERE workspace_id = ?")
      .bind(Date.now(), workspaceId)
      .run();
  }

  const documents: DocumentsStoragePort = {
    async listSummaries(workspaceId) {
      await ensureSchema();
      const rows = await db
        .select()
        .from(schema.documents)
        .where(eq(schema.documents.workspaceId, workspaceId))
        .orderBy(desc(schema.documents.createdAt));
      if (rows.length > 0) {
        await touchWorkspace(workspaceId);
      }
      return rows.map(mapDocumentSummaryRow);
    },
    async listIdsByPart(workspaceId, partId) {
      await ensureSchema();
      const rows = await db
        .select({ id: schema.documents.id })
        .from(schema.documents)
        .where(
          and(
            eq(schema.documents.workspaceId, workspaceId),
            eq(schema.documents.partId, partId),
          ),
        );
      if (rows.length > 0) {
        await touchWorkspace(workspaceId);
      }
      return rows.map((row) => row.id);
    },
    async getDocuments(workspaceId, ids) {
      await ensureSchema();
      if (ids !== undefined && ids.length === 0) return [];

      const docRows = await db
        .select()
        .from(schema.documents)
        .where(eq(schema.documents.workspaceId, workspaceId));
      if (docRows.length === 0) return [];

      await touchWorkspace(workspaceId);

      const chunkRows = await db
        .select()
        .from(schema.documentChunks)
        .where(eq(schema.documentChunks.workspaceId, workspaceId))
        .orderBy(asc(schema.documentChunks.chunkIndex));

      const chunksByDoc = new Map<string, DocumentChunk[]>();
      for (const chunkRow of chunkRows) {
        const list = chunksByDoc.get(chunkRow.documentId) ?? [];
        const embedding = parseEmbedding(chunkRow.embedding);
        list.push({
          id: chunkRow.chunkId,
          documentId: chunkRow.documentId,
          documentName: chunkRow.documentName,
          page: Number(chunkRow.page),
          ...(chunkRow.pageEnd !== null && chunkRow.pageEnd !== undefined
            ? { pageEnd: Number(chunkRow.pageEnd) }
            : {}),
          index: Number(chunkRow.chunkIndex),
          text: chunkRow.text,
          ...(embedding ? { embedding } : {}),
        });
        chunksByDoc.set(chunkRow.documentId, list);
      }

      const docsById = new Map<string, IndexedDocument>();
      for (const row of docRows) {
        docsById.set(row.id, {
          id: row.id,
          name: row.name,
          ...(row.partId ? { partId: row.partId } : {}),
          sizeBytes: Number(row.sizeBytes),
          pages: Number(row.pages),
          characters: Number(row.characters),
          chunks: chunksByDoc.get(row.id) ?? [],
          createdAt: Number(row.createdAt),
          ...(row.embeddingProvider ? { embeddingProvider: row.embeddingProvider } : {}),
          ...(row.embeddingModel ? { embeddingModel: row.embeddingModel } : {}),
          ...(row.embeddingDimension !== null && row.embeddingDimension !== undefined
            ? { embeddingDimension: Number(row.embeddingDimension) }
            : {}),
        });
      }

      if (ids === undefined) {
        return [...docsById.values()];
      }
      const selected: IndexedDocument[] = [];
      for (const id of ids) {
        const found = docsById.get(id);
        if (found) selected.push(found);
      }
      return selected;
    },
    async putDocument(workspaceId, document, limits) {
      await ensureSchema();
      const evictedWorkspaces: string[] = [];

      const workspaceRows = await d1
        .prepare(
          `SELECT workspace_id, MAX(workspace_touched_at) AS touched_at
           FROM documents
           GROUP BY workspace_id
           ORDER BY touched_at ASC`,
        )
        .all<{ workspace_id: string; touched_at: number }>();

      const activeWorkspaces = workspaceRows.results ?? [];
      const workspaceExists = activeWorkspaces.some(
        (item) => item.workspace_id === workspaceId,
      );

      if (!workspaceExists && activeWorkspaces.length >= limits.maxWorkspaces) {
        const toEvictCount = activeWorkspaces.length - limits.maxWorkspaces + 1;
        for (let i = 0; i < toEvictCount; i += 1) {
          const oldest = activeWorkspaces[i]?.workspace_id;
          if (!oldest) break;
          await d1.batch([
            d1
              .prepare("DELETE FROM document_chunks WHERE workspace_id = ?")
              .bind(oldest),
            d1.prepare("DELETE FROM documents WHERE workspace_id = ?").bind(oldest),
          ]);
          evictedWorkspaces.push(oldest);
        }
      }

      const countRow = await d1
        .prepare("SELECT COUNT(*) AS count FROM documents WHERE workspace_id = ?")
        .bind(workspaceId)
        .first<{ count: number }>();
      const existingCount = Number(countRow?.count ?? 0);
      if (existingCount >= limits.maxDocuments) {
        throw new Error(`Este espacio ya contiene el máximo de ${limits.maxDocuments} documentos.`);
      }

      const now = Date.now();
      const statements = [
        d1
          .prepare("DELETE FROM document_chunks WHERE workspace_id = ? AND document_id = ?")
          .bind(workspaceId, document.id),
        d1
          .prepare(
            `INSERT INTO documents (
               workspace_id, id, name, part_id, size_bytes, pages, characters,
               chunk_count, created_at, embedding_provider, embedding_model,
               embedding_dimension, workspace_touched_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(workspace_id, id) DO UPDATE SET
               name = excluded.name,
               part_id = excluded.part_id,
               size_bytes = excluded.size_bytes,
               pages = excluded.pages,
               characters = excluded.characters,
               chunk_count = excluded.chunk_count,
               created_at = excluded.created_at,
               embedding_provider = excluded.embedding_provider,
               embedding_model = excluded.embedding_model,
               embedding_dimension = excluded.embedding_dimension,
               workspace_touched_at = excluded.workspace_touched_at`,
          )
          .bind(
            workspaceId,
            document.id,
            document.name,
            document.partId ?? null,
            document.sizeBytes,
            document.pages,
            document.characters,
            document.chunks.length,
            document.createdAt,
            document.embeddingProvider ?? null,
            document.embeddingModel ?? null,
            document.embeddingDimension ?? null,
            now,
          ),
        d1
          .prepare("UPDATE documents SET workspace_touched_at = ? WHERE workspace_id = ?")
          .bind(now, workspaceId),
        ...document.chunks.map((chunk) =>
          d1
            .prepare(
              `INSERT INTO document_chunks (
                 workspace_id, document_id, chunk_id, document_name,
                 page, page_end, chunk_index, text, embedding
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(
              workspaceId,
              document.id,
              chunk.id,
              chunk.documentName,
              chunk.page,
              chunk.pageEnd ?? null,
              chunk.index,
              chunk.text,
              chunk.embedding ? JSON.stringify(chunk.embedding) : null,
            ),
        ),
      ];

      await d1.batch(statements);

      return {
        summary: summaryForDocument(document),
        evictedWorkspaces,
      };
    },
    async removeDocument(workspaceId, documentId) {
      await ensureSchema();
      await d1
        .prepare("DELETE FROM document_chunks WHERE workspace_id = ? AND document_id = ?")
        .bind(workspaceId, documentId)
        .run();
      const result = await d1
        .prepare("DELETE FROM documents WHERE workspace_id = ? AND id = ?")
        .bind(workspaceId, documentId)
        .run();
      const removed = (result.meta?.changes ?? 0) > 0;
      if (removed) {
        await touchWorkspace(workspaceId);
      }
      return removed;
    },
    async clear() {
      await ensureSchema();
      await d1.batch([
        d1.prepare("DELETE FROM document_chunks"),
        d1.prepare("DELETE FROM documents"),
      ]);
    },
  };

  const settings: SettingsStoragePort = {
    async get(key) {
      await ensureSchema();
      const rows = await db
        .select()
        .from(schema.settings)
        .where(eq(schema.settings.key, key))
        .limit(1);
      return rows[0]?.value ?? null;
    },
    async set(key, value) {
      await ensureSchema();
      await d1
        .prepare(
          `INSERT INTO settings (key, value, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET
             value = excluded.value,
             updated_at = excluded.updated_at`,
        )
        .bind(key, value, Date.now())
        .run();
    },
    async delete(key) {
      await ensureSchema();
      const result = await d1
        .prepare("DELETE FROM settings WHERE key = ?")
        .bind(key)
        .run();
      return (result.meta?.changes ?? 0) > 0;
    },
    async clear() {
      await ensureSchema();
      await d1.prepare("DELETE FROM settings").run();
    },
  };

  const chatHistory: ChatHistoryStoragePort = {
    async list(rut) {
      await ensureSchema();
      const rows = await db
        .select()
        .from(schema.chatMessages)
        .where(eq(schema.chatMessages.rut, rut))
        .orderBy(asc(schema.chatMessages.id));

      return rows.map((row) => {
        const message: StoredChatMessage = {
          role: row.role === "assistant" ? "assistant" : "user",
          content: row.content,
          createdAt: Number(row.createdAt),
        };
        if (row.payload) {
          try {
            const parsed = JSON.parse(row.payload) as Record<string, unknown>;
            if (typeof parsed.answer === "string") {
              message.answer = parsed.answer;
            }
            if (parsed.concept !== undefined) {
              message.concept = (parsed.concept as StoredChatMessage["concept"]) ?? null;
            }
            if (parsed.recommendation !== undefined) {
              message.recommendation =
                (parsed.recommendation as StoredChatMessage["recommendation"]) ?? null;
            }
            if (Array.isArray(parsed.sources)) {
              message.sources = parsed.sources as StoredChatMessage["sources"];
            }
          } catch {
            // Ignore malformed payload JSON.
          }
        }
        return message;
      });
    },
    async append(rut, messages, maxMessages = DEFAULT_MAX_CHAT_MESSAGES) {
      await ensureSchema();
      if (messages.length === 0) return;

      const insertStatements = messages.map((message) => {
        const hasPayload =
          message.role === "assistant" ||
          message.answer !== undefined ||
          message.concept !== undefined ||
          message.recommendation !== undefined ||
          message.sources !== undefined;
        const payload = hasPayload
          ? JSON.stringify({
              answer: message.answer ?? message.content,
              concept: message.concept ?? null,
              recommendation: message.recommendation ?? null,
              sources: message.sources ?? [],
            })
          : null;
        return d1
          .prepare(
            `INSERT INTO chat_messages (rut, role, content, payload, created_at)
             VALUES (?, ?, ?, ?, ?)`,
          )
          .bind(rut, message.role, message.content, payload, message.createdAt);
      });

      const trimStatement = d1
        .prepare(
          `DELETE FROM chat_messages
           WHERE rut = ?
             AND id NOT IN (
               SELECT id FROM chat_messages
               WHERE rut = ?
               ORDER BY id DESC
               LIMIT ?
             )`,
        )
        .bind(rut, rut, maxMessages);

      await d1.batch([...insertStatements, trimStatement]);
    },
    async clear(rut) {
      await ensureSchema();
      await d1.prepare("DELETE FROM chat_messages WHERE rut = ?").bind(rut).run();
    },
    async clearAll() {
      await ensureSchema();
      await d1.prepare("DELETE FROM chat_messages").run();
    },
  };

  return {
    kind: "d1",
    students,
    sessions,
    documents,
    settings,
    chatHistory,
  };
}
