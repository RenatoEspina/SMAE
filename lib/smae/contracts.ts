/**
 * Shared contract for the SMAE manager: student sessions (RUT), the student
 * chat, the administration APIs and the course structure.
 *
 * The parent coordinator owns this file. Backend routes and UI components import
 * these types and constants instead of redefining them. Change it only together
 * with odd/tasks/smae-guis-rut-sessions.md (spec S5).
 */

import type { AgentRecommendation, LinkClass } from "@/lib/agents/types";

/** Workspace id of the single course document store (matches the workspace pattern). */
export const COURSE_WORKSPACE_ID = "smae-curso-principal";

/** HttpOnly cookie that carries the signed student session. */
export const SESSION_COOKIE_NAME = "smae_session";

/** Default session lifetime (8 hours); override with SMAE_SESSION_TTL_SECONDS. */
export const DEFAULT_SESSION_TTL_SECONDS = 28_800;

export type KnowledgeStrategy = "rag" | "cag";

// ---------------------------------------------------------------------------
// Students and sessions
// ---------------------------------------------------------------------------

/** A registered student. `rut` is canonical: digits without dots, "-", check digit (0-9 or K). */
export interface Student {
  rut: string;
  name: string;
  email: string | null;
  active: boolean;
  hasPin?: boolean;
  createdAt: number;
}

/** What the student chat sees about the logged-in student. */
export interface SessionStudent {
  rut: string;
  /** Display form with dots, e.g. "12.345.678-5". */
  rutDisplay: string;
  name: string;
}

/** POST /api/session request body. */
export interface SessionLoginRequest {
  rut: string;
  pin?: string;
}

/** POST /api/session (200) and GET /api/session (200) response body. */
export interface SessionResponse {
  student: SessionStudent;
  expiresAt: number;
}

// ---------------------------------------------------------------------------
// Course structure (from the agents gateway GET /dominio)
// ---------------------------------------------------------------------------

export interface CourseConcept {
  id: string;
  name: string;
}

export interface CoursePart {
  id: string;
  name: string;
  concepts: CourseConcept[];
}

/** Gateway GET /dominio response (C1 addition). */
export interface CourseDomain {
  course: string;
  parts: CoursePart[];
}

// ---------------------------------------------------------------------------
// Progress (AHA user model)
// ---------------------------------------------------------------------------

export interface ProgressConcept {
  id: string;
  name: string;
  partId: string;
  linkClass: LinkClass;
  known: boolean;
  missing: string[];
}

export interface ProgressLogEntry {
  conceptId: string;
  action: "REGISTRAR_ESTUDIO" | "REGISTRAR_DUDA";
  consultation: number;
}

/** Gateway GET /estudiantes/{studentId}/modelo response (C1 addition). */
export interface StudentModel {
  studentId: string;
  concepts: ProgressConcept[];
  known: string[];
  visited: string[];
  log: ProgressLogEntry[];
}

/** GET /api/student/progress and GET /api/admin/students/{rut}/progress response. */
export interface StudentProgressResponse {
  course: string;
  parts: Array<CoursePart & { concepts: ProgressConcept[] }>;
  known: number;
  total: number;
}

// ---------------------------------------------------------------------------
// Student chat
// ---------------------------------------------------------------------------

/** POST /api/student/consulta request body (the student comes from the session). */
export interface StudentConsultaRequest {
  question: string;
}

export interface StudentSource {
  documentName: string;
  page: number;
  pageEnd?: number;
  snippet: string;
}

/** POST /api/student/consulta (200) response: no agent names, actions or traces. */
export interface StudentConsultaResponse {
  answer: string;
  concept: { id: string; name: string; partId: string | null } | null;
  recommendation: AgentRecommendation | null;
  sources: StudentSource[];
  progress: StudentProgressResponse;
}

/** A stored student chat message returned by GET /api/student/history. */
export interface StudentHistoryMessage {
  role: "user" | "assistant";
  content: string;
  answer?: string;
  concept?: StudentConsultaResponse["concept"];
  recommendation?: StudentConsultaResponse["recommendation"];
  sources?: StudentSource[];
  createdAt: number;
}

/** GET /api/student/history response. */
export interface StudentHistoryResponse {
  messages: StudentHistoryMessage[];
}

// ---------------------------------------------------------------------------
// Administration
// ---------------------------------------------------------------------------

/** POST /api/admin/students body; PATCH /api/admin/students/{rut} accepts a partial without `rut`. */
export interface StudentInput {
  rut: string;
  name: string;
  email?: string | null;
  active?: boolean;
  pin?: string | null;
}

/** GET /api/admin/students response. */
export interface StudentListResponse {
  students: Student[];
}

/** POST /api/admin/students/import request body. */
export interface StudentImportRequest {
  csv: string;
}

export interface StudentImportSkippedRow {
  line: number;
  rut: string;
  reason: string;
}

/** POST /api/admin/students/import response body. */
export interface StudentImportResponse {
  created: number;
  skipped: StudentImportSkippedRow[];
}

/** A course document as listed by GET /api/admin/documents. */
export interface CourseDocument {
  id: string;
  name: string;
  partId: string;
  pages: number;
  chunks: number;
  characters: number;
  embeddingModel: string | null;
  createdAt: number;
}

export interface CourseDocumentListResponse {
  documents: CourseDocument[];
  /** Whether the server generates embeddings; lets clients avoid re-indexing in vain. */
  embeddingsEnabled?: boolean;
}

/** GET /api/admin/course response: the domain plus document counts per part. */
export interface AdminCourseResponse {
  course: string;
  parts: Array<CoursePart & { documents: number }>;
}

/** GET and PUT /api/admin/knowledge body. */
export interface KnowledgeSettings {
  strategy: KnowledgeStrategy;
}
