import { STUDENT_ID_PATTERN } from "./types";

export const STUDENT_STORAGE_KEY = "smae.student-id";

type StringStorage = Pick<Storage, "getItem" | "setItem">;

export function isValidStudentId(value: string): boolean {
  return STUDENT_ID_PATTERN.test(value);
}

/** A readable default such as `estudiante-1a2b3c4d`, valid for contract C1. */
export function generateStudentId(): string {
  return `estudiante-${crypto.randomUUID().replaceAll("-", "").slice(0, 8)}`;
}

/**
 * Returns the student id kept in the browser, creating one on first use. The
 * agents keep one AHA user model per id, so it must survive page reloads.
 */
export function resolveStudentId(storage?: StringStorage | null): string {
  try {
    const stored = storage?.getItem(STUDENT_STORAGE_KEY)?.trim() ?? "";
    if (isValidStudentId(stored)) return stored;

    const next = generateStudentId();
    try {
      storage?.setItem(STUDENT_STORAGE_KEY, next);
    } catch {
      // Storage write failures are tolerated without crashing
    }
    return next;
  } catch {
    return generateStudentId();
  }
}
