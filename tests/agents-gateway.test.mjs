import assert from "node:assert/strict";
import { createServer as createHttpServer } from "node:http";
import test, { after } from "node:test";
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

const MANAGED_ENV = [
  "APP_TOKEN",
  "LLM_PROVIDER",
  "LLM_BASE_URL",
  "LLM_MODEL",
  "EMBEDDING_ENABLED",
  "EMBEDDING_BASE_URL",
  "SMAE_AGENTS_URL",
  "SMAE_AGENTS_TIMEOUT_MS",
];

const UNAVAILABLE = "Los agentes no están disponibles. Inícialos con ./comandos.fish agentes.";
const STUDENT = "estudiante-01";

async function withEnv(values, run) {
  const previous = Object.fromEntries(MANAGED_ENV.map((key) => [key, process.env[key]]));
  const previousFetch = globalThis.fetch;
  for (const key of MANAGED_ENV) delete process.env[key];
  Object.assign(process.env, values);
  try {
    return await run();
  } finally {
    globalThis.fetch = previousFetch;
    for (const key of MANAGED_ENV) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

function stubFetch(routes) {
  globalThis.fetch = async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const route = routes[url];
    if (!route) throw new TypeError(`fetch failed: ${url}`);
    return new Response(JSON.stringify(route.body ?? {}), {
      status: route.status ?? 200,
      headers: { "Content-Type": "application/json" },
    });
  };
}

async function startStub(handler) {
  const requests = [];
  const server = createHttpServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => { raw += chunk; });
    request.on("end", () => {
      requests.push({ method: request.method, url: request.url, body: raw ? JSON.parse(raw) : null });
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
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(raw);
}

async function unusedUrl() {
  const stub = await startStub(() => {});
  await stub.close();
  return stub.url;
}

function workspace() {
  return crypto.randomUUID();
}

async function addRagDocument(addDocument, workspaceId) {
  const documentId = crypto.randomUUID();
  await addDocument(workspaceId, {
    id: documentId,
    name: "algoritmos.pdf",
    sizeBytes: 500,
    pages: 1,
    characters: 120,
    createdAt: Date.now(),
    chunks: [{
      id: `${documentId}-0`,
      documentId,
      documentName: "algoritmos.pdf",
      page: 1,
      index: 0,
      text: "Un algoritmo es una secuencia finita de pasos que resuelve un problema.",
    }],
  });
  return documentId;
}

const ragPost = (body, headers = {}) => new Request("http://localhost/api/rag/search", {
  method: "POST",
  headers: { "Content-Type": "application/json", ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

const consultaPost = (body, headers = {}) => new Request("http://localhost/api/agents/consulta", {
  method: "POST",
  headers: { "Content-Type": "application/json", ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

const EMPTY_RAG = {
  context: "",
  sources: [],
  embeddingUsed: false,
  truncated: false,
  strategy: "rag",
  scope: "none",
  partId: null,
};

// ---------------------------------------------------------------------------
// Shared request helper extracted from the chat route.

test("documentIdsFrom conserva la regla de selección que usaba el chat", async () => {
  const { documentIdsFrom } = await vite.ssrLoadModule("/lib/http/request.ts");
  const valid = crypto.randomUUID();
  assert.equal(documentIdsFrom(undefined), undefined);
  assert.deepEqual(documentIdsFrom("no-es-arreglo"), []);
  assert.deepEqual(documentIdsFrom([valid, valid, "corto", 7, "con espacio inválido 1234"]), [valid]);
  const many = Array.from({ length: 25 }, () => crypto.randomUUID());
  assert.deepEqual(documentIdsFrom(many), many.slice(0, 20));
});

test("el chat sigue filtrando documentIds inválidos y usa los válidos", async () => {
  await withEnv({ LLM_PROVIDER: "vllm", LLM_BASE_URL: "http://llm.test", LLM_MODEL: "Qwen/Qwen3.5-0.8B", EMBEDDING_ENABLED: "false" }, async () => {
    const { addDocument } = await vite.ssrLoadModule("/lib/documents/store.ts");
    const workspaceId = workspace();
    const documentId = await addRagDocument(addDocument, workspaceId);
    globalThis.fetch = async (input) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.endsWith("/v1/models")) return Response.json({ data: [{ id: "Qwen/Qwen3.5-0.8B" }] });
      return Response.json({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }], usage: {} });
    };
    const { POST } = await vite.ssrLoadModule("/app/api/chat/route.ts");
    const response = await POST(new Request("http://localhost/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-workspace-id": workspaceId },
      body: JSON.stringify({ message: "¿Qué es un algoritmo?", mode: "rag", documentIds: [documentId, "corto"] }),
    }));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.mode, "rag");
    assert.equal(body.sources[0].documentId, documentId);
  });
});

// ---------------------------------------------------------------------------
// C2: POST /api/rag/search

test("C2 exige la clave cuando APP_TOKEN está configurado", async () => {
  await withEnv({ APP_TOKEN: "clave-secreta", EMBEDDING_ENABLED: "false" }, async () => {
    const { POST } = await vite.ssrLoadModule("/app/api/rag/search/route.ts");
    const workspaceId = workspace();

    const missing = await POST(ragPost({ query: "algoritmo" }, { "x-workspace-id": workspaceId }));
    assert.equal(missing.status, 401);
    assert.deepEqual(await missing.json(), { error: "Se requiere una clave de acceso." });

    const wrong = await POST(ragPost({ query: "algoritmo" }, { "x-workspace-id": workspaceId, Authorization: "Bearer otra" }));
    assert.equal(wrong.status, 401);

    const right = await POST(ragPost({ query: "algoritmo" }, { "x-workspace-id": workspaceId, Authorization: "Bearer clave-secreta" }));
    assert.equal(right.status, 200);
    assert.deepEqual(await right.json(), EMPTY_RAG);
  });
});

test("C2 responde 400 con un workspace inválido o ausente", async () => {
  await withEnv({ EMBEDDING_ENABLED: "false" }, async () => {
    const { POST } = await vite.ssrLoadModule("/app/api/rag/search/route.ts");
    for (const headers of [{}, { "x-workspace-id": "corto" }, { "x-workspace-id": "no válido con espacios 123" }]) {
      const response = await POST(ragPost({ query: "algoritmo" }, headers));
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { error: "El espacio de documentos no es válido." });
    }
  });
});

