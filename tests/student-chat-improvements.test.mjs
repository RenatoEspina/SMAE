import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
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
  process.env.SMAE_SESSION_SECRET = "secreto-pruebas-chat-mejoras-1234567890";
  delete process.env.APP_TOKEN;
  const store = await load("/lib/students/store.ts");
  await store.resetStudentsForTests();
  try {
    const client = await load("/lib/agents/client.ts");
    client.clearDomainCache?.();
  } catch {
    // Ignore
  }
});

async function startStub(handler) {
  const requests = [];
  const server = createHttpServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => {
      raw += chunk;
    });
    request.on("end", () => {
      requests.push({
        method: request.method,
        url: request.url,
        body: raw ? JSON.parse(raw) : null,
      });
      handler(request, response);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  };
}

function sendJson(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(typeof body === "string" ? body : JSON.stringify(body));
}

const DOMAIN_FIXTURE = {
  course: "ICI 2241 Programación Avanzada",
  parts: [
    {
      id: "unidad-1",
      name: "Unidad 1: Introducción",
      concepts: [
        { id: "plataforma-java-compilacion", name: "Plataforma Java, bytecode y main" },
      ],
    },
    {
      id: "unidad-2",
      name: "Unidad 2: Clases",
      concepts: [
        { id: "tipos-control-consola", name: "Tipos, operadores, control de flujo y consola" },
        { id: "arreglos-matrices", name: "Arreglos, matrices (matriz) y arreglos de objetos" },
      ],
    },
  ],
};

function makeConsultaPayload(answer = "Respuesta sobre el tema.") {
  return {
    answer,
    concept: { id: "plataforma-java-compilacion", name: "Plataforma Java, bytecode y main", partId: "unidad-1" },
    action: "RECOMENDAR_CONCEPTO",
    recommendation: {
      conceptId: "tipos-control-consola",
      name: "Tipos, operadores, control de flujo y consola",
      reason: "Ya comprendes la plataforma Java y puedes avanzar a tipos y control de flujo.",
    },
    concepts: [
      { id: "plataforma-java-compilacion", name: "Plataforma Java, bytecode y main", partId: "unidad-1", linkClass: "neutral", known: true, missing: [] },
      { id: "tipos-control-consola", name: "Tipos, operadores, control de flujo y consola", partId: "unidad-2", linkClass: "bueno", known: false, missing: [] },
      { id: "arreglos-matrices", name: "Arreglos, matrices (matriz) y arreglos de objetos", partId: "unidad-2", linkClass: "malo", known: false, missing: ["tipos-control-consola"] },
    ],
    sources: [
      {
        documentId: "doc-1",
        documentName: "guia-unidad-1.pdf",
        page: 2,
        pageEnd: 3,
        chunkId: "doc-1-0",
        snippet: "El tutor explica el bytecode paso a paso con su orientador.",
        score: 0.91,
      },
    ],
    ragUsed: true,
    trace: [],
    consultation: 1,
  };
}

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
        { id: "arreglos-matrices", name: "Arreglos, matrices (matriz) y arreglos de objetos", partId: "unidad-2", linkClass: "malo", known: false, missing: ["tipos-control-consola"] },
      ],
    },
  ],
};

test("S4: el resumen del panel Tu progreso muestra '{known}/{total} temas vistos' en lugar de 'completados' y conserva 'Estudiado'", async () => {
  const { StudentProgressPanel } = await load("/components/student/progress-panel.tsx");
  const html = render(StudentProgressPanel, { progress: SAMPLE_PROGRESS });

  assert.match(html, /1\/3 temas vistos/);
  assert.doesNotMatch(html, /completados/i);
  assert.match(html, /Plataforma Java, bytecode y main[\s\S]*?Estudiado/);
});

