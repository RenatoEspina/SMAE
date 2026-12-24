import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test, { after } from "node:test";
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

const SAMPLE_CONFIG = {
  provider: "vllm",
  model: "Qwen/Qwen3.5-0.8B",
  authRequired: true,
  models: ["Qwen/Qwen3.5-0.8B"],
  embedding: {
    enabled: true,
    provider: "ollama",
    model: "qwen3-embedding:4b",
  },
};

const SAMPLE_AGENTS_HEALTH = {
  ok: true,
  agents: [
    { name: "orientador", role: "adaptacion", ready: true },
    { name: "modelo-estudiante", role: "modelo-usuario", ready: true },
    { name: "tutor", role: "dominio", ready: true },
  ],
  domain: { course: "ICI 2241 Programación Avanzada", concepts: 22 },
};

const SAMPLE_COURSE = {
  course: "ICI 2241 Programación Avanzada",
  parts: [
    {
      id: "unidad-1",
      name: "Unidad 1: Introducción",
      documents: 2,
      concepts: [
        { id: "plataforma-java-compilacion", name: "Plataforma Java, bytecode y main" },
      ],
    },
    {
      id: "unidad-2",
      name: "Unidad 2: Clases",
      documents: 1,
      concepts: [
        { id: "tipos-control-consola", name: "Tipos, operadores, control de flujo y consola" },
        { id: "arreglos-matrices", name: "Arreglos, matrices (matriz) y arreglos de objetos" },
      ],
    },
  ],
};

const SAMPLE_STUDENTS = [
  {
    rut: "11111111-1",
    name: "Estudiante Demo",
    email: "demo@smae.cl",
    active: true,
    createdAt: 1700000000000,
  },
  {
    rut: "22333444-K",
    name: "Inactivo Prueba",
    email: null,
    active: false,
    createdAt: 1700000001000,
  },
];

const SAMPLE_DOCUMENTS = [
  {
    id: "doc-1111-2222-3333",
    name: "01-java-intro.pdf",
    partId: "unidad-1",
    pages: 12,
    chunks: 28,
    characters: 18400,
    embeddingModel: "qwen3-embedding:4b",
    createdAt: 1700000000000,
  },
];

test("use-admin-token centraliza la clave de administración y el encabezado Authorization Bearer", async () => {
  const { TOKEN_STORAGE_KEY, authHeaders, readStoredAdminToken, writeStoredAdminToken } = await load("/hooks/use-admin-token.ts");
  assert.equal(TOKEN_STORAGE_KEY, "llm-bridge.app-token");
  assert.deepEqual(authHeaders("clave-admin"), { Authorization: "Bearer clave-admin" });
  assert.deepEqual(authHeaders(""), {});

  const memory = new Map();
  const fakeStorage = {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => memory.set(key, value),
    removeItem: (key) => memory.delete(key),
  };
  writeStoredAdminToken("mi-token", fakeStorage);
  assert.equal(readStoredAdminToken(fakeStorage), "mi-token");
  writeStoredAdminToken("", fakeStorage);
  assert.equal(readStoredAdminToken(fakeStorage), "");
});

test("las tarjetas de estado en /admin muestran vLLM y su modelo, embeddings, los 3 agentes con sus roles y el curso", async () => {
  const { AdminStatusCards } = await load("/components/admin/status-cards.tsx");
  const html = render(AdminStatusCards, {
    status: "online",
    config: SAMPLE_CONFIG,
    embeddingAvailable: true,
    agentsHealth: SAMPLE_AGENTS_HEALTH,
    course: SAMPLE_COURSE,
  });

  assert.match(html, /vLLM/);
  assert.match(html, /Qwen\/Qwen3\.5-0\.8B/);
  assert.match(html, /qwen3-embedding:4b/);
  assert.match(html, /embeddings disponibles/);
  assert.match(html, /orientador[\s\S]*?adaptacion/);
  assert.match(html, /modelo-estudiante[\s\S]*?modelo-usuario/);
  assert.match(html, /tutor[\s\S]*?dominio/);
  assert.match(html, /ICI 2241 Programación Avanzada/);
  assert.match(html, /Unidad 1: Introducción/);
});