test("C2 responde 400 con un cuerpo inválido, una consulta vacía o demasiado larga", async () => {
  await withEnv({ EMBEDDING_ENABLED: "false" }, async () => {
    const { POST } = await vite.ssrLoadModule("/app/api/rag/search/route.ts");
    const headers = { "x-workspace-id": workspace() };

    const invalidJson = await POST(ragPost("{no-json", headers));
    assert.equal(invalidJson.status, 400);
    assert.deepEqual(await invalidJson.json(), { error: "El cuerpo de la petición no es JSON válido." });

    for (const query of [undefined, "", "   ", 42]) {
      const response = await POST(ragPost({ query }, headers));
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { error: "Escribe una consulta de 1 a 4000 caracteres." });
    }

    const tooLong = await POST(ragPost({ query: "a".repeat(4001) }, headers));
    assert.equal(tooLong.status, 400);
    assert.deepEqual(await tooLong.json(), { error: "Escribe una consulta de 1 a 4000 caracteres." });

    const padded4006 = await POST(ragPost({ query: "   " + "a".repeat(4000) + "   " }, headers));
    assert.equal(padded4006.status, 400);
    assert.deepEqual(await padded4006.json(), { error: "Escribe una consulta de 1 a 4000 caracteres." });

    const maximum = await POST(ragPost({ query: "a".repeat(4000) }, headers));
    assert.equal(maximum.status, 200);
  });
});

