"use client";

import {
  ArrowLeft,
  CircleAlert,
  KeyRound,
  Plus,
  RefreshCw,
  Save,
  UserPlus,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";

import { AdminTokenDialog } from "@/components/admin/admin-token-dialog";
import { CourseContentsPanel } from "@/components/admin/course-contents";
import { StudentsTable } from "@/components/admin/students-table";
import { Button } from "@/components/ui/button";
import { authHeaders, readStoredAdminToken, useAdminToken } from "@/hooks/use-admin-token";
import type {
  AdminCourseResponse,
  CourseDocument,
  CoursePart,
  KnowledgeStrategy,
  Student,
  StudentProgressResponse,
} from "@/lib/smae/contracts";
import { parseStudentProgressResponse } from "@/lib/ui/student-view";

async function readJsonRecord(response: Response): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await response.json();
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function parseStudents(value: unknown): Student[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .filter((item) => typeof item.rut === "string" && typeof item.name === "string")
    .map((item) => ({
      rut: item.rut as string,
      name: item.name as string,
      email: typeof item.email === "string" ? item.email : null,
      active: item.active !== false,
      createdAt: typeof item.createdAt === "number" ? item.createdAt : 0,
    }));
}

function parseAdminCourse(value: unknown): AdminCourseResponse | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.course !== "string" || !Array.isArray(record.parts)) return null;

  const parts: Array<CoursePart & { documents: number }> = record.parts
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .filter((item) => typeof item.id === "string" && typeof item.name === "string")
    .map((item) => ({
      id: item.id as string,
      name: item.name as string,
      documents: typeof item.documents === "number" ? item.documents : 0,
      concepts: Array.isArray(item.concepts)
        ? item.concepts
            .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === "object")
            .filter((c) => typeof c.id === "string" && typeof c.name === "string")
            .map((c) => ({ id: c.id as string, name: c.name as string }))
        : [],
    }));

  return { course: record.course, parts };
}

function parseCourseDocuments(value: unknown): CourseDocument[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .filter(
      (item) =>
        typeof item.id === "string" &&
        typeof item.name === "string" &&
        typeof item.partId === "string",
    )
    .map((item) => ({
      id: item.id as string,
      name: item.name as string,
      partId: item.partId as string,
      pages: typeof item.pages === "number" ? item.pages : 1,
      chunks: typeof item.chunks === "number" ? item.chunks : 0,
      characters: typeof item.characters === "number" ? item.characters : 0,
      embeddingModel: typeof item.embeddingModel === "string" ? item.embeddingModel : null,
      createdAt: typeof item.createdAt === "number" ? item.createdAt : 0,
    }));
}

