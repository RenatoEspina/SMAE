import assert from "node:assert/strict";
import { createServer as createHttpServer } from "node:http";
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
  process.env.SMAE_SESSION_SECRET = "secreto-pruebas-estudiante-1234567890";
  delete process.env.APP_TOKEN;
  const store = await vite.ssrLoadModule("/lib/students/store.ts");
  await store.resetStudentsForTests();
  try {
    const client = await vite.ssrLoadModule("/lib/agents/client.ts");
    client.clearDomainCache?.();
  } catch {
    // Ignore before client.ts has clearDomainCache.
  }
});

async function startStub(handler) {
  const requests = [];
  const server = createHttpServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => { raw += chunk; });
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
    close: () => new Promise((resolve) => {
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

const GATEWAY_CONSULTA_FIXTURE = {
  answer: "javac compila el archivo .java a bytecode ejecutado por la JVM.",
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
      documentId: "doc-1234567890123456",
      documentName: "guia-unidad-1.pdf",
      page: 2,
      pageEnd: 3,
      chunkId: "doc-1234567890123456-0",
      snippet: "javac compila cada archivo .java a bytecode (.class) ejecutado por la JVM.",
      score: 0.91,
    },
  ],
  ragUsed: true,
  trace: [
    { agent: "orientador", phase: "monitor", text: "Consulta recibida." },
    { agent: "tutor", phase: "execute", text: "Respuesta redactada." },
    { agent: "modelo-estudiante", phase: "execute", text: "REGISTRAR_ESTUDIO|plataforma-java-compilacion" },
  ],
  consultation: 3,
};

test("separación de autenticación: las rutas de estudiante exigen sesión por RUT y nunca aceptan APP_TOKEN", async () => {
  process.env.APP_TOKEN = "token-admin-secreto";
  const { POST: postConsulta } = await vite.ssrLoadModule("/app/api/student/consulta/route.ts");
  const { GET: getProgress } = await vite.ssrLoadModule("/app/api/student/progress/route.ts");

  // Without session, even with valid APP_TOKEN, returns 401
  const consultaWithTokenOnly = await postConsulta(new Request("http://localhost/api/student/consulta", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer token-admin-secreto",
    },
    body: JSON.stringify({ question: "¿Qué es el bytecode de Java?" }),
  }));
  assert.equal(consultaWithTokenOnly.status, 401);
  assert.deepEqual(await consultaWithTokenOnly.json(), { error: "Inicia sesión con tu RUT." });

  const progressWithTokenOnly = await getProgress(new Request("http://localhost/api/student/progress", {
    headers: { Authorization: "Bearer token-admin-secreto" },
  }));
  assert.equal(progressWithTokenOnly.status, 401);
  assert.deepEqual(await progressWithTokenOnly.json(), { error: "Inicia sesión con tu RUT." });
});

test("POST /api/student/consulta envía RUT canónico y COURSE_WORKSPACE_ID, construye progress y omite traza, acción y nombres de agentes", async () => {
  const stub = await startStub((req, res) => {
    if (req.url === "/dominio" && req.method === "GET") {
      return sendJson(res, 200, DOMAIN_FIXTURE);
    }
    if (req.url === "/consultas" && req.method === "POST") {
      return sendJson(res, 200, GATEWAY_CONSULTA_FIXTURE);
    }
    sendJson(res, 404, { error: "No encontrado" });
  });

  try {
    process.env.SMAE_AGENTS_URL = stub.url;
    process.env.APP_TOKEN = "token-admin-activo";
    const { signSessionToken } = await vite.ssrLoadModule("/lib/session/index.ts");
    const { POST } = await vite.ssrLoadModule("/app/api/student/consulta/route.ts");

    const sessionCookie = `smae_session=${await signSessionToken("20456789-1")}`;

    // Validation of question (400)
    const emptyQ = await POST(new Request("http://localhost/api/student/consulta", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: sessionCookie },
      body: JSON.stringify({ question: "   " }),
    }));
    assert.equal(emptyQ.status, 400);
    assert.deepEqual(await emptyQ.json(), { error: "Escribe una pregunta de 1 a 4000 caracteres." });

    // Valid question (200) without needing APP_TOKEN
    const res = await POST(new Request("http://localhost/api/student/consulta", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: sessionCookie },
      body: JSON.stringify({ question: "  ¿Qué es el bytecode de Java?  " }),
    }));
    assert.equal(res.status, 200);
    const rawJson = await res.text();

    // Must not contain trace, action or any agent name
    for (const forbidden of ["orientador", "modelo-estudiante", "tutor", "\"trace\"", "\"action\"", "RECOMENDAR_CONCEPTO"]) {
      assert.equal(rawJson.includes(forbidden), false, `El JSON no debe incluir ${forbidden}`);
    }

    const body = JSON.parse(rawJson);
    assert.equal(body.answer, "javac compila el archivo .java a bytecode ejecutado por la JVM.");
    assert.deepEqual(body.concept, { id: "plataforma-java-compilacion", name: "Plataforma Java, bytecode y main", partId: "unidad-1" });
    assert.deepEqual(body.recommendation, {
      conceptId: "tipos-control-consola",
      name: "Tipos, operadores, control de flujo y consola",
      reason: "Ya comprendes la plataforma Java y puedes avanzar a tipos y control de flujo.",
    });
    assert.deepEqual(body.sources, [
      {
        documentName: "guia-unidad-1.pdf",
        page: 2,
        pageEnd: 3,
        snippet: "javac compila cada archivo .java a bytecode (.class) ejecutado por la JVM.",
      },
    ]);
    assert.equal(body.progress.course, "ICI 2241 Programación Avanzada");
    assert.equal(body.progress.known, 1);
    assert.equal(body.progress.total, 3);
    assert.equal(body.progress.parts.length, 2);
    assert.equal(body.progress.parts[0].concepts[0].linkClass, "neutral");

    const consultaCall = stub.requests.find((r) => r.url === "/consultas");
    assert.deepEqual(consultaCall?.body, {
      studentId: "20456789-1",
      question: "¿Qué es el bytecode de Java?",
      workspaceId: "smae-curso-principal",
      documentIds: null,
    });
  } finally {
    await stub.close();
  }
});

