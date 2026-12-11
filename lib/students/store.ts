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
const PIN_PATTERN = /^\d{4,8}$/;
export const PIN_PBKDF2_ITERATIONS = 100_000;

const encoder = new TextEncoder();

const BASE_SEED_TIME = 1_730_000_000_000;

const SEED_STUDENTS: ReadonlyArray<StoredStudent> = [
  { rut: "11111111-1", name: "Estudiante Demo", email: null, active: true, pinHash: null, pinSalt: null, createdAt: BASE_SEED_TIME },
  { rut: "20456789-1", name: "Camila Rojas Soto", email: null, active: true, pinHash: null, pinSalt: null, createdAt: BASE_SEED_TIME + 1_000 },
  { rut: "19876543-0", name: "Matías González Pérez", email: null, active: true, pinHash: null, pinSalt: null, createdAt: BASE_SEED_TIME + 2_000 },
  { rut: "21345678-4", name: "Valentina Muñoz Díaz", email: null, active: true, pinHash: null, pinSalt: null, createdAt: BASE_SEED_TIME + 3_000 },
  { rut: "18765432-7", name: "Benjamín Silva Torres", email: null, active: true, pinHash: null, pinSalt: null, createdAt: BASE_SEED_TIME + 4_000 },
  { rut: "22333444-K", name: "Inactivo Prueba", email: null, active: false, pinHash: null, pinSalt: null, createdAt: BASE_SEED_TIME + 5_000 },
];

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(encoded: string): Uint8Array | null {
  if (!encoded || !/^[A-Za-z0-9_-]+$/.test(encoded)) return null;
  const padded = encoded.replace(/-/g, "+").replace(/_/g, "/")
    + "=".repeat((4 - (encoded.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  } catch {
    return null;
  }
}

function constantTimeEqualBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) {
    diff |= left[index] ^ right[index];
  }
  return diff === 0;
}

async function derivePinHashBytes(pin: string, salt: Uint8Array): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(pin),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: salt as BufferSource,
      iterations: PIN_PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    keyMaterial,
    256,
  );
  return new Uint8Array(derivedBits);
}

async function hashPin(pin: string): Promise<{ pinHash: string; pinSalt: string }> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const hashBytes = await derivePinHashBytes(pin, salt);
  return {
    pinHash: toBase64Url(hashBytes),
    pinSalt: toBase64Url(salt),
  };
}

function validatePinInput(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") {
    throw new StudentStoreError("El PIN debe tener entre 4 y 8 dígitos numéricos.", 400);
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!PIN_PATTERN.test(trimmed)) {
    throw new StudentStoreError("El PIN debe tener entre 4 y 8 dígitos numéricos.", 400);
  }
  return trimmed;
}

function toPublicStudent(student: StoredStudent): Student {
  return {
    rut: student.rut,
    name: student.name,
    email: student.email,
    active: student.active,
    hasPin: Boolean(student.pinHash && student.pinSalt),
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

export async function authenticateStudent(
  rut: string,
  pin?: unknown,
): Promise<{ status: "ok"; student: Student } | { status: "failed"; pinRequired: boolean }> {
  const canonical = normalizeRut(rut);
  if (!canonical) {
    return { status: "failed", pinRequired: false };
  }
  const port = await studentsPort();
  const stored = await port.get(canonical);
  if (!stored || !stored.active) {
    return { status: "failed", pinRequired: false };
  }

  const hasPin = Boolean(stored.pinHash && stored.pinSalt);
  if (hasPin) {
    if (typeof pin !== "string") {
      return { status: "failed", pinRequired: true };
    }
    const candidate = pin.trim();
    if (!PIN_PATTERN.test(candidate)) {
      return { status: "failed", pinRequired: true };
    }
    const saltBytes = fromBase64Url(stored.pinSalt!);
    const expectedHash = fromBase64Url(stored.pinHash!);
    if (!saltBytes || !expectedHash) {
      return { status: "failed", pinRequired: true };
    }
    const candidateHash = await derivePinHashBytes(candidate, saltBytes);
    if (!constantTimeEqualBytes(candidateHash, expectedHash)) {
      return { status: "failed", pinRequired: true };
    }
  }

  return { status: "ok", student: toPublicStudent(stored) };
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
  const pin = validatePinInput(input.pin);
  const pinData = pin ? await hashPin(pin) : { pinHash: null, pinSalt: null };

  const student: StoredStudent = {
    rut: canonicalRut,
    name,
    email,
    active,
    pinHash: pinData.pinHash,
    pinSalt: pinData.pinSalt,
    createdAt: Date.now(),
  };
  await port.put(student);
  return toPublicStudent(student);
}

export interface StudentPatch {
  name?: string;
  email?: string | null;
  active?: boolean;
  pin?: string | null;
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

  let pinHash = existing.pinHash ?? null;
  let pinSalt = existing.pinSalt ?? null;
  if (patch.pin !== undefined) {
    const validatedPin = validatePinInput(patch.pin);
    if (validatedPin === null) {
      pinHash = null;
      pinSalt = null;
    } else {
      const hashed = await hashPin(validatedPin);
      pinHash = hashed.pinHash;
      pinSalt = hashed.pinSalt;
    }
  }

  const updated: StoredStudent = {
    ...existing,
    name: patch.name !== undefined ? validateName(patch.name) : existing.name,
    email: patch.email !== undefined ? validateEmail(patch.email) : existing.email,
    active: patch.active !== undefined ? validateActive(patch.active, existing.active) : existing.active,
    pinHash,
    pinSalt,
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
  await ports.chatHistory.clearAll();
  await ports.students.ensureSeeded(SEED_STUDENTS);
}
