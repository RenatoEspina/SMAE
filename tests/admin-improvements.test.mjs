import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test, { after, beforeEach } from "node:test";
import { fileURLToPath } from "node:url";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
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

const load = (modulePath) => vite.ssrLoadModule(modulePath);
const render = (component, props) => renderToStaticMarkup(React.createElement(component, props));

beforeEach(async () => {
  process.env.APP_TOKEN = "clave-admin-s7";
  const store = await load("/lib/students/store.ts");
  await store.resetStudentsForTests();
});

function adminHeaders(extra = {}) {
  return {
    Authorization: "Bearer clave-admin-s7",
    "Content-Type": "application/json",
    ...extra,
  };
}

test("S7 (importación masiva CSV): POST /api/admin/students/import exige autorización, valida encabezado y límite de 500 filas, e importa filas válidas omitiendo inválidas y duplicadas", async () => {
  const { POST: importStudents } = await load("/app/api/admin/students/import/route.ts");
  const { GET: listStudents } = await load("/app/api/admin/students/route.ts");

  // 1. Unauthorized -> 401
  const unauth = await importStudents(
    new Request("http://localhost/api/admin/students/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ csv: "rut,nombre,correo\n15643335-3,Ana,ana@smae.cl" }),
    }),
  );
  assert.equal(unauth.status, 401);

  // 2. Invalid header -> 400
  const badHeader = await importStudents(
    new Request("http://localhost/api/admin/students/import", {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ csv: "id,full_name\n15643335-3,Ana" }),
    }),
  );
  assert.equal(badHeader.status, 400);

  // 3. More than 500 rows -> 400
  const tooManyRows = [
    "rut,nombre,correo",
    ...Array.from({ length: 501 }, (_, i) => `15643335-3,Estudiante ${i},e${i}@smae.cl`),
  ].join("\n");
  const overLimit = await importStudents(
    new Request("http://localhost/api/admin/students/import", {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ csv: tooManyRows }),
    }),
  );
  assert.equal(overLimit.status, 400);

  // 4. Valid comma-separated CSV with valid rows, invalid RUT, empty name, and duplicate RUT
  const csvComma = [
    "rut,nombre,correo",
    "12.345.678-5,Ana María Soto,ana@smae.cl",
    "15987654-3,Pedro Lagos,",
    "12.345.678-9,RUT Inválido,malo@smae.cl",
    "20456789-1,Duplicado Semilla,dup@smae.cl",
    "12345678-5,Ana Repetida,ana2@smae.cl",
    "999999-K,,sin-nombre@smae.cl",
  ].join("\n");

  const resComma = await importStudents(
    new Request("http://localhost/api/admin/students/import", {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ csv: csvComma }),
    }),
  );
  assert.equal(resComma.status, 200);
  const bodyComma = await resComma.json();
  assert.equal(bodyComma.created, 2);
  assert.equal(bodyComma.skipped.length, 4);
  assert.equal(bodyComma.skipped[0].line, 4);
  assert.equal(bodyComma.skipped[0].rut, "12.345.678-9");
  assert.equal(bodyComma.skipped[1].line, 5);
  assert.equal(bodyComma.skipped[1].rut, "20456789-1");
  assert.equal(bodyComma.skipped[2].line, 6);
  assert.equal(bodyComma.skipped[2].rut, "12345678-5");
  assert.equal(bodyComma.skipped[3].line, 7);
  assert.equal(bodyComma.skipped[3].rut, "999999-K");

  // 5. Semicolon-separated CSV without correo column
  const csvSemi = [
    "rut;nombre",
    "999999-K;Lucía Fernández",
  ].join("\n");
  const resSemi = await importStudents(
    new Request("http://localhost/api/admin/students/import", {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ csv: csvSemi }),
    }),
  );
  assert.equal(resSemi.status, 200);
  const bodySemi = await resSemi.json();
  assert.deepEqual(bodySemi, { created: 1, skipped: [] });

  // Verify persisted students via GET /api/admin/students
  const listRes = await listStudents(
    new Request("http://localhost/api/admin/students", { headers: adminHeaders() }),
  );
  const listData = await listRes.json();
  assert.ok(listData.students.some((s) => s.rut === "12345678-5" && s.name === "Ana María Soto"));
  assert.ok(listData.students.some((s) => s.rut === "15987654-3" && s.name === "Pedro Lagos" && s.email === null));
  assert.ok(listData.students.some((s) => s.rut === "999999-K" && s.name === "Lucía Fernández"));
});