test("C2 devuelve el cuerpo vacío cuando el workspace no tiene documentos", async () => {
  await withEnv({ EMBEDDING_ENABLED: "false" }, async () => {
    const { POST } = await vite.ssrLoadModule("/app/api/rag/search/route.ts");
    const response = await POST(ragPost({ query: "algoritmo" }, { "x-workspace-id": workspace() }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), EMPTY_RAG);
  });
});

test("C2 devuelve el contexto y las fuentes de buildKnowledgeContext", async () => {
  await withEnv({ EMBEDDING_ENABLED: "false" }, async () => {
    const { addDocument } = await vite.ssrLoadModule("/lib/documents/store.ts");
    const { buildKnowledgeContext } = await vite.ssrLoadModule("/lib/documents/retrieval.ts");
    const { POST } = await vite.ssrLoadModule("/app/api/rag/search/route.ts");
    const workspaceId = workspace();
    const documentId = await addRagDocument(addDocument, workspaceId);
    const headers = { "x-workspace-id": workspaceId };
    const query = "¿Qué es un algoritmo?";
    const expected = await buildKnowledgeContext(workspaceId, "rag", query, [documentId]);

    const response = await POST(ragPost({ query, documentIds: [documentId] }, headers));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(
      Object.keys(body).sort(),
      ["context", "embeddingUsed", "partId", "scope", "sources", "strategy", "truncated"],
    );
    assert.equal(body.strategy, "rag");
    assert.equal(body.scope, "course");
    assert.equal(body.partId, null);
    assert.equal(body.context, expected.text);
    assert.match(body.context, /secuencia finita de pasos/);
    assert.deepEqual(body.sources, JSON.parse(JSON.stringify(expected.sources)));
    assert.equal(body.sources[0].documentId, documentId);
    assert.equal(body.embeddingUsed, false);
    assert.equal(body.truncated, expected.truncated);

    // Omitted or null documentIds use every document; an empty list uses none.
    for (const selection of [{}, { documentIds: null }]) {
      const all = await (await POST(ragPost({ query, ...selection }, headers))).json();
      assert.equal(all.sources[0].documentId, documentId);
    }
    const none = await POST(ragPost({ query, documentIds: [] }, headers));
    assert.deepEqual(await none.json(), EMPTY_RAG);
  });
});

// ---------------------------------------------------------------------------
// C3: POST /api/agents/consulta

const CONSULTA_RESPONSE = {
  answer: "Primero repasa cómo compilar y ejecutar una aplicación Java.",
  concept: { id: "tipos-control-consola", name: "Tipos, operadores, control de flujo y consola" },
  action: "SUGERIR_PRERREQUISITO",
  recommendation: {
    conceptId: "plataforma-java-compilacion",
    name: "Plataforma Java, bytecode y main",
    reason: "Es un prerrequisito pendiente.",
  },
  concepts: [
    { id: "plataforma-java-compilacion", name: "Plataforma Java, bytecode y main", linkClass: "bueno", known: false, missing: [] },
    { id: "tipos-control-consola", name: "Tipos, operadores, control de flujo y consola", linkClass: "malo", known: false, missing: ["plataforma-java-compilacion"] },
  ],
  sources: [],
  ragUsed: false,
  trace: [{ agent: "orientador", phase: "monitor", text: "Consulta recibida." }],
  consultation: 1,
};