export default function AdminStudentsPage() {
  const adminToken = useAdminToken();
  const [students, setStudents] = useState<Student[]>([]);
  const [course, setCourse] = useState<AdminCourseResponse | null>(null);
  const [documents, setDocuments] = useState<CourseDocument[]>([]);
  const [strategy, setStrategy] = useState<KnowledgeStrategy>("rag");
  const [selectedPartId, setSelectedPartId] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  // Student form (create or edit)
  const [editingRut, setEditingRut] = useState<string | null>(null);
  const [rutField, setRutField] = useState("");
  const [nameField, setNameField] = useState("");
  const [emailField, setEmailField] = useState("");
  const [activeField, setActiveField] = useState(true);
  const [savingStudent, setSavingStudent] = useState(false);
  const [studentError, setStudentError] = useState("");
  const [studentNotice, setStudentNotice] = useState("");

  // Student table action states
  const [busyRut, setBusyRut] = useState<string | null>(null);
  const [confirmingDeleteRut, setConfirmingDeleteRut] = useState<string | null>(null);
  const [confirmingResetRut, setConfirmingResetRut] = useState<string | null>(null);
  const [selectedProgressRut, setSelectedProgressRut] = useState<string | null>(null);
  const [selectedProgress, setSelectedProgress] = useState<StudentProgressResponse | null>(null);

  // Course content states
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [savingStrategy, setSavingStrategy] = useState(false);
  const [contentError, setContentError] = useState("");

  async function loadAll(currentToken: string) {
    try {
      const configRes = await fetch("/api/config", { cache: "no-store" });
      const configData = await readJsonRecord(configRes);
      const requiresAuth = configData.authRequired === true;
      adminToken.setAuthRequired(requiresAuth);

      if (requiresAuth && !currentToken) {
        adminToken.setShowTokenDialog(true);
        return;
      }

      const headers = authHeaders(currentToken);
      const [studentsRes, courseRes, docsRes, knowledgeRes] = await Promise.all([
        fetch("/api/admin/students", { headers, cache: "no-store" }),
        fetch("/api/admin/course", { headers, cache: "no-store" }),
        fetch("/api/admin/documents", { headers, cache: "no-store" }),
        fetch("/api/admin/knowledge", { headers, cache: "no-store" }),
      ]);

      if (
        studentsRes.status === 401 ||
        courseRes.status === 401 ||
        docsRes.status === 401 ||
        knowledgeRes.status === 401
      ) {
        adminToken.handleUnauthorized("Introduce una clave de administración válida.");
        return;
      }

      if (studentsRes.ok) {
        const data = await readJsonRecord(studentsRes);
        setStudents(parseStudents(data.students));
      }

      if (courseRes.ok) {
        const data = await readJsonRecord(courseRes);
        const parsedCourse = parseAdminCourse(data);
        if (parsedCourse) {
          setCourse(parsedCourse);
          setSelectedPartId((current) =>
            current && parsedCourse.parts.some((p) => p.id === current)
              ? current
              : (parsedCourse.parts[0]?.id ?? ""),
          );
        }
      }

      if (docsRes.ok) {
        const data = await readJsonRecord(docsRes);
        setDocuments(parseCourseDocuments(data.documents));
      }

      if (knowledgeRes.ok) {
        const data = await readJsonRecord(knowledgeRes);
        if (data.strategy === "rag" || data.strategy === "cag") {
          setStrategy(data.strategy);
        }
      }
    } catch {
      setStudentError("No fue posible cargar los datos de administración.");
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    let active = true;
    const initialToken = readStoredAdminToken();

    async function bootstrap() {
      if (!active) return;
      await loadAll(initialToken);
    }

    void bootstrap();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleManualRefresh() {
    setRefreshing(true);
    await loadAll(adminToken.token);
  }

  async function handleSaveToken(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextToken = adminToken.tokenDraft.trim();
    if (!nextToken) {
      adminToken.setTokenError("Escribe la clave de acceso.");
      return;
    }

    const applied = adminToken.applyToken(nextToken);
    adminToken.setShowTokenDialog(false);
    await loadAll(applied);
  }

  function startEditStudent(student: Student) {
    setEditingRut(student.rut);
    setRutField(student.rut);
    setNameField(student.name);
    setEmailField(student.email ?? "");
    setActiveField(student.active);
    setStudentError("");
    setStudentNotice("");
  }

  function resetStudentForm() {
    setEditingRut(null);
    setRutField("");
    setNameField("");
    setEmailField("");
    setActiveField(true);
  }

  async function handleStudentFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingStudent) return;

    setSavingStudent(true);
    setStudentError("");
    setStudentNotice("");

    try {
      const emailValue = emailField.trim() ? emailField.trim() : null;
      const response = editingRut
        ? await fetch(`/api/admin/students/${encodeURIComponent(editingRut)}`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              ...adminToken.headers,
            },
            body: JSON.stringify({
              name: nameField.trim(),
              email: emailValue,
              active: activeField,
            }),
          })
        : await fetch("/api/admin/students", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...adminToken.headers,
            },
            body: JSON.stringify({
              rut: rutField.trim(),
              name: nameField.trim(),
              email: emailValue,
              active: activeField,
            }),
          });

      const data = await readJsonRecord(response);
      if (response.status === 401) {
        adminToken.handleUnauthorized();
        return;
      }

      if (!response.ok) {
        setStudentError(
          typeof data.error === "string"
            ? data.error
            : "No fue posible guardar los datos del estudiante.",
        );
        return;
      }

      setStudentNotice(
        editingRut ? "Estudiante actualizado correctamente." : "Estudiante registrado correctamente.",
      );
      resetStudentForm();
      await loadAll(adminToken.token);
    } catch {
      setStudentError("No se pudo conectar con /api/admin/students.");
    } finally {
      setSavingStudent(false);
    }
  }

  async function handleToggleActive(student: Student) {
    setBusyRut(student.rut);
    setStudentError("");
    setStudentNotice("");

    try {
      const response = await fetch(`/api/admin/students/${encodeURIComponent(student.rut)}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...adminToken.headers,
        },
        body: JSON.stringify({ active: !student.active }),
      });
      const data = await readJsonRecord(response);

      if (response.status === 401) {
        adminToken.handleUnauthorized();
        return;
      }

      if (!response.ok) {
        setStudentError(
          typeof data.error === "string"
            ? data.error
            : "No fue posible cambiar el estado del estudiante.",
        );
        return;
      }

      await loadAll(adminToken.token);
    } catch {
      setStudentError("Error de red al cambiar el estado del estudiante.");
    } finally {
      setBusyRut(null);
    }
  }

  async function handleConfirmDelete(rut: string) {
    setBusyRut(rut);
    setStudentError("");
    setStudentNotice("");

    try {
      const response = await fetch(`/api/admin/students/${encodeURIComponent(rut)}`, {
        method: "DELETE",
        headers: adminToken.headers,
      });
      const data = await readJsonRecord(response);

      if (response.status === 401) {
        adminToken.handleUnauthorized();
        return;
      }

      if (!response.ok) {
        setStudentError(
          typeof data.error === "string" ? data.error : "No fue posible eliminar el estudiante.",
        );
        return;
      }

      setConfirmingDeleteRut(null);
      if (selectedProgressRut === rut) {
        setSelectedProgressRut(null);
        setSelectedProgress(null);
      }
      if (editingRut === rut) {
        resetStudentForm();
      }
      setStudentNotice("Estudiante eliminado.");
      await loadAll(adminToken.token);
    } catch {
      setStudentError("Error de red al eliminar el estudiante.");
    } finally {
      setBusyRut(null);
    }
  }

  async function handleViewProgress(rut: string) {
    setBusyRut(rut);
    setStudentError("");
    setSelectedProgressRut(rut);
    setSelectedProgress(null);

    try {
      const response = await fetch(
        `/api/admin/students/${encodeURIComponent(rut)}/progress`,
        {
          headers: adminToken.headers,
          cache: "no-store",
        },
      );
      const data = await readJsonRecord(response);

      if (response.status === 401) {
        adminToken.handleUnauthorized();
        return;
      }

      if (!response.ok) {
        setStudentError(
          typeof data.error === "string"
            ? data.error
            : "No fue posible obtener el progreso del estudiante.",
        );
        setSelectedProgressRut(null);
        return;
      }

      const parsed = parseStudentProgressResponse(data);
      if (parsed) setSelectedProgress(parsed);
    } catch {
      setStudentError("Error de red al consultar el progreso.");
      setSelectedProgressRut(null);
    } finally {
      setBusyRut(null);
    }
  }

  async function handleConfirmResetProgress(rut: string) {
    setBusyRut(rut);
    setStudentError("");
    setStudentNotice("");

    try {
      const response = await fetch(
        `/api/admin/students/${encodeURIComponent(rut)}/progress`,
        {
          method: "DELETE",
          headers: adminToken.headers,
        },
      );
      const data = await readJsonRecord(response);

      if (response.status === 401) {
        adminToken.handleUnauthorized();
        return;
      }

      if (!response.ok) {
        setStudentError(
          typeof data.error === "string"
            ? data.error
            : "No fue posible reiniciar el progreso del estudiante.",
        );
        return;
      }

      setConfirmingResetRut(null);
      setStudentNotice("Progreso del estudiante reiniciado.");
      if (selectedProgressRut === rut) {
        await handleViewProgress(rut);
      }
    } catch {
      setStudentError("Error de red al reiniciar el progreso.");
    } finally {
      setBusyRut(null);
    }
  }

  async function handleUploadDocument(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (uploading || !selectedPartId) return;

    const formElement = event.currentTarget;
    const fileInput = formElement.elements.namedItem("file") as HTMLInputElement | null;
    const file = fileInput?.files?.[0];
    if (!file) {
      setContentError("Selecciona un archivo PDF para subir.");
      return;
    }

    setUploading(true);
    setContentError("");

    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("partId", selectedPartId);

      const response = await fetch("/api/admin/documents", {
        method: "POST",
        headers: adminToken.headers,
        body: formData,
      });
      const data = await readJsonRecord(response);

      if (response.status === 401) {
        adminToken.handleUnauthorized();
        return;
      }

      if (!response.ok) {
        setContentError(
          typeof data.error === "string" ? data.error : "No fue posible cargar el documento PDF.",
        );
        return;
      }

      formElement.reset();
      await loadAll(adminToken.token);
    } catch {
      setContentError("No se pudo contactar con /api/admin/documents.");
    } finally {
      setUploading(false);
    }
  }

  async function handleDeleteDocument(documentId: string) {
    setDeletingId(documentId);
    setContentError("");

    try {
      const response = await fetch(
        `/api/admin/documents/${encodeURIComponent(documentId)}`,
        {
          method: "DELETE",
          headers: adminToken.headers,
        },
      );
      const data = await readJsonRecord(response);

      if (response.status === 401) {
        adminToken.handleUnauthorized();
        return;
      }

      if (!response.ok) {
        setContentError(
          typeof data.error === "string"
            ? data.error
            : "No fue posible eliminar el documento.",
        );
        return;
      }

      await loadAll(adminToken.token);
    } catch {
      setContentError("No se pudo eliminar el documento.");
    } finally {
      setDeletingId(null);
    }
  }

  async function handleStrategyChange(nextStrategy: KnowledgeStrategy) {
    if (savingStrategy || nextStrategy === strategy) return;
    setSavingStrategy(true);
    setContentError("");

    try {
      const response = await fetch("/api/admin/knowledge", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...adminToken.headers,
        },
        body: JSON.stringify({ strategy: nextStrategy }),
      });
      const data = await readJsonRecord(response);

      if (response.status === 401) {
        adminToken.handleUnauthorized();
        return;
      }

      if (!response.ok) {
        setContentError(
          typeof data.error === "string"
            ? data.error
            : "No fue posible cambiar la estrategia de conocimiento.",
        );
        return;
      }

      setStrategy(nextStrategy);
    } catch {
      setContentError("Error de red al guardar la estrategia de conocimiento.");
    } finally {
      setSavingStrategy(false);
    }
  }

  return (
    <main className="bridge-shell admin-shell">
      <section
        className="bridge-frame admin-frame"
        aria-label="SMAE — Administración de estudiantes y curso"
      >
        <header className="bridge-header">
          <div className="bridge-brand">
            <div className="bridge-brand-mark" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <div>
              <p className="bridge-eyebrow">GESTIÓN ACADÉMICA Y DOCUMENTAL</p>
              <h1>SMAE · Estudiantes y Contenidos</h1>
            </div>
          </div>

          <div className="bridge-header-actions">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleManualRefresh()}
              disabled={refreshing}
            >
              <RefreshCw className={refreshing ? "spin" : ""} size={14} />
              <span>Actualizar</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => adminToken.setShowTokenDialog(true)}
            >
              <KeyRound size={14} />
              <span>Clave</span>
            </Button>

            <Link href="/admin" className="admin-nav-link">
              <ArrowLeft size={14} />
              <span>LLM y agentes</span>
            </Link>
          </div>
        </header>

        <div className="admin-scroll-body">
          <section className="admin-section" aria-label="Gestión de estudiantes">
            <div className="admin-section-header">
              <div>
                <p className="bridge-eyebrow">REGISTRO Y PROGRESO POR RUT</p>
                <h2>Estudiantes del curso</h2>
              </div>
              <span className="student-progress-summary">
                {students.length} registrado(s)
              </span>
            </div>

            <form className="admin-student-form" onSubmit={handleStudentFormSubmit}>
              <h3>{editingRut ? `Editar estudiante (${editingRut})` : "Agregar estudiante"}</h3>
              <div className="admin-student-form-grid">
                <div className="admin-field">
                  <label htmlFor="admin-student-rut">RUT</label>
                  <input
                    id="admin-student-rut"
                    type="text"
                    value={rutField}
                    onChange={(event) => setRutField(event.target.value)}
                    placeholder="12.345.678-5"
                    disabled={Boolean(editingRut) || savingStudent}
                    required
                    className="admin-text-input"
                  />
                </div>

                <div className="admin-field">
                  <label htmlFor="admin-student-name">Nombre completo</label>
                  <input
                    id="admin-student-name"
                    type="text"
                    value={nameField}
                    onChange={(event) => setNameField(event.target.value)}
                    placeholder="Nombre y apellidos"
                    disabled={savingStudent}
                    required
                    className="admin-text-input"
                  />
                </div>

                <div className="admin-field">
                  <label htmlFor="admin-student-email">Correo electrónico (opcional)</label>
                  <input
                    id="admin-student-email"
                    type="email"
                    value={emailField}
                    onChange={(event) => setEmailField(event.target.value)}
                    placeholder="estudiante@universidad.cl"
                    disabled={savingStudent}
                    className="admin-text-input"
                  />
                </div>

                <label className="admin-checkbox-field" htmlFor="admin-student-active">
                  <input
                    id="admin-student-active"
                    type="checkbox"
                    checked={activeField}
                    onChange={(event) => setActiveField(event.target.checked)}
                    disabled={savingStudent}
                  />
                  <span>Cuenta activa</span>
                </label>

                <div className="admin-form-buttons">
                  <Button type="submit" disabled={savingStudent}>
                    {editingRut ? <Save size={15} /> : <UserPlus size={15} />}
                    <span>{editingRut ? "Guardar cambios" : "Crear estudiante"}</span>
                  </Button>
                  {editingRut && (
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={resetStudentForm}
                      disabled={savingStudent}
                    >
                      <X size={15} />
                      <span>Cancelar</span>
                    </Button>
                  )}
                </div>
              </div>
            </form>

            {studentError && (
              <div className="error-banner" role="alert">
                <CircleAlert size={16} />
                <span>{studentError}</span>
              </div>
            )}

            {studentNotice && (
              <p className="admin-notice" role="status">
                <Plus size={14} />
                <span>{studentNotice}</span>
              </p>
            )}

            <StudentsTable
              students={students}
              busyRut={busyRut}
              confirmingDeleteRut={confirmingDeleteRut}
              confirmingResetRut={confirmingResetRut}
              selectedProgressRut={selectedProgressRut}
              selectedProgress={selectedProgress}
              onEdit={startEditStudent}
              onToggleActive={(student) => void handleToggleActive(student)}
              onRequestDelete={(rut) => {
                setConfirmingResetRut(null);
                setConfirmingDeleteRut(rut);
              }}
              onConfirmDelete={(rut) => void handleConfirmDelete(rut)}
              onCancelDelete={() => setConfirmingDeleteRut(null)}
              onViewProgress={(rut) => void handleViewProgress(rut)}
              onCloseProgress={() => {
                setSelectedProgressRut(null);
                setSelectedProgress(null);
              }}
              onRequestReset={(rut) => {
                setConfirmingDeleteRut(null);
                setConfirmingResetRut(rut);
              }}
              onConfirmReset={(rut) => void handleConfirmResetProgress(rut)}
              onCancelReset={() => setConfirmingResetRut(null)}
            />
          </section>

          <CourseContentsPanel
            course={course}
            documents={documents}
            selectedPartId={selectedPartId}
            uploading={uploading}
            deletingId={deletingId}
            strategy={strategy}
            savingStrategy={savingStrategy}
            error={contentError}
            onPartChange={setSelectedPartId}
            onUpload={handleUploadDocument}
            onDeleteDocument={(id) => void handleDeleteDocument(id)}
            onStrategyChange={(next) => void handleStrategyChange(next)}
          />
        </div>
      </section>

      <AdminTokenDialog
        open={adminToken.showTokenDialog}
        tokenDraft={adminToken.tokenDraft}
        tokenError={adminToken.tokenError}
        onOpenChange={adminToken.setShowTokenDialog}
        onTokenDraftChange={adminToken.setTokenDraft}
        onSubmit={handleSaveToken}
      />
    </main>
  );
}