test("S5 (historial y memoria): GET y DELETE /api/student/history exigen sesión, guardan hasta 50 mensajes, envían los últimos 6 recortados a 600 caracteres y borran al eliminar estudiante", async () => {
  const stub = await startStub((req, res) => {
    if (req.url === "/dominio" && req.method === "GET") {
      return sendJson(res, 200, DOMAIN_FIXTURE);
    }
    if (req.url === "/consultas" && req.method === "POST") {
      return sendJson(res, 200, makeConsultaPayload("A".repeat(700)));
    }
    sendJson(res, 404, { error: "No encontrado" });
  });

  try {
    process.env.SMAE_AGENTS_URL = stub.url;
    const { signSessionToken } = await load("/lib/session/index.ts");
    const { POST: postConsulta } = await load("/app/api/student/consulta/route.ts");
    const { GET: getHistory, DELETE: deleteHistory } = await load("/app/api/student/history/route.ts");
    const { DELETE: deleteAdminStudent } = await load("/app/api/admin/students/[rut]/route.ts");

    // 1. Unauthenticated requests return 401
    const unauthGet = await getHistory(new Request("http://localhost/api/student/history"));
    assert.equal(unauthGet.status, 401);
    const unauthDel = await deleteHistory(new Request("http://localhost/api/student/history", { method: "DELETE" }));
    assert.equal(unauthDel.status, 401);

    const cookie = `smae_session=${await signSessionToken("20456789-1")}`;

    // 2. First consultation stores user + assistant turn (2 messages), and sends no client-supplied history
    const firstQuestion = "P".repeat(650);
    const r1 = await postConsulta(
      new Request("http://localhost/api/student/consulta", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          question: firstQuestion,
          history: [{ role: "user", content: "historial falso del cliente" }],
        }),
      }),
    );
    assert.equal(r1.status, 200);
    const firstGatewayCall = stub.requests.filter((r) => r.url === "/consultas")[0];
    assert.equal(firstGatewayCall.body.history, undefined);

    const hist1Res = await getHistory(
      new Request("http://localhost/api/student/history", { headers: { Cookie: cookie } }),
    );
    assert.equal(hist1Res.status, 200);
    const hist1 = await hist1Res.json();
    assert.equal(hist1.messages.length, 2);
    assert.equal(hist1.messages[0].role, "user");
    assert.equal(hist1.messages[0].content, firstQuestion);
    assert.equal(hist1.messages[1].role, "assistant");
    assert.equal(hist1.messages[1].answer, "A".repeat(700));
    assert.equal(hist1.messages[1].concept.id, "plataforma-java-compilacion");
    assert.equal(hist1.messages[1].recommendation.conceptId, "tipos-control-consola");
    assert.equal(hist1.messages[1].sources.length, 1);

    // 3. Do 3 more consultations so stored history has 8 messages; the 4th consultation must send the last 6 messages cut to 600 chars
    for (let i = 2; i <= 4; i += 1) {
      const ri = await postConsulta(
        new Request("http://localhost/api/student/consulta", {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: cookie },
          body: JSON.stringify({ question: `Pregunta ${i}` }),
        }),
      );
      assert.equal(ri.status, 200);
    }

    const gatewayCalls = stub.requests.filter((r) => r.url === "/consultas");
    assert.equal(gatewayCalls.length, 4);
    const fourthCallHistory = gatewayCalls[3].body.history;
    assert.equal(fourthCallHistory.length, 6);
    assert.equal(fourthCallHistory[0].role, "user");
    assert.equal(fourthCallHistory[0].content.length, 600);
    assert.equal(fourthCallHistory[0].content, "P".repeat(600));
    assert.equal(fourthCallHistory[1].role, "assistant");
    assert.equal(fourthCallHistory[1].content.length, 600);
    assert.equal(fourthCallHistory[1].content, "A".repeat(600));
    assert.equal(fourthCallHistory[4].content, "Pregunta 3");

    // 4. Cap at 50 messages per student (total 26 consultations = 52 messages -> only last 50 kept)
    for (let i = 5; i <= 26; i += 1) {
      await postConsulta(
        new Request("http://localhost/api/student/consulta", {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: cookie },
          body: JSON.stringify({ question: `Pregunta ${i}` }),
        }),
      );
    }
    const cappedRes = await getHistory(
      new Request("http://localhost/api/student/history", { headers: { Cookie: cookie } }),
    );
    const capped = await cappedRes.json();
    assert.equal(capped.messages.length, 50);
    assert.equal(capped.messages[0].content, "Pregunta 2");
    assert.equal(capped.messages[48].content, "Pregunta 26");

    // 5. DELETE /api/student/history clears history
    const delRes = await deleteHistory(
      new Request("http://localhost/api/student/history", {
        method: "DELETE",
        headers: { Cookie: cookie },
      }),
    );
    assert.equal(delRes.status, 200);
    assert.deepEqual(await delRes.json(), { ok: true });

    const afterClear = await (
      await getHistory(new Request("http://localhost/api/student/history", { headers: { Cookie: cookie } }))
    ).json();
    assert.deepEqual(afterClear.messages, []);

    // 6. Deleting a student deletes their history
    await postConsulta(
      new Request("http://localhost/api/student/consulta", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ question: "Pregunta antes de borrar" }),
      }),
    );
    const delStudentRes = await deleteAdminStudent(
      new Request("http://localhost/api/admin/students/20456789-1", {
        method: "DELETE",
        headers: { "x-forwarded-for": "127.0.0.1" },
      }),
      { params: Promise.resolve({ rut: "20456789-1" }) },
    );
    assert.equal(delStudentRes.status, 200);

    const { getStoragePorts } = await load("/lib/storage/index.ts");
    const remaining = await (await getStoragePorts()).chatHistory.list("20456789-1");
    assert.deepEqual(remaining, []);
  } finally {
    await stub.close();
  }
});

