export interface RutValidationResult {
  valid: boolean;
  canonical: string | null;
  display: string | null;
  feedback: string | null;
}

const RUT_INPUT_PATTERN = /^(?:\d{1,2}(?:\.\d{3}){2}|\d{7,8})-?[\dkK]$/;

function computeCheckDigit(bodyDigits: string): string {
  let sum = 0;
  let multiplier = 2;

  for (let index = bodyDigits.length - 1; index >= 0; index -= 1) {
    sum += Number(bodyDigits[index]) * multiplier;
    multiplier = multiplier === 7 ? 2 : multiplier + 1;
  }

  const remainder = 11 - (sum % 11);
  if (remainder === 11) return "0";
  if (remainder === 10) return "K";
  return String(remainder);
}

/** Formats a canonical or raw RUT into display form with dots, e.g. `12.345.678-5`. */
export function formatRutDisplay(value: string): string {
  const cleaned = value.trim().replace(/[.\-\s]/g, "").toUpperCase();
  if (!/^\d{7,8}[\dK]$/.test(cleaned)) return value.trim();

  const body = cleaned.slice(0, -1);
  const dv = cleaned.slice(-1);
  const dottedBody = body.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${dottedBody}-${dv}`;
}

/**
 * Client-side RUT format and modulo-11 check-digit validation.
 * The server remains the authority for authentication and final validation.
 */
export function validateRutInput(raw: string): RutValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, canonical: null, display: null, feedback: null };
  }

  if (!RUT_INPUT_PATTERN.test(trimmed)) {
    return {
      valid: false,
      canonical: null,
      display: null,
      feedback: "Usa el formato 12.345.678-5 o 12345678-5.",
    };
  }

  const compact = trimmed.replace(/[.\-]/g, "").toUpperCase();
  const body = compact.slice(0, -1);
  const dv = compact.slice(-1);
  const expectedDv = computeCheckDigit(body);

  if (dv !== expectedDv) {
    return {
      valid: false,
      canonical: null,
      display: null,
      feedback: "El dígito verificador del RUT no coincide (ejemplo: 12.345.678-5).",
    };
  }

  const canonical = `${body}-${dv}`;
  return {
    valid: true,
    canonical,
    display: formatRutDisplay(canonical),
    feedback: null,
  };
}
