"use client";

import { CircleAlert, FileUp, KeyRound, Plus, Save, UserPlus, X } from "lucide-react";
import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";

import { StudentsTable } from "@/components/admin/students-table";
import { Button } from "@/components/ui/button";
import { authHeaders } from "@/hooks/use-admin-token";
import type {
  Student,
  StudentImportResponse,
  StudentProgressResponse,
} from "@/lib/smae/contracts";
import { parseStudentProgressResponse } from "@/lib/ui/student-view";

export interface StudentsContainerProps {
  token: string;
  refreshTick: number;
  onUnauthorized: (message?: string) => void;
}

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
      hasPin: item.hasPin === true,
      createdAt: typeof item.createdAt === "number" ? item.createdAt : 0,
    }));
}

function parseImportResponse(value: Record<string, unknown>): StudentImportResponse | null {
  if (typeof value.created !== "number" || !Array.isArray(value.skipped)) return null;
  const skipped = value.skipped
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .map((item) => ({
      line: typeof item.line === "number" ? item.line : 0,
      rut: typeof item.rut === "string" ? item.rut : "",
      reason: typeof item.reason === "string" ? item.reason : "",
    }));
  return { created: value.created, skipped };
}

export function StudentsContainer({
  token,
  refreshTick,
  onUnauthorized,
}: StudentsContainerProps) {
  const [students, setStudents] = useState<Student[]>([]);
  const [loadError, setLoadError] = useState("");

  // Student form (create or edit)
  const [editingRut, setEditingRut] = useState<string | null>(null);
  const [rutField, setRutField] = useState("");
  const [nameField, setNameField] = useState("");
  const [emailField, setEmailField] = useState("");
  const [pinField, setPinField] = useState("");
  const [activeField, setActiveField] = useState(true);
  const [savingStudent, setSavingStudent] = useState(false);
  const [studentError, setStudentError] = useState("");
  const [studentNotice, setStudentNotice] = useState("");

  // CSV import
  const [importingCsv, setImportingCsv] = useState(false);
  const [importResult, setImportResult] = useState<StudentImportResponse | null>(null);

  // Student table action states
  const [busyRut, setBusyRut] = useState<string | null>(null);
  const [confirmingDeleteRut, setConfirmingDeleteRut] = useState<string | null>(null);
  const [confirmingResetRut, setConfirmingResetRut] = useState<string | null>(null);
  const [selectedProgressRut, setSelectedProgressRut] = useState<string | null>(null);
  const [selectedProgress, setSelectedProgress] = useState<StudentProgressResponse | null>(null);

  async function loadStudents() {
    try {
      const response = await fetch("/api/admin/students", {
        headers: authHeaders(token),
        cache: "no-store",
      });
      if (response.status === 401) {
        onUnauthorized("Introduce una clave de administración válida.");
        return;
      }
      if (!response.ok) {
        const data = await readJsonRecord(response);
        const detail = typeof data.error === "string" ? ` ${data.error}` : "";
        setLoadError(
          `No fue posible cargar los estudiantes (HTTP ${response.status}).${detail}`,
        );
        return;
      }
      const data = await readJsonRecord(response);
      setLoadError("");
      setStudents(parseStudents(data.students));
    } catch {
      setLoadError("No fue posible cargar los estudiantes (error de red).");
    }
  }

  useEffect(() => {
    let active = true;

    async function bootstrap() {
      if (!active) return;
      await loadStudents();
    }

    void bootstrap();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, refreshTick]);

  function startEditStudent(student: Student) {
    setEditingRut(student.rut);
    setRutField(student.rut);
    setNameField(student.name);
    setEmailField(student.email ?? "");
    setPinField("");
    setActiveField(student.active);
    setStudentError("");
    setStudentNotice("");
  }

  function resetStudentForm() {
    setEditingRut(null);
    setRutField("");
    setNameField("");
    setEmailField("");
    setPinField("");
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
      const pinValue = pinField.trim() ? pinField.trim() : undefined;
      const headers = {
        "Content-Type": "application/json",
        ...authHeaders(token),
      };

      const response = editingRut
        ? await fetch(`/api/admin/students/${encodeURIComponent(editingRut)}`, {
            method: "PATCH",
            headers,
            body: JSON.stringify({
              name: nameField.trim(),
              email: emailValue,
              active: activeField,
              ...(pinValue !== undefined ? { pin: pinValue } : {}),
            }),
          })
        : await fetch("/api/admin/students", {
            method: "POST",
            headers,
            body: JSON.stringify({
              rut: rutField.trim(),
              name: nameField.trim(),
              email: emailValue,
              active: activeField,
              ...(pinValue !== undefined ? { pin: pinValue } : {}),
            }),
          });

      const data = await readJsonRecord(response);
      if (response.status === 401) {
        onUnauthorized();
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
      await loadStudents();
    } catch {
      setStudentError("No se pudo conectar con /api/admin/students.");
    } finally {
      setSavingStudent(false);
    }
  }

  async function handleClearPin(rut: string) {
    setBusyRut(rut);
    setStudentError("");
    setStudentNotice("");

    try {
      const response = await fetch(`/api/admin/students/${encodeURIComponent(rut)}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders(token),
        },
        body: JSON.stringify({ pin: null }),
      });
      const data = await readJsonRecord(response);
      if (response.status === 401) {
        onUnauthorized();
        return;
      }
      if (!response.ok) {
        setStudentError(
          typeof data.error === "string"
            ? data.error
            : "No fue posible quitar el PIN del estudiante.",
        );
        return;
      }
      setStudentNotice("PIN del estudiante eliminado.");
      await loadStudents();
    } catch {
      setStudentError("Error de red al quitar el PIN del estudiante.");
    } finally {
      setBusyRut(null);
    }
  }

  async function handleCsvFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || importingCsv) return;

    setImportingCsv(true);
    setStudentError("");
    setStudentNotice("");
    setImportResult(null);

    try {
      const csv = await file.text();
      const response = await fetch("/api/admin/students/import", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders(token),
        },
        body: JSON.stringify({ csv }),
      });
      const data = await readJsonRecord(response);

      if (response.status === 401) {
        onUnauthorized();
        return;
      }

      if (!response.ok) {
        setStudentError(
          typeof data.error === "string"
            ? data.error
            : `No fue posible importar el CSV (HTTP ${response.status}).`,
        );
        return;
      }

      const parsed = parseImportResponse(data);
      if (parsed) {
        setImportResult(parsed);
        setStudentNotice(
          `Importación completada: ${parsed.created} estudiante(s) creado(s), ${parsed.skipped.length} fila(s) omitida(s).`,
        );
      }
      await loadStudents();
    } catch {
      setStudentError("Error de red al importar el archivo CSV.");
    } finally {
      setImportingCsv(false);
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
          ...authHeaders(token),
        },
        body: JSON.stringify({ active: !student.active }),
      });
      const data = await readJsonRecord(response);

      if (response.status === 401) {
        onUnauthorized();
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

      await loadStudents();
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
        headers: authHeaders(token),
      });
      const data = await readJsonRecord(response);

      if (response.status === 401) {
        onUnauthorized();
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
      await loadStudents();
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
          headers: authHeaders(token),
          cache: "no-store",
        },
      );
      const data = await readJsonRecord(response);

      if (response.status === 401) {
        onUnauthorized();
        return;
      }

      if (!response.ok) {
        setStudentError(
          typeof data.error === "string"
            ? data.error
            : `No fue posible obtener el progreso del estudiante (HTTP ${response.status}).`,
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
          headers: authHeaders(token),
        },
      );
      const data = await readJsonRecord(response);

      if (response.status === 401) {
        onUnauthorized();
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

  const editingStudent = editingRut
    ? students.find((student) => student.rut === editingRut) ?? null
    : null;

  return (
    <section className="admin-section" aria-label="Gestión de estudiantes">
      <div className="admin-section-header">
        <div>
          <p className="bridge-eyebrow">REGISTRO Y PROGRESO POR RUT</p>
          <h2>Estudiantes del curso</h2>
        </div>
        <div className="admin-row-actions">
          <label className="admin-nav-link" htmlFor="admin-students-csv">
            <FileUp size={14} />
            <span>{importingCsv ? "Importando…" : "Importar CSV"}</span>
          </label>
          <input
            id="admin-students-csv"
            type="file"
            accept=".csv,text/csv"
            disabled={importingCsv}
            onChange={(event) => void handleCsvFileChange(event)}
            style={{ display: "none" }}
          />
          <span className="student-progress-summary">
            {students.length} registrado(s)
          </span>
        </div>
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

          <div className="admin-field">
            <label htmlFor="admin-student-pin">PIN de acceso (opcional, 4 a 8 dígitos)</label>
            <input
              id="admin-student-pin"
              type="password"
              inputMode="numeric"
              value={pinField}
              onChange={(event) => setPinField(event.target.value)}
              placeholder="4 a 8 dígitos"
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
            {editingRut && editingStudent?.hasPin && (
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleClearPin(editingRut)}
                disabled={savingStudent || busyRut === editingRut}
              >
                <KeyRound size={15} />
                <span>Quitar PIN</span>
              </Button>
            )}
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

      {importResult && importResult.skipped.length > 0 && (
        <div className="admin-upload-form" role="status" aria-label="Resultado de importación CSV">
          <h3>Filas omitidas ({importResult.skipped.length})</h3>
          <ul className="admin-document-list">
            {importResult.skipped.map((row) => (
              <li className="admin-document-item" key={`${row.line}-${row.rut}`}>
                <span>
                  Línea {row.line} ({row.rut || "sin RUT"}): {row.reason}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <StudentsTable
        students={students}
        loadError={loadError}
        onRetry={() => void loadStudents()}
        busyRut={busyRut}
        confirmingDeleteRut={confirmingDeleteRut}
        confirmingResetRut={confirmingResetRut}
        selectedProgressRut={selectedProgressRut}
        selectedProgress={selectedProgress}
        onEdit={startEditStudent}
        onClearPin={(rut) => void handleClearPin(rut)}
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
  );
}