test("S7 (errores visibles con estado y botón Reintentar): StudentsTable y CourseContentsPanel muestran el error con el código HTTP y botón Reintentar en vez de tabla vacía", async () => {
  const { StudentsTable } = await load("/components/admin/students-table.tsx");
  const { CourseContentsPanel } = await load("/components/admin/course-contents.tsx");

  const studentsErrorHtml = render(StudentsTable, {
    students: [],
    loadError: "No fue posible cargar los estudiantes (HTTP 503).",
    onRetry: () => {},
    busyRut: null,
    confirmingDeleteRut: null,
    confirmingResetRut: null,
    selectedProgressRut: null,
    selectedProgress: null,
    onEdit: () => {},
    onToggleActive: () => {},
    onRequestDelete: () => {},
    onConfirmDelete: () => {},
    onCancelDelete: () => {},
    onViewProgress: () => {},
    onCloseProgress: () => {},
    onRequestReset: () => {},
    onConfirmReset: () => {},
    onCancelReset: () => {},
  });

  assert.match(studentsErrorHtml, /HTTP 503/);
  assert.match(studentsErrorHtml, /<button[^>]*>[\s\S]*?Reintentar[\s\S]*?<\/button>/);
  assert.doesNotMatch(studentsErrorHtml, /No hay estudiantes registrados todavía/);

  const courseErrorHtml = render(CourseContentsPanel, {
    course: null,
    documents: [],
    selectedPartId: "",
    uploading: false,
    deletingId: null,
    strategy: "rag",
    savingStrategy: false,
    error: "",
    loadError: "No fue posible cargar los contenidos del curso (HTTP 502).",
    onRetry: () => {},
    onPartChange: () => {},
    onUpload: () => {},
    onDeleteDocument: () => {},
    onStrategyChange: () => {},
  });

  assert.match(courseErrorHtml, /HTTP 502/);
  assert.match(courseErrorHtml, /<button[^>]*>[\s\S]*?Reintentar[\s\S]*?<\/button>/);
});

test("S7 (PIN en tabla y formulario, Importar CSV y arquitectura en dos contenedores): StudentsTable muestra Con PIN / Sin PIN y Quitar PIN, y app/admin/estudiantes/page.tsx compone StudentsContainer y CourseContentsContainer", async () => {
  const { StudentsTable } = await load("/components/admin/students-table.tsx");

  const tableHtml = render(StudentsTable, {
    students: [
      {
        rut: "20456789-1",
        name: "Camila Con PIN",
        email: "camila@smae.cl",
        active: true,
        hasPin: true,
        createdAt: 1700000000000,
      },
      {
        rut: "19876543-3",
        name: "Matías Sin PIN",
        email: null,
        active: true,
        hasPin: false,
        createdAt: 1700000001000,
      },
    ],
    busyRut: null,
    confirmingDeleteRut: null,
    confirmingResetRut: null,
    selectedProgressRut: null,
    selectedProgress: null,
    onEdit: () => {},
    onClearPin: () => {},
    onToggleActive: () => {},
    onRequestDelete: () => {},
    onConfirmDelete: () => {},
    onCancelDelete: () => {},
    onViewProgress: () => {},
    onCloseProgress: () => {},
    onRequestReset: () => {},
    onConfirmReset: () => {},
    onCancelReset: () => {},
  });

  assert.match(tableHtml, /Con PIN/);
  assert.match(tableHtml, /Sin PIN/);
  assert.match(tableHtml, /Quitar PIN/);

  const pageSource = await readFile(path.join(root, "app/admin/estudiantes/page.tsx"), "utf8");
  const studentsContainerSource = await readFile(
    path.join(root, "components/admin/students-container.tsx"),
    "utf8",
  );
  const courseContainerSource = await readFile(
    path.join(root, "components/admin/course-contents-container.tsx"),
    "utf8",
  );

  // Thin page composes the two containers
  assert.match(pageSource, /StudentsContainer/);
  assert.match(pageSource, /CourseContentsContainer/);
  assert.ok(
    pageSource.split("\n").length <= 160,
    `app/admin/estudiantes/page.tsx debe ser una página delgada (actual: ${pageSource.split("\n").length} líneas)`,
  );

  // StudentsContainer owns student routes, CSV import, and PIN controls
  assert.match(studentsContainerSource, /\/api\/admin\/students/);
  assert.match(studentsContainerSource, /\/api\/admin\/students\/import/);
  assert.match(studentsContainerSource, /Importar CSV/);
  assert.match(studentsContainerSource, /Quitar PIN/);

  // CourseContentsContainer owns course, documents and knowledge routes
  assert.match(courseContainerSource, /\/api\/admin\/course/);
  assert.match(courseContainerSource, /\/api\/admin\/documents/);
  assert.match(courseContainerSource, /\/api\/admin\/knowledge/);
});
