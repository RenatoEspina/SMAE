import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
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

const load = (path) => vite.ssrLoadModule(path);
const render = (component, props) => renderToStaticMarkup(React.createElement(component, props));

const CONCEPTS = [
  { id: "variables", name: "Variables", linkClass: "neutral", known: true, missing: [] },
  { id: "condicionales", name: "Condicionales", linkClass: "bueno", known: false, missing: [] },
  { id: "funciones", name: "Funciones", linkClass: "malo", known: false, missing: ["condicionales", "bucles"] },
  { id: "bucles", name: "Bucles", linkClass: "malo", known: false, missing: ["condicionales"] },
];

const TRACE = [
  { agent: "orientador", phase: "monitor", text: "Consulta 1 recibida." },
  { agent: "tutor", phase: "analyze", text: "Concepto identificado: funciones." },
  { agent: "orientador", phase: "plan", text: "SUGERIR_PRERREQUISITO|condicionales" },
  { agent: "modelo-estudiante", phase: "execute", text: "REGISTRAR_DUDA|funciones" },
];

const RESPONSE = {
  answer: "Antes de funciones conviene repasar condicionales.",
  concept: { id: "funciones", name: "Funciones" },
  action: "SUGERIR_PRERREQUISITO",
  recommendation: { conceptId: "condicionales", name: "Condicionales", reason: "Es un prerrequisito pendiente." },
  concepts: CONCEPTS,
  sources: [{ documentId: "doc-1", documentName: "guia.pdf", page: 2, chunkId: "doc-1-0", snippet: "…", score: 0.5 }],
  ragUsed: true,
  trace: TRACE,
  consultation: 3,
};

test("parseConsultaResponse acepta el cuerpo C1 y descarta elementos inválidos", async () => {
  const { parseConsultaResponse } = await load("/lib/agents/parse.ts");
  assert.deepEqual(parseConsultaResponse(RESPONSE), RESPONSE);

  const noisy = parseConsultaResponse({
    ...RESPONSE,
    concepts: [...CONCEPTS, { id: "x", name: "X", linkClass: "azul" }, null],
    trace: [...TRACE, { agent: "tutor", phase: "dormir", text: "?" }],
    sources: [{ documentName: "sin id" }],
  });
  assert.equal(noisy.concepts.length, CONCEPTS.length);
  assert.equal(noisy.trace.length, TRACE.length);
  assert.deepEqual(noisy.sources, []);

  assert.equal(parseConsultaResponse({ answer: "sin acción" }), null);
  assert.equal(parseConsultaResponse("texto"), null);
});

test("la traza MAPE-K se agrupa por agente en el orden en que actuaron", async () => {
  const { groupTraceByAgent } = await load("/lib/agents/parse.ts");
  assert.deepEqual(groupTraceByAgent(TRACE), [
    { agent: "orientador", steps: [TRACE[0], TRACE[2]] },
    { agent: "tutor", steps: [TRACE[1]] },
    { agent: "modelo-estudiante", steps: [TRACE[3]] },
  ]);
});

test("el estado de los agentes distingue comprobando, listos y no disponibles", async () => {
  const { agentsStatusLabel, agentsStatusTone } = await load("/lib/ui/agents-view.ts");
  const ready = {
    ok: true,
    agents: [
      { name: "orientador", role: "adaptacion", ready: true },
      { name: "modelo-estudiante", role: "modelo-usuario", ready: true },
      { name: "tutor", role: "dominio", ready: false },
    ],
    domain: { course: "Fundamentos de Programación", concepts: 8 },
  };
  assert.equal(agentsStatusLabel(null), "Agentes · comprobando");
  assert.equal(agentsStatusLabel(ready), "Agentes · 2/3 listos");
  assert.equal(agentsStatusLabel({ ok: false, error: "x" }), "Agentes no disponibles");
  assert.equal(agentsStatusTone(null), "checking");
  assert.equal(agentsStatusTone(ready), "online");
  assert.equal(agentsStatusTone({ ok: false, error: "x" }), "offline");
});

