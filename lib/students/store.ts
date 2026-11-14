import type { Student, StudentInput } from "@/lib/smae/contracts";
import { getStoragePorts, type StoredStudent } from "@/lib/storage";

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

const BASE_SEED_TIME = 1_730_000_000_000;

const SEED_STUDENTS: ReadonlyArray<StoredStudent> = [
  { rut: "11111111-1", name: "Estudiante Demo", email: null, active: true, createdAt: BASE_SEED_TIME },
  { rut: "20456789-1", name: "Camila Rojas Soto", email: null, active: true, createdAt: BASE_SEED_TIME + 1_000 },
  { rut: "19876543-0", name: "Matías González Pérez", email: null, active: true, createdAt: BASE_SEED_TIME + 2_000 },
  { rut: "21345678-4", name: "Valentina Muñoz Díaz", email: null, active: true, createdAt: BASE_SEED_TIME + 3_000 },
  { rut: "18765432-7", name: "Benjamín Silva Torres", email: null, active: true, createdAt: BASE_SEED_TIME + 4_000 },
  { rut: "22333444-K", name: "Inactivo Prueba", email: null, active: false, createdAt: BASE_SEED_TIME + 5_000 },
];

function toPublicStudent(student: StoredStudent): Student {
  return {
    rut: student.rut,
    name: student.name,
    email: student.email,
    active: student.active,
    createdAt: student.createdAt,
  };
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

async function studentsPort() {
  const ports = await getStoragePorts();
  await ports.students.ensureSeeded(SEED_STUDENTS);
  return ports.students;
}

export async function listStudents(): Promise<Student[]> {
  const port = await studentsPort();
  const list = await port.list();
  return list.map(toPublicStudent);
}

export async function getStudent(rut: string): Promise<Student | null> {
  const canonical = normalizeRut(rut);
  if (!canonical) return null;
  const port = await studentsPort();
  const found = await port.get(canonical);
  return found ? toPublicStudent(found) : null;
}

export async function createStudent(input: StudentInput): Promise<Student> {
  if (!input || typeof input !== "object") {
    throw new StudentStoreError("Los datos del estudiante no son válidos.", 400);
  }
  const canonicalRut = normalizeRut(input.rut);
  if (!canonicalRut) {
    throw new StudentStoreError("El RUT no es válido.", 400);
  }

  const port = await studentsPort();
  const existing = await port.get(canonicalRut);
  if (existing) {
    throw new StudentStoreError("Ya existe un estudiante con ese RUT.", 409);
  }

  const name = validateName(input.name);
  const email = validateEmail(input.email);
  const active = validateActive(input.active, true);

  const student: StoredStudent = {
    rut: canonicalRut,
    name,
    email,
    active,
    pinHash: null,
    pinSalt: null,
    createdAt: Date.now(),
  };
  await port.put(student);
  return toPublicStudent(student);
}

export interface StudentPatch {
  name?: string;
  email?: string | null;
  active?: boolean;
}

export async function updateStudent(rut: string, patch: StudentPatch): Promise<Student> {
  const canonicalRut = normalizeRut(rut);
  if (!canonicalRut) {
    throw new StudentStoreError("El RUT no es válido.", 400);
  }
  const port = await studentsPort();
  const existing = await port.get(canonicalRut);
  if (!existing) {
    throw new StudentStoreError("El estudiante no existe.", 404);
  }
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    throw new StudentStoreError("Los datos del estudiante no son válidos.", 400);
  }

  const updated: StoredStudent = {
    ...existing,
    name: patch.name !== undefined ? validateName(patch.name) : existing.name,
    email: patch.email !== undefined ? validateEmail(patch.email) : existing.email,
    active: patch.active !== undefined ? validateActive(patch.active, existing.active) : existing.active,
  };
  await port.put(updated);
  return toPublicStudent(updated);
}

export async function deleteStudent(rut: string): Promise<boolean> {
  const canonicalRut = normalizeRut(rut);
  if (!canonicalRut) {
    throw new StudentStoreError("El RUT no es válido.", 400);
  }
  const ports = await getStoragePorts();
  await ports.students.ensureSeeded(SEED_STUDENTS);
  const removed = await ports.students.delete(canonicalRut);
  if (removed) {
    await ports.chatHistory.clear(canonicalRut);
  }
  return removed;
}

export async function resetStudentsForTests(): Promise<void> {
  const ports = await getStoragePorts();
  await ports.students.clear();
  await ports.students.ensureSeeded(SEED_STUDENTS);
}