test("el panel de comandos en /admin lista comandos.fish e indica que el gestor web no inicia procesos", async () => {
  const { AdminCommandsPanel } = await load("/components/admin/commands-panel.tsx");
  const html = render(AdminCommandsPanel, {});

  for (const subcommand of ["vllm", "agentes", "agentes-stop", "agentes-status", "status", "stop"]) {
    assert.match(html, new RegExp(`\\.\\/comandos\\.fish ${subcommand}\\b`));
  }
  assert.match(html, /no puede iniciar|no inicia procesos/i);
});

test("app/admin/page.tsx incluye Probar modelo, Probar consulta de agentes con admin-prueba y enlace a /admin/estudiantes", async () => {
  const adminPage = await readFile(path.join(root, "app/admin/page.tsx"), "utf8");

  assert.match(adminPage, /\/api\/health/);
  assert.match(adminPage, /\/api\/config/);
  assert.match(adminPage, /\/api\/admin\/course/);
  assert.match(adminPage, /Probar modelo/);
  assert.match(adminPage, /\/api\/chat/);
  assert.match(adminPage, /mode:\s*"none"/);
  assert.match(adminPage, /Probar consulta de agentes/);
  assert.match(adminPage, /\/api\/agents\/consulta/);
  assert.match(adminPage, /admin-prueba/);
  assert.match(adminPage, /AgentResult/);
  assert.match(adminPage, /\/admin\/estudiantes/);
});

test("la tabla de estudiantes muestra RUT formateado, nombre, correo, estado activo y acciones con confirmación", async () => {
  const { StudentsTable } = await load("/components/admin/students-table.tsx");
  const html = render(StudentsTable, {
    students: SAMPLE_STUDENTS,
    busyRut: null,
    confirmingDeleteRut: "11111111-1",
    confirmingResetRut: "22333444-K",
    selectedProgressRut: "11111111-1",
    selectedProgress: {
      course: "ICI 2241 Programación Avanzada",
      known: 1,
      total: 3,
      parts: [
        {
          id: "unidad-1",
          name: "Unidad 1: Introducción",
          concepts: [
            { id: "plataforma-java-compilacion", name: "Plataforma Java, bytecode y main", partId: "unidad-1", linkClass: "neutral", known: true, missing: [] },
          ],
        },
      ],
    },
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

  assert.match(html, /11\.111\.111-1/);
  assert.match(html, /Estudiante Demo/);
  assert.match(html, /demo@smae\.cl/);
  assert.match(html, /22\.333\.444-K/);
  assert.match(html, /Inactivo Prueba/);
  assert.match(html, /Activo/);
  assert.match(html, /Inactivo/);
  assert.match(html, /Ver progreso/);
  assert.match(html, /Reiniciar progreso/);
  assert.match(html, /Confirmar eliminación/);
  assert.match(html, /Confirmar reinicio/);
  assert.match(html, /Unidad 1: Introducción/);
});

test("el panel Contenidos del curso muestra las partes, el formulario con select de parte, los documentos y el selector RAG/CAG", async () => {
  const { CourseContentsPanel } = await load("/components/admin/course-contents.tsx");
  const html = render(CourseContentsPanel, {
    course: SAMPLE_COURSE,
    documents: SAMPLE_DOCUMENTS,
    selectedPartId: "unidad-1",
    uploading: false,
    deletingId: null,
    strategy: "rag",
    savingStrategy: false,
    error: "",
    onPartChange: () => {},
    onUpload: () => {},
    onDeleteDocument: () => {},
    onStrategyChange: () => {},
  });

  assert.match(html, /Contenidos del curso/);
  assert.match(html, /Unidad 1: Introducción/);
  assert.match(html, /Plataforma Java, bytecode y main/);
  assert.match(html, /Tipos, operadores, control de flujo y consola/);
  assert.match(html, /<select\b/);
  assert.match(html, /type="file"/);
  assert.match(html, /01-java-intro\.pdf/);
  assert.match(html, /RAG/);
  assert.match(html, /CAG/);
});

test("app/admin/estudiantes/page.tsx consume las rutas de estudiantes, progreso, curso, documentos y conocimiento y enlaza a /admin", async () => {
  const page = await readFile(path.join(root, "app/admin/estudiantes/page.tsx"), "utf8");

  assert.match(page, /\/api\/admin\/students/);
  assert.match(page, /\/progress/);
  assert.match(page, /\/api\/admin\/course/);
  assert.match(page, /\/api\/admin\/documents/);
  assert.match(page, /\/api\/admin\/knowledge/);
  assert.match(page, /href=["']\/admin["']/);
});
