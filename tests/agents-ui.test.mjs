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
  { id: "tipos-control-consola", name: "Tipos, operadores, control de flujo y consola", linkClass: "neutral", known: true, missing: [] },
  { id: "arreglos-matrices", name: "Arreglos, matrices (matriz) y arreglos de objetos", linkClass: "bueno", known: false, missing: [] },
  { id: "colecciones-jcf", name: "Colecciones JCF (List, Set, Map; ArrayList, HashMap)", linkClass: "malo", known: false, missing: ["arreglos-matrices", "objetos-referencias-memoria"] },
  { id: "objetos-referencias-memoria", name: "Instanciación, referencias, null y GC", linkClass: "malo", known: false, missing: ["constructores-metodos-this"] },
];

const TRACE = [
  { agent: "orientador", phase: "monitor", text: "Consulta 1 recibida." },
  { agent: "tutor", phase: "analyze", text: "Concepto identificado: colecciones-jcf." },
  { agent: "orientador", phase: "plan", text: "SUGERIR_PRERREQUISITO|arreglos-matrices" },
  { agent: "modelo-estudiante", phase: "execute", text: "REGISTRAR_DUDA|colecciones-jcf" },
];

const RESPONSE = {
  answer: "Antes de colecciones conviene repasar arreglos y matrices.",
  concept: { id: "colecciones-jcf", name: "Colecciones JCF (List, Set, Map; ArrayList, HashMap)" },
  action: "SUGERIR_PRERREQUISITO",
  recommendation: { conceptId: "arreglos-matrices", name: "Arreglos, matrices (matriz) y arreglos de objetos", reason: "Es un prerrequisito pendiente." },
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
    domain: { course: "ICI 2241 Programación Avanzada", concepts: 22 },
  };
  assert.equal(agentsStatusLabel(null), "Agentes · comprobando");
  assert.equal(agentsStatusLabel(ready), "Agentes · 2/3 listos");
  assert.equal(agentsStatusLabel({ ok: false, error: "x" }), "Agentes no disponibles");
  assert.equal(agentsStatusTone(null), "checking");
  assert.equal(agentsStatusTone(ready), "online");
  assert.equal(agentsStatusTone({ ok: false, error: "x" }), "offline");
});

test("el mapa AHA usa las clases de enlace y lista los prerrequisitos faltantes", async () => {
  const { ConceptMap } = await load("/components/smae/concept-map.tsx");
  const html = render(ConceptMap, { concepts: CONCEPTS, currentId: "colecciones-jcf" });

  assert.match(html, /aria-label="Mapa de conceptos \(AHA\)"/);
  assert.match(html, /class="concept-link is-neutral"[^>]*>.*Tipos, operadores, control de flujo y consola.*ya estudiado/);
  assert.match(html, /class="concept-link is-bueno"[^>]*>.*Arreglos, matrices \(matriz\) y arreglos de objetos.*recomendado/);
  assert.match(html, /class="concept-link is-malo is-current"[^>]*>.*Colecciones JCF.*requiere: Arreglos, matrices \(matriz\) y arreglos de objetos, Instanciación, referencias, null y GC/);
  assert.match(html, /Instanciación, referencias, null y GC.*requiere: constructores-metodos-this/);
});

test("la traza MAPE-K es colapsable y muestra cada fase en español", async () => {
  const { MapekTrace } = await load("/components/smae/mapek-trace.tsx");
  const html = render(MapekTrace, { trace: TRACE });

  assert.match(html, /^<details class="mapek-trace">/);
  assert.doesNotMatch(html, /<details[^>]* open/);
  assert.match(html, /<summary>Traza MAPE-K · 4 pasos<\/summary>/);
  assert.equal((html.match(/class="mapek-agent"/g) ?? []).length, 3);
  assert.match(html, /orientador.*Monitorear.*Consulta 1 recibida.*Planificar.*SUGERIR_PRERREQUISITO\|arreglos-matrices/);
  assert.match(html, /modelo-estudiante.*Ejecutar.*REGISTRAR_DUDA\|colecciones-jcf/);
});

test("el resultado de los agentes muestra la acción, la recomendación, el mapa, las fuentes y la traza", async () => {
  const { AgentResult } = await load("/components/smae/agent-result.tsx");
  const html = render(AgentResult, { result: RESPONSE });

  assert.match(html, /Prerrequisito sugerido/);
  assert.match(html, /Arreglos, matrices \(matriz\) y arreglos de objetos.*Es un prerrequisito pendiente\./);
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

test("la administración en /admin conserva la prueba de agentes con AgentResult y la prueba de modelo", async () => {
  const adminPage = await readFile(new URL("../app/admin/page.tsx", import.meta.url), "utf8");
  const studentPage = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");

  assert.match(adminPage, /fetch\("\/api\/agents\/consulta"/);
  assert.match(adminPage, /studentId:\s*"admin-prueba"/);
  assert.match(adminPage, /fetch\("\/api\/chat"/);
  assert.match(adminPage, /<AgentResult\b/);
  assert.match(studentPage, /fetch\("\/api\/student\/consulta"/);
  assert.doesNotMatch(studentPage, /Chat directo/);
  assert.doesNotMatch(studentPage, /<AgentResult\b/);
});
