import type { Student, StudentInput } from "@/lib/smae/contracts";

import { normalizeRut } from "./rut";

export class StudentStoreError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "StudentStoreError";
  }
}

const MAX_NAME_CHARS = 120;
const MAX_EMAIL_CHARS = 200;
const LOOSE_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const SEED_STUDENTS: ReadonlyArray<{ rut: string; name: string; active: boolean }> = [
  { rut: "11111111-1", name: "Estudiante Demo", active: true },
  { rut: "20456789-1", name: "Camila Rojas Soto", active: true },
  { rut: "19876543-0", name: "Matías González Pérez", active: true },
  { rut: "21345678-4", name: "Valentina Muñoz Díaz", active: true },
  { rut: "18765432-7", name: "Benjamín Silva Torres", active: true },
  { rut: "22333444-K", name: "Inactivo Prueba", active: false },
];

const students = new Map<string, Student>();

function seedStore(): void {
  students.clear();
  const baseTime = 1_730_000_000_000;
  SEED_STUDENTS.forEach((entry, index) => {
    students.set(entry.rut, {
      rut: entry.rut,
      name: entry.name,
      email: null,
      active: entry.active,
      createdAt: baseTime + index * 1_000,
    });
  });
}

seedStore();

function cloneStudent(student: Student): Student {
  return { ...student };
}

function validateName(value: unknown): string {
  if (typeof value !== "string") {
    throw new StudentStoreError("El nombre debe tener entre 1 y 120 caracteres.", 400);
  }
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_NAME_CHARS) {
    throw new StudentStoreError("El nombre debe tener entre 1 y 120 caracteres.", 400);
  }
  return trimmed;
}

function validateEmail(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw new StudentStoreError("El correo electrónico no es válido.", 400);
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_EMAIL_CHARS || !LOOSE_EMAIL_PATTERN.test(trimmed)) {
    throw new StudentStoreError("El correo electrónico no es válido.", 400);
  }
  return trimmed;
}

function validateActive(value: unknown, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") {
    throw new StudentStoreError("El estado activo no es válido.", 400);
  }
  return value;
}

export function listStudents(): Student[] {
  return [...students.values()].map(cloneStudent);
}

export function getStudent(rut: string): Student | null {
  const canonical = normalizeRut(rut);
  if (!canonical) return null;
  const found = students.get(canonical);
  return found ? cloneStudent(found) : null;
}

export function createStudent(input: StudentInput): Student {
  if (!input || typeof input !== "object") {
    throw new StudentStoreError("Los datos del estudiante no son válidos.", 400);
  }
  const canonicalRut = normalizeRut(input.rut);
  if (!canonicalRut) {
    throw new StudentStoreError("El RUT no es válido.", 400);
  }
  if (students.has(canonicalRut)) {
    throw new StudentStoreError("Ya existe un estudiante con ese RUT.", 409);
  }

  const name = validateName(input.name);
  const email = validateEmail(input.email);
  const active = validateActive(input.active, true);

  const student: Student = {
    rut: canonicalRut,
    name,
    email,
    active,
    createdAt: Date.now(),
  };
  students.set(canonicalRut, student);
  return cloneStudent(student);
}

export interface StudentPatch {
  name?: string;
  email?: string | null;
  active?: boolean;
}

export function updateStudent(rut: string, patch: StudentPatch): Student {
  const canonicalRut = normalizeRut(rut);
  if (!canonicalRut) {
    throw new StudentStoreError("El RUT no es válido.", 400);
  }
  const existing = students.get(canonicalRut);
  if (!existing) {
    throw new StudentStoreError("El estudiante no existe.", 404);
  }
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    throw new StudentStoreError("Los datos del estudiante no son válidos.", 400);
  }

  const updated: Student = {
    ...existing,
    name: patch.name !== undefined ? validateName(patch.name) : existing.name,
    email: patch.email !== undefined ? validateEmail(patch.email) : existing.email,
    active: patch.active !== undefined ? validateActive(patch.active, existing.active) : existing.active,
  };
  students.set(canonicalRut, updated);
  return cloneStudent(updated);
}

export function deleteStudent(rut: string): boolean {
  const canonicalRut = normalizeRut(rut);
  if (!canonicalRut) {
    throw new StudentStoreError("El RUT no es válido.", 400);
  }
  return students.delete(canonicalRut);
}

export function resetStudentsForTests(): void {
  seedStore();
}
