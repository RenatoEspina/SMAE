import { CircleAlert, LogIn } from "lucide-react";
import type { FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { validateRutInput } from "@/lib/ui/rut";

export interface StudentLoginFormProps {
  rut: string;
  pin?: string;
  pinRequired?: boolean;
  loading?: boolean;
  error?: string;
  onRutChange: (value: string) => void;
  onPinChange?: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}

export function StudentLoginForm({
  rut,
  pin = "",
  pinRequired = false,
  loading = false,
  error = "",
  onRutChange,
  onPinChange,
  onSubmit,
}: StudentLoginFormProps) {
  const trimmed = rut.trim();
  const validation = validateRutInput(trimmed);
  const showFormatFeedback = trimmed.length > 0 && !validation.valid && Boolean(validation.feedback);

  return (
    <section className="student-login-card" aria-label="Ingreso de estudiante">
      <div className="student-login-header">
        <p className="bridge-eyebrow">PLATAFORMA DE APOYO ESTUDIANTIL</p>
        <h2>Ingresa a SMAE</h2>
        <p className="student-login-subtitle">
          Introduce tu RUT para retomar tu progreso del curso y realizar consultas académicas.
        </p>
      </div>

      <form className="student-login-form" onSubmit={onSubmit} noValidate>
        <label htmlFor="student-rut-input" className="student-login-label">
          RUT del estudiante
        </label>
        <input
          id="student-rut-input"
          name="rut"
          type="text"
          value={rut}
          onChange={(event) => onRutChange(event.target.value)}
          placeholder="12.345.678-5"
          aria-invalid={showFormatFeedback ? "true" : "false"}
          aria-describedby="student-rut-hint"
          autoComplete="username"
          spellCheck={false}
          disabled={loading}
          className="student-rut-input"
        />
        <p id="student-rut-hint" className="student-rut-hint">
          Ejemplo de formato: 12.345.678-5 (con o sin puntos).
        </p>

        {showFormatFeedback && (
          <p className="student-rut-feedback" role="status">
            {validation.feedback}
          </p>
        )}

        {pinRequired && (
          <div className="student-pin-field">
            <label htmlFor="student-pin-input" className="student-login-label">
              PIN de acceso
            </label>
            <input
              id="student-pin-input"
              name="pin"
              type="password"
              inputMode="numeric"
              autoComplete="current-password"
              pattern="[0-9]{4,8}"
              maxLength={8}
              value={pin}
              onChange={(event) => onPinChange?.(event.target.value)}
              placeholder="4 a 8 dígitos"
              disabled={loading}
              className="student-rut-input student-pin-input"
            />
          </div>
        )}

        {error && (
          <div className="error-banner student-login-error" role="alert">
            <CircleAlert size={16} />
            <span>{error}</span>
          </div>
        )}

        <Button type="submit" size="lg" className="student-login-submit" disabled={loading || !trimmed}>
          <LogIn size={16} />
          <span>{loading ? "Ingresando…" : "Ingresar"}</span>
        </Button>
      </form>
    </section>
  );
}