test("POST /api/student/consulta transforma errores 503 y 504 en mensajes al estudiante sin nombrar a los agentes", async () => {
  const replies = [
    [503, { error: "Los agentes aún no están listos." }],
    [504, { error: "Los agentes tardaron demasiado." }],
  ];
  let callIndex = 0;
  const stub = await startStub((req, res) => {
    const [status, payload] = replies[callIndex++];
    sendJson(res, status, payload);
  });

  try {
    process.env.SMAE_AGENTS_URL = stub.url;
    const { signSessionToken } = await vite.ssrLoadModule("/lib/session/index.ts");
    const { POST } = await vite.ssrLoadModule("/app/api/student/consulta/route.ts");
    const cookie = `smae_session=${await signSessionToken("11111111-1")}`;

    const res503 = await POST(new Request("http://localhost/api/student/consulta", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ question: "Hola" }),
    }));
    assert.equal(res503.status, 503);
    assert.deepEqual(await res503.json(), { error: "El asistente no está disponible en este momento." });

    const res504 = await POST(new Request("http://localhost/api/student/consulta", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ question: "Hola" }),
    }));
    assert.equal(res504.status, 504);
    assert.deepEqual(await res504.json(), { error: "El asistente tardó demasiado en responder." });
  } finally {
    await stub.close();
  }
});

test("POST /api/student/consulta no reenvía al estudiante los mensajes 4xx del gateway", async () => {
  const replies = [
    [400, { error: "studentId debe ser un texto que coincida con ^[A-Za-z0-9_-]{3,80}$." }],
    [404, "Ruta no encontrada"],
  ];
  let callIndex = 0;
  const stub = await startStub((req, res) => {
    const [status, payload] = replies[callIndex++];
    sendJson(res, status, payload);
  });

  try {
    process.env.SMAE_AGENTS_URL = stub.url;
    const { signSessionToken } = await vite.ssrLoadModule("/lib/session/index.ts");
    const { POST } = await vite.ssrLoadModule("/app/api/student/consulta/route.ts");
    const cookie = `smae_session=${await signSessionToken("11111111-1")}`;

    for (let index = 0; index < replies.length; index += 1) {
      const res = await POST(new Request("http://localhost/api/student/consulta", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ question: "Hola" }),
      }));
      assert.equal(res.status, 502);
      assert.deepEqual(await res.json(), { error: "El asistente no pudo procesar tu consulta en este momento." });
    }
  } finally {
    await stub.close();
  }
});

