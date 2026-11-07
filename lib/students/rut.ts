const DOTTED_RUT_PATTERN = /^\d{1,3}(?:\.\d{3})+-?[\dkK]$/;
const PLAIN_RUT_PATTERN = /^\d+-?[\dkK]$/;
const BODY_PATTERN = /^[1-9]\d{5,8}$/;

/** Computes the Chilean RUT modulo-11 check digit ("0".."9" or "K"). */
export function computeRutCheckDigit(bodyDigits: string): string {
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

/**
 * Normalizes a RUT string (`12.345.678-5`, `12345678-5` or `123456785`) to its
 * canonical form (`12345678-5`) after verifying the modulo-11 check digit.
 * Returns null when the format or check digit is invalid.
 */
export function normalizeRut(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  const matchesFormat = trimmed.includes(".")
    ? DOTTED_RUT_PATTERN.test(trimmed)
    : PLAIN_RUT_PATTERN.test(trimmed);
  if (!matchesFormat) return null;

  const compact = trimmed.replace(/[.-]/g, "").toUpperCase();
  const body = compact.slice(0, -1);
  const checkDigit = compact.slice(-1);

  if (!BODY_PATTERN.test(body)) return null;
  if (computeRutCheckDigit(body) !== checkDigit) return null;

  return `${body}-${checkDigit}`;
}

export function isValidRut(input: unknown): boolean {
  return normalizeRut(input) !== null;
}

/** Formats a RUT in display form with dots and uppercase check digit (`12.345.678-5`). */
export function formatRut(input: string): string {
  const canonical = normalizeRut(input);
  const target = canonical ?? input.trim().toUpperCase();
  const match = /^(\d+)-?([\dK])$/.exec(target.replace(/\./g, ""));
  if (!match) return input.trim();

  const [, body, checkDigit] = match;
  const dottedBody = body.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${dottedBody}-${checkDigit}`;
}
