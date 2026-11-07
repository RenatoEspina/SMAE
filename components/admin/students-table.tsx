import { BarChart3, Edit3, Power, RotateCcw, Trash2 } from "lucide-react";

import { StudentProgressPanel } from "@/components/student/progress-panel";
import { Button } from "@/components/ui/button";
import type { Student, StudentProgressResponse } from "@/lib/smae/contracts";
import { formatRutDisplay } from "@/lib/ui/rut";

export interface StudentsTableProps {
  students: Student[];
  busyRut: string | null;
  confirmingDeleteRut: string | null;
  confirmingResetRut: string | null;
  selectedProgressRut: string | null;
  selectedProgress: StudentProgressResponse | null;
  onEdit: (student: Student) => void;
  onToggleActive: (student: Student) => void;
  onRequestDelete: (rut: string) => void;
  onConfirmDelete: (rut: string) => void;
  onCancelDelete: () => void;
  onViewProgress: (rut: string) => void;
  onCloseProgress: () => void;
  onRequestReset: (rut: string) => void;
  onConfirmReset: (rut: string) => void;
  onCancelReset: () => void;
}

export function StudentsTable({
  students,
  busyRut,
  confirmingDeleteRut,
  confirmingResetRut,
  selectedProgressRut,
  selectedProgress,
  onEdit,
  onToggleActive,
  onRequestDelete,
  onConfirmDelete,
  onCancelDelete,
  onViewProgress,
  onCloseProgress,
  onRequestReset,
  onConfirmReset,
  onCancelReset,
}: StudentsTableProps) {
  return (
    <div className="admin-students-table-wrapper">
      {students.length === 0 ? (
        <p className="knowledge-empty">No hay estudiantes registrados todavía.</p>
      ) : (
        <div className="admin-table-scroll">
          <table className="admin-table" aria-label="Tabla de estudiantes">
            <thead>
              <tr>
                <th>RUT</th>
                <th>Nombre</th>
                <th>Correo</th>
                <th>Estado</th>
                <th>Progreso</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {students.map((student) => {
                const isBusy = busyRut === student.rut;
                const isConfirmingDelete = confirmingDeleteRut === student.rut;
                const isConfirmingReset = confirmingResetRut === student.rut;
                const isViewingProgress = selectedProgressRut === student.rut;

                return (
                  <tr key={student.rut}>
                    <td className="admin-table-mono">{formatRutDisplay(student.rut)}</td>
                    <td className="admin-table-strong">{student.name}</td>
                    <td>{student.email ?? "Sin correo"}</td>
                    <td>
                      <span
                        className={`admin-status-badge ${
                          student.active ? "is-active" : "is-inactive"
                        }`}
                      >
                        {student.active ? "Activo" : "Inactivo"}
                      </span>
                    </td>
                    <td>
                      <div className="admin-row-actions">
                        <Button
                          type="button"
                          variant={isViewingProgress ? "default" : "outline"}
                          size="sm"
                          disabled={isBusy}
                          onClick={() =>
                            isViewingProgress
                              ? onCloseProgress()
                              : onViewProgress(student.rut)
                          }
                        >
                          <BarChart3 size={13} />
                          <span>{isViewingProgress ? "Ocultar progreso" : "Ver progreso"}</span>
                        </Button>

                        {isConfirmingReset ? (
                          <div className="admin-confirm-group" role="group" aria-label="Confirmar reinicio de progreso">
                            <Button
                              type="button"
                              variant="destructive"
                              size="sm"
                              disabled={isBusy}
                              onClick={() => onConfirmReset(student.rut)}
                            >
                              Confirmar reinicio
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={isBusy}
                              onClick={onCancelReset}
                            >
                              Cancelar
                            </Button>
                          </div>
                        ) : (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => onRequestReset(student.rut)}
                          >
                            <RotateCcw size={13} />
                            <span>Reiniciar progreso</span>
                          </Button>
                        )}
                      </div>
                    </td>
                    <td>
                      <div className="admin-row-actions">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => onEdit(student)}
                        >
                          <Edit3 size={13} />
                          <span>Editar</span>
                        </Button>

                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => onToggleActive(student)}
                        >
                          <Power size={13} />
                          <span>{student.active ? "Desactivar" : "Activar"}</span>
                        </Button>

                        {isConfirmingDelete ? (
                          <div className="admin-confirm-group" role="group" aria-label="Confirmar eliminación de estudiante">
                            <Button
                              type="button"
                              variant="destructive"
                              size="sm"
                              disabled={isBusy}
                              onClick={() => onConfirmDelete(student.rut)}
                            >
                              Confirmar eliminación
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={isBusy}
                              onClick={onCancelDelete}
                            >
                              Cancelar
                            </Button>
                          </div>
                        ) : (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => onRequestDelete(student.rut)}
                          >
                            <Trash2 size={13} />
                            <span>Eliminar</span>
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {selectedProgressRut && (
        <div className="admin-student-progress-drawer">
          <div className="admin-section-header">
            <h3>
              Progreso de {formatRutDisplay(selectedProgressRut)}
            </h3>
            <Button type="button" variant="ghost" size="sm" onClick={onCloseProgress}>
              Cerrar vista
            </Button>
          </div>
          <StudentProgressPanel progress={selectedProgress} />
        </div>
      )}
    </div>
  );
}
