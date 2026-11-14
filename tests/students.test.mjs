import assert from "node:assert/strict";
import test, { after, beforeEach } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const vite = await createServer({
  appType: "custom",
  configFile: false,
  root,
  resolve: { alias: { "@": root } },
  server: { middlewareMode: true },
});

after(async () => vite.close());

beforeEach(async () => {
  try {
    const store = await vite.ssrLoadModule("/lib/students/store.ts");
    await store.resetStudentsForTests?.();
  } catch {
    // Module may not exist yet during RED phase.
  }
});

test("normalizeRut e isValidRut aceptan RUT con puntos, sin puntos y con dígito K o 0", async () => {
  const { normalizeRut, isValidRut } = await vite.ssrLoadModule("/lib/students/rut.ts");

  assert.equal(normalizeRut("12.345.678-5"), "12345678-5");
  assert.equal(normalizeRut("12345678-5"), "12345678-5");
  assert.equal(normalizeRut("123456785"), "12345678-5");
  assert.equal(normalizeRut("  19.876.543-0 "), "19876543-0");
  assert.equal(normalizeRut("22.333.444-k"), "22333444-K");
  assert.equal(normalizeRut("22333444K"), "22333444-K");

  assert.equal(isValidRut("11.111.111-1"), true);
  assert.equal(isValidRut("22333444-k"), true);
});

test("normalizeRut e isValidRut rechazan dígitos verificadores incorrectos y formatos inválidos", async () => {
  const { normalizeRut, isValidRut } = await vite.ssrLoadModule("/lib/students/rut.ts");

  for (const invalid of [
    "",
    "   ",
    "12.345.678-9",
    "12345678-K",
    "22333444-0",
    "12.34.5678-5",
    "123-4",
    "00000000-0",
    "abc",
    "12.345.678--5",
  ]) {
    assert.equal(normalizeRut(invalid), null, `Debió rechazar: ${invalid}`);
    assert.equal(isValidRut(invalid), false, `Debió rechazar: ${invalid}`);
  }
});

test("formatRut formatea el RUT con puntos y guion en mayúscula", async () => {
  const { formatRut } = await vite.ssrLoadModule("/lib/students/rut.ts");

  assert.equal(formatRut("12345678-5"), "12.345.678-5");
  assert.equal(formatRut("123456785"), "12.345.678-5");
  assert.equal(formatRut("22333444-k"), "22.333.444-K");
  assert.equal(formatRut("11.111.111-1"), "11.111.111-1");
});

test("el almacén de estudiantes inicia con los seis estudiantes de prueba de S3", async () => {
  const { listStudents, getStudent } = await vite.ssrLoadModule("/lib/students/store.ts");

  const students = await listStudents();
  assert.equal(students.length, 6);
  assert.deepEqual(
    students.map((s) => ({ rut: s.rut, name: s.name, active: s.active })),
    [
      { rut: "11111111-1", name: "Estudiante Demo", active: true },
      { rut: "20456789-1", name: "Camila Rojas Soto", active: true },
      { rut: "19876543-0", name: "Matías González Pérez", active: true },
      { rut: "21345678-4", name: "Valentina Muñoz Díaz", active: true },
      { rut: "18765432-7", name: "Benjamín Silva Torres", active: true },
      { rut: "22333444-K", name: "Inactivo Prueba", active: false },
    ],
  );

  const camila = await getStudent("20.456.789-1");
  assert.equal(camila?.rut, "20456789-1");
  assert.equal(camila?.name, "Camila Rojas Soto");
  assert.equal(await getStudent("12345678-9"), null);
});

test("createStudent crea estudiantes válidos y rechaza RUT duplicado, RUT inválido, nombre o correo inválidos", async () => {
  const { createStudent, getStudent } = await vite.ssrLoadModule("/lib/students/store.ts");

  const created = await createStudent({
    rut: "12.345.678-5",
    name: "  Javiera Morales  ",
    email: "javiera@ejemplo.cl",
  });
  assert.equal(created.rut, "12345678-5");
  assert.equal(created.name, "Javiera Morales");
  assert.equal(created.email, "javiera@ejemplo.cl");
  assert.equal(created.active, true);
  assert.equal(typeof created.createdAt, "number");
  assert.equal((await getStudent("123456785"))?.name, "Javiera Morales");

  await assert.rejects(
    () => createStudent({ rut: "12345678-5", name: "Otra Persona" }),
    (err) => err.status === 409 && /ya existe/i.test(err.message),
  );

  await assert.rejects(
    () => createStudent({ rut: "12345678-9", name: "RUT Malo" }),
    (err) => err.status === 400 && /RUT no es válido/i.test(err.message),
  );

  await assert.rejects(
    () => createStudent({ rut: "15987654-3", name: "   " }),
    (err) => err.status === 400 && /nombre/i.test(err.message),
  );

  await assert.rejects(
    () => createStudent({ rut: "15987654-3", name: "a".repeat(121) }),
    (err) => err.status === 400 && /120/i.test(err.message),
  );

  await assert.rejects(
    () => createStudent({ rut: "15987654-3", name: "Nombre Válido", email: "correo-invalido" }),
    (err) => err.status === 400 && /correo/i.test(err.message),
  );
});

test("updateStudent y deleteStudent actualizan y eliminan estudiantes existentes", async () => {
  const { updateStudent, deleteStudent, getStudent } = await vite.ssrLoadModule("/lib/students/store.ts");

  const updated = await updateStudent("22.333.444-k", {
    name: "Estudiante Reactivado",
    email: "reactivado@curso.cl",
    active: true,
  });
  assert.equal(updated.rut, "22333444-K");
  assert.equal(updated.name, "Estudiante Reactivado");
  assert.equal(updated.email, "reactivado@curso.cl");
  assert.equal(updated.active, true);

  await assert.rejects(
    () => updateStudent("12.345.678-5", { name: "No Existe" }),
    (err) => err.status === 404 && /no existe/i.test(err.message),
  );

  assert.equal(await deleteStudent("22.333.444-K"), true);
  assert.equal(await getStudent("22333444-K"), null);
  assert.equal(await deleteStudent("22333444-K"), false);
});