test("S5 (scrubbing): solo reemplaza identificadores explícitos de agentes en answer y recommendation.reason, sin tocar 'tutor'/'orientador' sueltos ni snippets", async () => {
  const stub = await startStub((req, res) => {
    if (req.url === "/dominio" && req.method === "GET") {
      return sendJson(res, 200, DOMAIN_FIXTURE);
    }
    if (req.url === "/consultas" && req.method === "POST") {
      const payload = makeConsultaPayload(
        "El Agente Tutor, el agente orientador, el AGENTE MODELO y modelo-estudiante coinciden con tu tutor y tu orientador académico.",
      );
      payload.recommendation.reason =
        "El agente orientador y modelo-estudiante sugieren consultar a tu tutor.";
      payload.sources[0].snippet =
        "Fragmento original: modelo-estudiante, agente tutor y tutor del curso.";
      return sendJson(res, 200, payload);
    }
    sendJson(res, 404, { error: "No encontrado" });
  });

  try {
    process.env.SMAE_AGENTS_URL = stub.url;
    const { signSessionToken } = await load("/lib/session/index.ts");
    const { POST } = await load("/app/api/student/consulta/route.ts");
    const cookie = `smae_session=${await signSessionToken("20456789-1")}`;

    const res = await POST(
      new Request("http://localhost/api/student/consulta", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ question: "¿Qué me recomiendas?" }),
      }),
    );
    assert.equal(res.status, 200);
    const body = await res.json();

    assert.equal(
      body.answer,
      "El asistente, el asistente, el asistente y asistente coinciden con tu tutor y tu orientador académico.",
    );
    assert.equal(
      body.recommendation.reason,
      "El asistente y asistente sugieren consultar a tu tutor.",
    );
    assert.equal(
      body.sources[0].snippet,
      "Fragmento original: modelo-estudiante, agente tutor y tutor del curso.",
    );
  } finally {
    await stub.close();
  }
});

test("S5 (formato Markdown seguro): bloques de código, código en línea, negrita, cursiva, listas y párrafos sin dangerouslySetInnerHTML", async () => {
  const { StudentChatAnswer } = await load("/components/student/chat-answer.tsx");
  const markdown = [
    "Un párrafo con **negrita**, *cursiva* y `x = 1`.",
    "",
    "- Primer punto",
    "- Segundo punto con **énfasis**",
    "",
    "1. Paso uno",
    "2. Paso dos",
    "",
    "```python",
    "def suma(a, b):",
    "    return a + b",
    "```",
    "",
    "<script>alert(1)</script>",
  ].join("\n");

  const html = render(StudentChatAnswer, {
    answer: markdown,
    concept: null,
    recommendation: null,
    sources: [],
  });

  assert.match(html, /<strong>negrita<\/strong>/);
  assert.match(html, /<em>cursiva<\/em>/);
  assert.match(html, /<code[^>]*>x = 1<\/code>/);
  assert.match(html, /<ul[^>]*><li>Primer punto<\/li><li>Segundo punto con <strong>énfasis<\/strong><\/li><\/ul>/);
  assert.match(html, /<ol[^>]*><li>Paso uno<\/li><li>Paso dos<\/li><\/ol>/);
  assert.match(html, /<pre[^>]*class="[^"]*student-code-block[^"]*"[^>]*><code[^>]*>def suma\(a, b\):\n    return a \+ b<\/code><\/pre>/);
  // Raw HTML is escaped as text, never rendered as an unescaped <script> tag
  assert.doesNotMatch(html, /<script>/i);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);

  const markdownSource = await readFile(path.join(root, "components/student/markdown-content.tsx"), "utf8");
  assert.doesNotMatch(markdownSource, /dangerouslySetInnerHTML/);
});