test("C3 reenvía los cuatro campos y devuelve la respuesta 200 tal cual", async () => {
  const raw = `{ "answer" : "tal cual",\n "consultation": 7 }`;
  const stub = await startStub((request, response) => sendJson(response, 200, raw));
  try {
    await withEnv({ SMAE_AGENTS_URL: stub.url }, async () => {
      const { POST } = await vite.ssrLoadModule("/app/api/agents/consulta/route.ts");
      const workspaceId = workspace();
      const documentId = crypto.randomUUID();

      const response = await POST(consultaPost(
        { studentId: STUDENT, question: "  ¿Qué es un bucle?  ", documentIds: [documentId, "corto"] },
        { "x-workspace-id": workspaceId },
      ));
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-type") ?? "", /^application\/json/);
      assert.equal(await response.text(), raw);

      assert.equal(stub.requests.length, 1);
      assert.equal(stub.requests[0].method, "POST");
      assert.equal(stub.requests[0].url, "/consultas");
      assert.deepEqual(stub.requests[0].body, {
        studentId: STUDENT,
        question: "¿Qué es un bucle?",
        workspaceId,
        documentIds: [documentId],
      });
    });
  } finally {
    await stub.close();
  }
});

test("C3 envía workspaceId nulo cuando no llega o no es válido", async () => {
  const stub = await startStub((request, response) => sendJson(response, 200, CONSULTA_RESPONSE));
  try {
    await withEnv({ SMAE_AGENTS_URL: stub.url }, async () => {
      const { POST } = await vite.ssrLoadModule("/app/api/agents/consulta/route.ts");
      await POST(consultaPost({ studentId: STUDENT, question: "Hola" }));
      await POST(consultaPost({ studentId: STUDENT, question: "Hola" }, { "x-workspace-id": "corto" }));
      assert.deepEqual(stub.requests.map((request) => request.body), [
        { studentId: STUDENT, question: "Hola", workspaceId: null, documentIds: null },
        { studentId: STUDENT, question: "Hola", workspaceId: null, documentIds: null },
      ]);
    });
  } finally {
    await stub.close();
  }
});

test("C3 envía documentIds vacío [] cuando los identificadores son inválidos", async () => {
  const stub = await startStub((request, response) => sendJson(response, 200, CONSULTA_RESPONSE));
  try {
    await withEnv({ SMAE_AGENTS_URL: stub.url }, async () => {
      const { POST } = await vite.ssrLoadModule("/app/api/agents/consulta/route.ts");
      await POST(consultaPost({ studentId: STUDENT, question: "Hola", documentIds: ["bad id!"] }));
      assert.equal(stub.requests.length, 1);
      assert.deepEqual(stub.requests[0].body.documentIds, []);
    });
  } finally {
    await stub.close();
  }
});

test("C3 envía documentIds nulo cuando se omite el campo", async () => {
  const stub = await startStub((request, response) => sendJson(response, 200, CONSULTA_RESPONSE));
  try {
    await withEnv({ SMAE_AGENTS_URL: stub.url }, async () => {
      const { POST } = await vite.ssrLoadModule("/app/api/agents/consulta/route.ts");
      await POST(consultaPost({ studentId: STUDENT, question: "Hola" }));
      assert.equal(stub.requests.length, 1);
      assert.equal(stub.requests[0].body.documentIds, null);
    });
  } finally {
    await stub.close();
  }
});

test("C3 rechaza studentId o question inválidos sin llamar al gateway", async () => {
  const stub = await startStub((request, response) => sendJson(response, 200, CONSULTA_RESPONSE));
  try {
    await withEnv({ SMAE_AGENTS_URL: stub.url }, async () => {
      const { POST } = await vite.ssrLoadModule("/app/api/agents/consulta/route.ts");

      const invalidJson = await POST(consultaPost("{no-json"));
      assert.equal(invalidJson.status, 400);
      assert.deepEqual(await invalidJson.json(), { error: "El cuerpo de la petición no es JSON válido." });

      for (const studentId of [undefined, "ab", "con espacio", "x".repeat(81), "ñandú-01"]) {
        const response = await POST(consultaPost({ studentId, question: "Hola" }));
        assert.equal(response.status, 400);
        assert.deepEqual(await response.json(), {
          error: "El identificador de estudiante debe tener de 3 a 80 letras, números, guiones o guiones bajos.",
        });
      }

      for (const question of [undefined, "", "   ", "a".repeat(4001), "   " + "a".repeat(4000) + "   "]) {
        const response = await POST(consultaPost({ studentId: STUDENT, question }));
        assert.equal(response.status, 400);
        assert.deepEqual(await response.json(), { error: "Escribe una pregunta de 1 a 4000 caracteres." });
      }

      assert.equal(stub.requests.length, 0);

      const maximum = await POST(consultaPost({ studentId: STUDENT, question: "a".repeat(4000) }));
      assert.equal(maximum.status, 200);
    });
  } finally {
    await stub.close();
  }
});

