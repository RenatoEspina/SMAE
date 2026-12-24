import { formatRut, normalizeRut, parseRutParts } from "@/lib/students/rut";

export interface RutValidationResult {
  valid: boolean;
  canonical: string | null;
  display: string | null;
  feedback: string | null;
}

/** Formats a canonical or raw RUT into display form with dots, e.g. `12.345.678-5`. */
export function formatRutDisplay(value: string): string {
  return formatRut(value);
}

/**
 * Client-side RUT feedback for the login form. It reuses the server's RUT
 * rules (lib/students/rut.ts), so the browser never accepts or rejects a RUT
 * differently; the server remains the authority for authentication.
 */
export function validateRutInput(raw: string): RutValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, canonical: null, display: null, feedback: null };
  }

  const parts = parseRutParts(trimmed);
  if (!parts) {
    return {
      valid: false,
      canonical: null,
      display: null,
      feedback: "Usa el formato 12.345.678-5 o 12345678-5.",
    };
  }

  // The format is valid here, so a null canonical form means a wrong check digit.
  const canonical = normalizeRut(trimmed);
  if (!canonical) {
    return {
      valid: false,
      canonical: null,
      display: null,
      feedback: "El dígito verificador del RUT no coincide (ejemplo: 12.345.678-5).",
    };
  }

  return {
    valid: true,
    canonical,
    display: formatRut(canonical),
    feedback: null,
  };
}