test("GET /api/student/progress construye el progreso por parte desde /dominio y /estudiantes/{rut}/modelo", async () => {
  const stub = await startStub((req, res) => {
    if (req.url === "/dominio" && req.method === "GET") {
      return sendJson(res, 200, DOMAIN_FIXTURE);
    }
    if (req.url === "/estudiantes/11111111-1/modelo" && req.method === "GET") {
      return sendJson(res, 200, {
        studentId: "11111111-1",
        concepts: [
          { id: "plataforma-java-compilacion", name: "Plataforma Java, bytecode y main", partId: "unidad-1", linkClass: "neutral", known: true, missing: [] },
          { id: "tipos-control-consola", name: "Tipos, operadores, control de flujo y consola", partId: "unidad-2", linkClass: "neutral", known: true, missing: [] },
          { id: "arreglos-matrices", name: "Arreglos, matrices (matriz) y arreglos de objetos", partId: "unidad-2", linkClass: "bueno", known: false, missing: [] },
        ],
        known: ["plataforma-java-compilacion", "tipos-control-consola"],
        visited: ["plataforma-java-compilacion", "tipos-control-consola"],
        log: [{ conceptId: "plataforma-java-compilacion", action: "REGISTRAR_ESTUDIO", consultation: 1 }],
      });
    }
    sendJson(res, 404, { error: "No encontrado" });
  });

  try {
    process.env.SMAE_AGENTS_URL = stub.url;
    const { signSessionToken } = await vite.ssrLoadModule("/lib/session/index.ts");
    const { GET } = await vite.ssrLoadModule("/app/api/student/progress/route.ts");
    const cookie = `smae_session=${await signSessionToken("11111111-1")}`;

    const res = await GET(new Request("http://localhost/api/student/progress", {
      headers: { Cookie: cookie },
    }));
    assert.equal(res.status, 200);
    const progress = await res.json();
    assert.equal(progress.course, "ICI 2241 Programación Avanzada");
    assert.equal(progress.known, 2);
    assert.equal(progress.total, 3);
    assert.equal(progress.parts.length, 2);
    assert.equal(progress.parts[0].id, "unidad-1");
    assert.equal(progress.parts[0].concepts.length, 1);
    assert.equal(progress.parts[1].id, "unidad-2");
    assert.equal(progress.parts[1].concepts.length, 2);
    assert.equal(progress.parts[1].concepts[1].linkClass, "bueno");
  } finally {
    await stub.close();
  }
});

test("lib/agents/client: getDomain cachea temporalmente y resetStudentModel envía DELETE al gateway", async () => {
  const stub = await startStub((req, res) => {
    if (req.url === "/dominio" && req.method === "GET") {
      return sendJson(res, 200, DOMAIN_FIXTURE);
    }
    if (req.url === "/estudiantes/11111111-1/modelo" && req.method === "DELETE") {
      return sendJson(res, 200, { studentId: "11111111-1", reset: true });
    }
    sendJson(res, 404, { error: "Ruta desconocida" });
  });

  try {
    process.env.SMAE_AGENTS_URL = stub.url;
    const { getDomain, resetStudentModel, clearDomainCache } = await vite.ssrLoadModule("/lib/agents/client.ts");
    clearDomainCache();

    const d1 = await getDomain();
    const d2 = await getDomain();
    assert.equal(d1.course, "ICI 2241 Programación Avanzada");
    assert.equal(d2.course, "ICI 2241 Programación Avanzada");
    assert.equal(stub.requests.filter((r) => r.url === "/dominio").length, 1);

    const reset = await resetStudentModel("11111111-1");
    assert.deepEqual(reset, { studentId: "11111111-1", reset: true });
    assert.equal(stub.requests.some((r) => r.method === "DELETE" && r.url === "/estudiantes/11111111-1/modelo"), true);
  } finally {
    await stub.close();
  }
});

test("fallbackDomainFromConcepts uses ICI 2241 course name and all six unit names", async () => {
  const { fallbackDomainFromConcepts } = await vite.ssrLoadModule("/lib/course/progress.ts");
  const domain = fallbackDomainFromConcepts([
    { id: "plataforma-java-compilacion", name: "Plataforma Java, bytecode y main", partId: "unidad-1", linkClass: "bueno", known: false, missing: [] },
    { id: "tipos-control-consola", name: "Tipos, operadores, control de flujo y consola", partId: "unidad-2", linkClass: "malo", known: false, missing: [] },
    { id: "herencia-super", name: "Herencia simple, protected y super", partId: "unidad-3", linkClass: "malo", known: false, missing: [] },
    { id: "swing-ventanas-eventos", name: "Ventanas y eventos en Swing", partId: "unidad-4", linkClass: "malo", known: false, missing: [] },
    { id: "principio-abierto-cerrado", name: "Principio Abierto-Cerrado (OCP)", partId: "unidad-5", linkClass: "malo", known: false, missing: [] },
    { id: "patron-mvc", name: "Patrón Modelo-Vista-Controlador (MVC)", partId: "unidad-6", linkClass: "malo", known: false, missing: [] },
  ]);

  assert.equal(domain.course, "ICI 2241 Programación Avanzada");
  assert.deepEqual(
    domain.parts.map((p) => [p.id, p.name]),
    [
      ["unidad-1", "Unidad 1: Introducción"],
      ["unidad-2", "Unidad 2: Clases"],
      ["unidad-3", "Unidad 3: Relaciones"],
      ["unidad-4", "Unidad 4: Interfaces gráficas"],
      ["unidad-5", "Unidad 5: Principios de diseño OO"],
      ["unidad-6", "Unidad 6: Patrones de diseño"],
    ],
  );
});