test("C3 usa la misma autenticación que el chat", async () => {
  const stub = await startStub((request, response) => sendJson(response, 200, CONSULTA_RESPONSE));
  try {
    await withEnv({ SMAE_AGENTS_URL: stub.url, APP_TOKEN: "clave-secreta" }, async () => {
      const { POST } = await vite.ssrLoadModule("/app/api/agents/consulta/route.ts");
      const denied = await POST(consultaPost({ studentId: STUDENT, question: "Hola" }));
      assert.equal(denied.status, 401);
      assert.deepEqual(await denied.json(), { error: "Se requiere una clave de acceso." });

      const allowed = await POST(consultaPost(
        { studentId: STUDENT, question: "Hola" },
        { Authorization: "Bearer clave-secreta" },
      ));
      assert.equal(allowed.status, 200);
      assert.equal(stub.requests.length, 1);
    });
  } finally {
    await stub.close();
  }
});

test("C3 responde 503 con el mensaje exacto cuando el gateway no escucha", async () => {
  const url = await unusedUrl();
  await withEnv({ SMAE_AGENTS_URL: url }, async () => {
    const { POST } = await vite.ssrLoadModule("/app/api/agents/consulta/route.ts");
    const response = await POST(consultaPost({ studentId: STUDENT, question: "Hola" }));
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: UNAVAILABLE });
  });
});

test("C3 responde 504 cuando el gateway supera SMAE_AGENTS_TIMEOUT_MS", async () => {
  const stub = await startStub((request, response) => {
    setTimeout(() => sendJson(response, 200, CONSULTA_RESPONSE), 2_000).unref();
  });
  try {
    await withEnv({ SMAE_AGENTS_URL: stub.url, SMAE_AGENTS_TIMEOUT_MS: "200" }, async () => {
      const { POST } = await vite.ssrLoadModule("/app/api/agents/consulta/route.ts");
      const started = Date.now();
      const response = await POST(consultaPost({ studentId: STUDENT, question: "Hola" }));
      assert.equal(response.status, 504);
      assert.deepEqual(await response.json(), { error: "Los agentes tardaron demasiado en responder." });
      assert.ok(Date.now() - started < 1_500);
    });
  } finally {
    await stub.close();
  }
});

test("C3 conserva el estado y el error de un 4xx del gateway", async () => {
  const stub = await startStub((request, response) => sendJson(response, 422, { error: "Concepto desconocido." }));
  try {
    await withEnv({ SMAE_AGENTS_URL: stub.url }, async () => {
      const { POST } = await vite.ssrLoadModule("/app/api/agents/consulta/route.ts");
      const response = await POST(consultaPost({ studentId: STUDENT, question: "Hola" }));
      assert.equal(response.status, 422);
      assert.deepEqual(await response.json(), { error: "Concepto desconocido." });
    });
  } finally {
    await stub.close();
  }
});