test("S5 (recomendación, progreso accionable y fuentes desplegables): botones 'Preguntar sobre este tema', conceptos 'bueno' accionables y fuentes desplegables", async () => {
  const { StudentChatAnswer, toggleExpandedSource } = await load("/components/student/chat-answer.tsx");
  const { StudentProgressPanel } = await load("/components/student/progress-panel.tsx");

  const sources = [
    { documentName: "unidad1.pdf", page: 4, pageEnd: 5, snippet: "Declaración de variables en memoria." },
  ];

  // 1. Recommendation button enabled vs disabled, and source initially collapsed
  const answerHtml = render(StudentChatAnswer, {
    answer: "Explicación breve.",
    concept: { id: "plataforma-java-compilacion", name: "Plataforma Java, bytecode y main", partId: "unidad-1" },
    recommendation: {
      conceptId: "tipos-control-consola",
      name: "Tipos, operadores, control de flujo y consola",
      reason: "Siguiente tema sugerido.",
    },
    sources,
    disabled: false,
    onAskTopic: () => {},
  });

  assert.match(answerHtml, /<button[^>]*>[\s\S]*?Preguntar sobre este tema[\s\S]*?<\/button>/);
  assert.match(answerHtml, /<button[^>]*class="[^"]*source-pill[^"]*"[^>]*aria-expanded="false"/);
  assert.doesNotMatch(answerHtml, /Declaración de variables en memoria\./);

  const disabledAnswerHtml = render(StudentChatAnswer, {
    answer: "Explicación breve.",
    concept: null,
    recommendation: {
      conceptId: "tipos-control-consola",
      name: "Tipos, operadores, control de flujo y consola",
      reason: "Siguiente tema sugerido.",
    },
    sources,
    disabled: true,
    onAskTopic: () => {},
  });
  assert.match(disabledAnswerHtml, /<button[^>]*disabled=""[^>]*>[\s\S]*?Preguntar sobre este tema[\s\S]*?<\/button>/);

  // 2. Expanding a source pill shows the snippet and sets aria-expanded="true"
  const sourceKey = "unidad1.pdf-4-5";
  const expandedKeys = toggleExpandedSource([], sourceKey);
  assert.deepEqual(expandedKeys, [sourceKey]);
  const expandedHtml = render(StudentChatAnswer, {
    answer: "Explicación breve.",
    concept: null,
    recommendation: null,
    sources,
    initialExpandedSources: expandedKeys,
  });
  assert.match(expandedHtml, /aria-expanded="true"/);
  assert.match(expandedHtml, /Declaración de variables en memoria\./);
  assert.deepEqual(toggleExpandedSource(expandedKeys, sourceKey), []);

  // 3. Progress panel: only 'bueno' concepts are buttons; disabled while consultation is in flight
  const progressHtml = render(StudentProgressPanel, {
    progress: SAMPLE_PROGRESS,
    disabled: false,
    onSelectConcept: () => {},
  });
  // Exactly one button (for the 'bueno' concept "Tipos, operadores, control de flujo y consola")
  const buttonMatches = progressHtml.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
  assert.equal(buttonMatches.length, 1);
  assert.match(buttonMatches[0], /Tipos, operadores, control de flujo y consola/);

  const disabledProgressHtml = render(StudentProgressPanel, {
    progress: SAMPLE_PROGRESS,
    disabled: true,
    onSelectConcept: () => {},
  });
  assert.match(disabledProgressHtml, /<button\b[^>]*disabled=""[^>]*>[\s\S]*?Tipos, operadores, control de flujo y consola/);
});

test("S5 (estado de espera y controles de conversación): indicador muestra 'Preparando tu respuesta…' y tras 15 s 'Esto puede tardar hasta un par de minutos.', y app/page.tsx integra historial y Nueva conversación", async () => {
  const { StudentWaitingIndicator } = await load("/components/student/waiting-indicator.tsx");

  const fastHtml = render(StudentWaitingIndicator, { slow: false });
  assert.match(fastHtml, /Preparando tu respuesta…/);
  assert.doesNotMatch(fastHtml, /Esto puede tardar hasta un par de minutos\./);

  const slowHtml = render(StudentWaitingIndicator, { slow: true });
  assert.match(slowHtml, /Preparando tu respuesta…/);
  assert.match(slowHtml, /Esto puede tardar hasta un par de minutos\./);

  const pageSource = await readFile(path.join(root, "app/page.tsx"), "utf8");
  assert.match(pageSource, /\/api\/student\/history/);
  assert.match(pageSource, /Nueva conversación/);
  assert.match(pageSource, /Explícame \$\{/);
  assert.match(pageSource, /15_000|15000/);
});
