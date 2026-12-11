import { LogOut } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { SessionStudent } from "@/lib/smae/contracts";
import { formatRutDisplay } from "@/lib/ui/rut";

export interface StudentHeaderProps {
  student: SessionStudent;
  loggingOut?: boolean;
  onLogout: () => void;
}

export function StudentHeader({
  student,
  loggingOut = false,
  onLogout,
}: StudentHeaderProps) {
  const displayRut = student.rutDisplay || formatRutDisplay(student.rut);

  return (
    <header className="bridge-header student-header">
      <div className="bridge-brand">
        <div className="bridge-brand-mark" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
        <div>
          <p className="bridge-eyebrow">APOYO AL APRENDIZAJE DEL CURSO</p>
          <h1>SMAE</h1>
        </div>
      </div>

      <div className="bridge-header-actions student-session-bar">
        <div className="student-identity" aria-label="Estudiante activo">
          <span className="student-identity-name">{student.name}</span>
          <span className="student-identity-rut">{displayRut}</span>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="student-logout-button"
          onClick={onLogout}
          disabled={loggingOut}
        >
          <LogOut size={14} />
          <span>Cerrar sesión</span>
        </Button>
      </div>
    </header>
  );
}
