import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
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

const SAMPLE_PROGRESS = {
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
    {
      id: "unidad-2",
      name: "Unidad 2: Clases",
      concepts: [
        { id: "tipos-control-consola", name: "Tipos, operadores, control de flujo y consola", partId: "unidad-2", linkClass: "bueno", known: false, missing: [] },
        {
          id: "arreglos-matrices",
          name: "Arreglos, matrices (matriz) y arreglos de objetos",
          partId: "unidad-2",
          linkClass: "malo",
          known: false,
          missing: ["plataforma-java-compilacion", "tipos-control-consola"],
        },
      ],
    },
  ],
};

test("el tema en globals.css aplica la paleta blanca y azul y elimina la paleta oscura anterior", async () => {
  const css = await readFile(path.join(root, "app/globals.css"), "utf8");

  assert.match(css, /--background:\s*#(ffffff|f8fafc)/i);
  assert.match(css, /--card:\s*#ffffff/i);
  assert.match(css, /--primary:\s*#(1d4ed8|2563eb)/i);
  assert.doesNotMatch(css, /#0b0d0e/i);
  assert.doesNotMatch(css, /#d6f58a/i);
  assert.doesNotMatch(css, /#141817/i);
});

test("la validación cliente de RUT acepta formatos chilenos con módulo 11 y formatea con puntos", async () => {
  const { validateRutInput, formatRutDisplay } = await load("/lib/ui/rut.ts");

  assert.deepEqual(validateRutInput("12.345.678-5"), {
    valid: true,
    canonical: "12345678-5",
    display: "12.345.678-5",
    feedback: null,
  });
  assert.deepEqual(validateRutInput("12345678-5"), {
    valid: true,
    canonical: "12345678-5",
    display: "12.345.678-5",
    feedback: null,
  });
  assert.deepEqual(validateRutInput("22333444k"), {
    valid: true,
    canonical: "22333444-K",
    display: "22.333.444-K",
    feedback: null,
  });

  const invalidDv = validateRutInput("12.345.678-9");
  assert.equal(invalidDv.valid, false);
  assert.match(invalidDv.feedback ?? "", /12\.345\.678-5|dígito verificador|formato/i);

  assert.equal(formatRutDisplay("20456789-1"), "20.456.789-1");
  assert.equal(formatRutDisplay("9876543-2"), "9.876.543-2");
});

test("la validación cliente de RUT coincide con la del servidor (lib/students/rut.ts)", async () => {
  const { validateRutInput, formatRutDisplay } = await load("/lib/ui/rut.ts");
  const { normalizeRut, formatRut } = await load("/lib/students/rut.ts");

  for (const input of [
    "12.345.678-5", "12345678-5", "123456785", "22.333.444-k", "999.999-K", "999999-K",
    "12.345.678-9", "12345678-K", "00000000-0", "12.34.5678-5", "123-4", "abc", "12.345.678--5",
  ]) {
    const result = validateRutInput(input);
    const canonical = normalizeRut(input);
    assert.equal(result.valid, canonical !== null, `Validez distinta para ${input}`);
    assert.equal(result.canonical, canonical, `Forma canónica distinta para ${input}`);
    if (canonical) assert.equal(result.display, formatRut(canonical));
  }
  assert.equal(formatRutDisplay("999999-K"), "999.999-K");
});

test("el panel Tu progreso muestra un aviso en vez de quedarse cargando cuando el progreso no está disponible", async () => {
  const { StudentProgressPanel } = await load("/components/student/progress-panel.tsx");

  const loadingHtml = render(StudentProgressPanel, { progress: null });
  assert.match(loadingHtml, /Cargando el estado de avance/);

  const errorHtml = render(StudentProgressPanel, {
    progress: null,
    error: "No fue posible obtener tu progreso en este momento.",
  });
  assert.match(errorHtml, /No fue posible obtener tu progreso en este momento\./);
  assert.doesNotMatch(errorHtml, /Cargando el estado de avance/);
});

test("app/page.tsx guarda el error de GET /api/student/progress para el panel Tu progreso", async () => {
  const page = await readFile(path.join(root, "app/page.tsx"), "utf8");
  assert.match(page, /<StudentProgressPanel progress=\{progress\} error=\{progressError\}/);
  assert.match(page, /setProgressError\(/);
});

test("el formulario de ingreso por RUT muestra la pista 12.345.678-5, retroalimentación de formato y errores del servidor", async () => {
  const { StudentLoginForm } = await load("/components/student/login-form.tsx");

  const initialHtml = render(StudentLoginForm, {
    rut: "",
    loading: false,
    error: "",
    onRutChange: () => {},
    onSubmit: () => {},
  });
  assert.match(initialHtml, /12\.345\.678-5/);
  assert.match(initialHtml, /RUT/i);

  const feedbackHtml = render(StudentLoginForm, {
    rut: "12.345.678-9",
    loading: false,
    error: "",
    onRutChange: () => {},
    onSubmit: () => {},
  });
  assert.match(feedbackHtml, /aria-invalid="true"/);
  assert.match(feedbackHtml, /dígito verificador|formato/i);

  const serverError = "No fue posible iniciar sesión con ese RUT.";
  const errorHtml = render(StudentLoginForm, {
    rut: "12.345.678-5",
    loading: false,
    error: serverError,
    onRutChange: () => {},
    onSubmit: () => {},
  });
  assert.ok(errorHtml.includes(serverError));
  assert.match(errorHtml, /role="alert"/);
});

test("el encabezado estudiantil muestra SMAE, el nombre, el RUT con puntos y Cerrar sesión", async () => {
  const { StudentHeader } = await load("/components/student/student-header.tsx");
  const html = render(StudentHeader, {
    student: {
      rut: "20456789-1",
      rutDisplay: "20.456.789-1",
      name: "Camila Rojas Soto",
    },
    loggingOut: false,
    onLogout: () => {},
  });

  assert.match(html, /SMAE/);
  assert.match(html, /Camila Rojas Soto/);
  assert.match(html, /20\.456\.789-1/);
  assert.match(html, /Cerrar sesión/);
});

test("la respuesta del chat estudiantil muestra el texto, la recomendación y las fuentes con documento y página", async () => {
  const { StudentChatAnswer } = await load("/components/student/chat-answer.tsx");
  const html = render(StudentChatAnswer, {
    answer: "javac compila un archivo .java a bytecode para la JVM.",
    concept: { id: "plataforma-java-compilacion", name: "Plataforma Java, bytecode y main", partId: "unidad-1" },
    recommendation: {
      conceptId: "tipos-control-consola",
      name: "Tipos, operadores, control de flujo y consola",
      reason: "Ya dominas la plataforma Java y estás listo para tipos y control de flujo.",
    },
    sources: [
      { documentName: "01-java-intro.pdf", page: 4, pageEnd: 5, snippet: "Compilación con javac y JVM" },
      { documentName: "ejercicios.pdf", page: 2, snippet: "Ejemplos básicos" },
    ],
  });

  assert.match(html, /javac compila un archivo \.java a bytecode para la JVM\./);
  assert.match(html, /Te recomendamos estudiar: Tipos, operadores, control de flujo y consola/);
  assert.match(html, /Ya dominas la plataforma Java y estás listo para tipos y control de flujo\./);
  assert.match(html, /01-java-intro\.pdf · p\. 4-5/);
  assert.match(html, /ejercicios\.pdf · p\. 2/);
});

test("el panel Tu progreso agrupa por parte y usa las etiquetas Recomendado, Estudiado y Bloqueado con Requiere", async () => {
  const { StudentProgressPanel } = await load("/components/student/progress-panel.tsx");
  const html = render(StudentProgressPanel, { progress: SAMPLE_PROGRESS });

  assert.match(html, /Tu progreso/);
  assert.match(html, /ICI 2241 Programación Avanzada/);
  assert.match(html, /Unidad 1: Introducción/);
  assert.match(html, /Unidad 2: Clases/);
  assert.match(html, /Plataforma Java, bytecode y main[\s\S]*?Estudiado/);
  assert.match(html, /Tipos, operadores, control de flujo y consola[\s\S]*?Recomendado/);
  assert.match(html, /Arreglos, matrices \(matriz\) y arreglos de objetos[\s\S]*?Bloqueado/);
  assert.match(html, /Requiere: Plataforma Java, bytecode y main, Tipos, operadores, control de flujo y consola/);
});

test("app/page.tsx consume /api/session, /api/student/consulta y /api/student/progress", async () => {
  const page = await readFile(path.join(root, "app/page.tsx"), "utf8");

  assert.match(page, /\/api\/session/);
  assert.match(page, /method:\s*"POST"/);
  assert.match(page, /method:\s*"DELETE"/);
  assert.match(page, /\/api\/student\/consulta/);
  assert.match(page, /\/api\/student\/progress/);
  assert.match(page, /\.progress/);
});

test("app/page.tsx y components/student/* no contienen elementos ni términos prohibidos", async () => {
  const studentDir = path.join(root, "components/student");
  const entries = await readdir(studentDir);
  const studentFiles = entries
    .filter((name) => name.endsWith(".ts") || name.endsWith(".tsx"))
    .map((name) => path.join(studentDir, name));

  const filesToCheck = [path.join(root, "app/page.tsx"), ...studentFiles];
  assert.ok(studentFiles.length >= 4, "debe haber componentes de presentación en components/student/*");

  const forbiddenPatterns = [
    { label: "Chat directo", pattern: /Chat directo/i },
    { label: "selector de modo", pattern: /attentionMode|Modo de atención|knowledgeMode|Modo de conocimiento/i },
    { label: "selector de modelo", pattern: /selectedModel|handleModelChange/i },
    { label: "carga de archivos", pattern: /type=["']file["']|Agregar PDF|\/api\/documents/i },
    { label: "diálogo de token", pattern: /showTokenDialog|Clave del gateway|APP_TOKEN|TOKEN_STORAGE_KEY/i },
    { label: "nombres de agentes", pattern: /\b(orientador|modelo-estudiante|tutor)\b/i },
    { label: "palabra agente/agentes", pattern: /\bagentes?\b/i },
    { label: "MAPE-K", pattern: /mape-?k/i },
    { label: "trazas", pattern: /\b(trace|traza|MapekTrace)\b/i },
    { label: "enlace a /admin", pattern: /\/admin\b/i },
  ];

  for (const filePath of filesToCheck) {
    const content = await readFile(filePath, "utf8");
    const rel = path.relative(root, filePath);
    for (const { label, pattern } of forbiddenPatterns) {
      assert.doesNotMatch(content, pattern, `${rel} no debe incluir ${label}`);
    }
  }
});