test("C3 propaga 503 y 504 del gateway y convierte otros fallos en 502", async () => {
  const replies = [
    [503, { error: "Los agentes aún no están registrados." }],
    [504, { error: "El sistema no respondió a tiempo." }],
    [500, { error: "detalle interno" }],
    [200, "no es json"],
  ];
  const stub = await startStub((request, response) => sendJson(response, ...replies[stub.requests.length - 1]));
  try {
    await withEnv({ SMAE_AGENTS_URL: stub.url }, async () => {
      const { POST } = await vite.ssrLoadModule("/app/api/agents/consulta/route.ts");
      const results = [];
      for (let index = 0; index < replies.length; index += 1) {
        const response = await POST(consultaPost({ studentId: STUDENT, question: "Hola" }));
        results.push([response.status, await response.json()]);
      }
      assert.deepEqual(results, [
        [503, { error: "Los agentes aún no están registrados." }],
        [504, { error: "El sistema no respondió a tiempo." }],
        [502, { error: "El gateway de agentes no pudo procesar la consulta." }],
        [502, { error: "El gateway de agentes devolvió una respuesta inválida." }],
      ]);
    });
  } finally {
    await stub.close();
  }
});

// ---------------------------------------------------------------------------
// GET /api/health: agents field

const AGENTS_HEALTH = {
  ok: true,
  agents: [
    { name: "orientador", role: "adaptacion", ready: true },
    { name: "modelo-estudiante", role: "modelo-usuario", ready: true },
    { name: "tutor", role: "dominio", ready: true },
  ],
  domain: { course: "ICI 2241 Programación Avanzada", concepts: 22 },
};

const HEALTH_ENV = {
  LLM_PROVIDER: "vllm",
  LLM_BASE_URL: "http://llm.test",
  LLM_MODEL: "Qwen/Qwen3.5-0.8B",
  EMBEDDING_ENABLED: "false",
  SMAE_AGENTS_URL: "http://agents.test",
};

async function health() {
  const { GET } = await vite.ssrLoadModule("/app/api/health/route.ts");
  const response = await GET(new Request("http://localhost/api/health"));
  return { status: response.status, body: await response.json() };
}

test("/api/health informa los agentes listos sin cambiar el código del proveedor", async () => {
  await withEnv(HEALTH_ENV, async () => {
    stubFetch({ "http://llm.test/health": { body: {} }, "http://agents.test/health": { body: AGENTS_HEALTH } });
    const { status, body } = await health();
    assert.equal(status, 200);
    assert.deepEqual(body.agents, AGENTS_HEALTH);
  });
});

test("/api/health informa agentes caídos o no listos y conserva 200", async () => {
  await withEnv(HEALTH_ENV, async () => {
    stubFetch({ "http://llm.test/health": { body: {} } });
    const down = await health();
    assert.equal(down.status, 200);
    assert.deepEqual(down.body.agents, { ok: false, error: "El gateway de agentes no responde." });

    stubFetch({
      "http://llm.test/health": { body: {} },
      "http://agents.test/health": { status: 503, body: { ...AGENTS_HEALTH, ok: false } },
    });
    const starting = await health();
    assert.equal(starting.status, 200);
    assert.deepEqual(starting.body.agents, { ok: false, error: "Los agentes aún no están listos." });
  });
});

test("/api/health conserva 503 del proveedor aunque los agentes estén listos", async () => {
  await withEnv(HEALTH_ENV, async () => {
    stubFetch({
      "http://llm.test/health": { status: 500, body: {} },
      "http://agents.test/health": { body: AGENTS_HEALTH },
    });
    const { status, body } = await health();
    assert.equal(status, 503);
    assert.equal(body.ok, false);
    assert.deepEqual(body.agents, AGENTS_HEALTH);
  });
});

test("/api/health conserva sus campos anteriores y solo agrega agents", async () => {
  await withEnv(HEALTH_ENV, async () => {
    stubFetch({ "http://llm.test/health": { body: {} } });
    const { body } = await health();
    assert.deepEqual(Object.keys(body).sort(), ["agents", "embedding", "model", "ok", "provider"]);
    assert.deepEqual(
      { ok: body.ok, provider: body.provider, model: body.model, embedding: body.embedding },
      { ok: true, provider: "vllm", model: "Qwen/Qwen3.5-0.8B", embedding: { enabled: false, available: false } },
    );
  });
});
