import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const students = sqliteTable("students", {
  rut: text("rut").primaryKey(),
  name: text("name").notNull(),
  email: text("email"),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  pinHash: text("pin_hash"),
  pinSalt: text("pin_salt"),
  createdAt: integer("created_at").notNull(),
});

export const sessions = sqliteTable("sessions", {
  tokenId: text("token_id").primaryKey(),
  rut: text("rut").notNull(),
  expiresAt: integer("expires_at").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const documents = sqliteTable(
  "documents",
  {
    workspaceId: text("workspace_id").notNull(),
    id: text("id").notNull(),
    name: text("name").notNull(),
    partId: text("part_id"),
    sizeBytes: integer("size_bytes").notNull(),
    pages: integer("pages").notNull(),
    characters: integer("characters").notNull(),
    chunkCount: integer("chunk_count").notNull(),
    createdAt: integer("created_at").notNull(),
    embeddingProvider: text("embedding_provider"),
    embeddingModel: text("embedding_model"),
    embeddingDimension: integer("embedding_dimension"),
    workspaceTouchedAt: integer("workspace_touched_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.id] })],
);

export const documentChunks = sqliteTable(
  "document_chunks",
  {
    workspaceId: text("workspace_id").notNull(),
    documentId: text("document_id").notNull(),
    chunkId: text("chunk_id").notNull(),
    documentName: text("document_name").notNull(),
    page: integer("page").notNull(),
    pageEnd: integer("page_end"),
    chunkIndex: integer("chunk_index").notNull(),
    text: text("text").notNull(),
    embedding: text("embedding"),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.documentId, table.chunkId] }),
  ],
);

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const chatMessages = sqliteTable("chat_messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  rut: text("rut").notNull(),
  role: text("role").notNull(),
  content: text("content").notNull(),
  payload: text("payload"),
  createdAt: integer("created_at").notNull(),
});