test("el identificador de estudiante se reutiliza o se genera y se guarda", async () => {
  const { STUDENT_STORAGE_KEY, generateStudentId, resolveStudentId } = await load("/lib/agents/student.ts");
  const storage = (initial) => {
    const values = new Map(initial === undefined ? [] : [[STUDENT_STORAGE_KEY, initial]]);
    return { values, getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  };

  const existing = storage("ana_perez-01");
  assert.equal(resolveStudentId(existing), "ana_perez-01");

  for (const initial of [undefined, "no válido", "ab"]) {
    const store = storage(initial);
    const id = resolveStudentId(store);
    assert.match(id, /^estudiante-[A-Za-z0-9]{8}$/);
    assert.equal(store.values.get(STUDENT_STORAGE_KEY), id);
  }
  assert.match(generateStudentId(), /^[A-Za-z0-9_-]{3,80}$/);
});

test("resolveStudentId no falla si el almacenamiento lanza excepciones y devuelve un id generado", async () => {
  const { resolveStudentId, isValidStudentId } = await load("/lib/agents/student.ts");
  const throwingStorage = {
    getItem() {
      const err = new Error("SecurityError: access denied");
      err.name = "SecurityError";
      throw err;
    },
    setItem() {
      const err = new Error("QuotaExceededError: quota exceeded");
      err.name = "QuotaExceededError";
      throw err;
    },
  };
  const id = resolveStudentId(throwingStorage);
  assert.match(id, /^estudiante-[A-Za-z0-9]{8}$/);
  assert.equal(isValidStudentId(id), true);

  const writeFailingStorage = {
    getItem() { return null; },
    setItem() {
      const err = new Error("QuotaExceededError: quota exceeded");
      err.name = "QuotaExceededError";
      throw err;
    },
  };
  const id2 = resolveStudentId(writeFailingStorage);
  assert.match(id2, /^estudiante-[A-Za-z0-9]{8}$/);
  assert.equal(isValidStudentId(id2), true);
});

test("el mapa AHA usa las clases de enlace y lista los prerrequisitos faltantes", async () => {
  const { ConceptMap } = await load("/components/smae/concept-map.tsx");
  const html = render(ConceptMap, { concepts: CONCEPTS, currentId: "funciones" });

  assert.match(html, /aria-label="Mapa de conceptos \(AHA\)"/);
  assert.match(html, /class="concept-link is-neutral"[^>]*>.*Variables.*ya estudiado/);
  assert.match(html, /class="concept-link is-bueno"[^>]*>.*Condicionales.*recomendado/);
  assert.match(html, /class="concept-link is-malo is-current"[^>]*>.*Funciones.*requiere: Condicionales, Bucles/);
  assert.match(html, /Bucles.*requiere: Condicionales/);
});

test("la traza MAPE-K es colapsable y muestra cada fase en español", async () => {
  const { MapekTrace } = await load("/components/smae/mapek-trace.tsx");
  const html = render(MapekTrace, { trace: TRACE });

  assert.match(html, /^<details class="mapek-trace">/);
  assert.doesNotMatch(html, /<details[^>]* open/);
  assert.match(html, /<summary>Traza MAPE-K · 4 pasos<\/summary>/);
  assert.equal((html.match(/class="mapek-agent"/g) ?? []).length, 3);
  assert.match(html, /orientador.*Monitorear.*Consulta 1 recibida.*Planificar.*SUGERIR_PRERREQUISITO\|condicionales/);
  assert.match(html, /modelo-estudiante.*Ejecutar.*REGISTRAR_DUDA\|funciones/);
});

test("el resultado de los agentes muestra la acción, la recomendación, el mapa, las fuentes y la traza", async () => {
  const { AgentResult } = await load("/components/smae/agent-result.tsx");
  const html = render(AgentResult, { result: RESPONSE });

  assert.match(html, /Prerrequisito sugerido/);
  assert.match(html, /Condicionales.*Es un prerrequisito pendiente\./);
  assert.match(html, /consulta #3/);
  assert.match(html, /RAG · documentos consultados/);
  assert.match(html, /class="concept-map"/);
  assert.match(html, /class="source-pill"[^>]*>.*guia\.pdf · p\. 2/);
  assert.match(html, /class="mapek-trace"/);

  const direct = render(AgentResult, {
    result: { ...RESPONSE, action: "RESPONDER", recommendation: null, ragUsed: false, sources: [] },
  });
  assert.match(direct, /Respuesta directa/);
  assert.match(direct, /sin RAG/);
  assert.doesNotMatch(direct, /Fuentes consultadas/);
});

test("las fuentes del chat directo conservan su formato", async () => {
  const { SourcePills } = await load("/components/smae/source-pills.tsx");
  const html = render(SourcePills, {
    sources: [
      { documentId: "a", documentName: "uno.pdf", page: 1, pageEnd: 3, chunkId: "a-0", snippet: "" },
      { documentId: "a", documentName: "uno.pdf", page: 1, pageEnd: 3, chunkId: "a-0", snippet: "" },
      { documentId: "b", documentName: "dos.pdf", page: 4, chunkId: "b-0", snippet: "" },
    ],
  });
  assert.match(html, /aria-label="Fuentes consultadas"/);
  assert.equal((html.match(/class="source-pill"/g) ?? []).length, 2);
  assert.match(html, /uno\.pdf · p\. 1-3/);
  assert.match(html, /dos\.pdf · p\. 4</);
  assert.equal(render(SourcePills, { sources: [] }), "");
});

test("page.tsx ofrece el modo Agentes SMAE por defecto y conserva el chat directo", async () => {
  const page = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
  assert.match(page, /useState<AttentionMode>\("agents"\)/);
  assert.match(page, /Agentes SMAE/);
  assert.match(page, /Chat directo/);
  assert.match(page, /fetch\("\/api\/agents\/consulta"/);
  assert.match(page, /fetch\("\/api\/chat"/);
  assert.match(page, /resolveStudentId\(window\.localStorage\)/);
  assert.match(page, /<AgentsStatusPill health=\{agentsHealth\} \/>/);
  assert.match(page, /<AgentResult result=\{message\.agent\} \/>/);
});
