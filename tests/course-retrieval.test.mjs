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
  process.env.EMBEDDING_ENABLED = "false";
  delete process.env.APP_TOKEN;
  try {
    const knowledge = await vite.ssrLoadModule("/lib/course/knowledge.ts");
    await knowledge.resetKnowledgeForTests?.();
  } catch {
    // Module may not exist during RED phase.
  }
});

function makeDoc(id, name, partId, text) {
  return {
    id,
    name,
    ...(partId ? { partId } : {}),
    sizeBytes: text.length,
    pages: 1,
    characters: text.length,
    createdAt: Date.now(),
    chunks: [{
      id: `${id}-0`,
      documentId: id,
      documentName: name,
      page: 1,
      index: 0,
      text,
    }],
  };
}

test("lib/documents conserva partId en el resumen y listDocumentIdsByPart filtra por parte", async () => {
  const { addDocument, listDocuments, listDocumentIdsByPart } = await vite.ssrLoadModule("/lib/documents/index.ts");
  const workspaceId = `ws-${crypto.randomUUID()}`;
  const doc1 = crypto.randomUUID();
  const doc2 = crypto.randomUUID();

  const summary1 = await addDocument(workspaceId, makeDoc(doc1, "u1.pdf", "unidad-1", "Algoritmos y variables."));
  const summary2 = await addDocument(workspaceId, makeDoc(doc2, "u2.pdf", "unidad-2", "Condicionales y ciclos."));

  assert.equal(summary1.partId, "unidad-1");
  assert.equal(summary2.partId, "unidad-2");
  assert.equal((await listDocuments(workspaceId)).find((d) => d.id === doc1)?.partId, "unidad-1");
  assert.deepEqual(await listDocumentIdsByPart(workspaceId, "unidad-1"), [doc1]);
  assert.deepEqual(await listDocumentIdsByPart(workspaceId, "unidad-2"), [doc2]);
  assert.deepEqual(await listDocumentIdsByPart(workspaceId, "unidad-3"), []);
});

test("C2 con partId y documentos en esa parte busca solo en esa parte con la estrategia configurada (rag o cag)", async () => {
  const { addDocument } = await vite.ssrLoadModule("/lib/documents/index.ts");
  const { setKnowledgeStrategy } = await vite.ssrLoadModule("/lib/course/knowledge.ts");
  const { POST } = await vite.ssrLoadModule("/app/api/rag/search/route.ts");

  const workspaceId = `ws-${crypto.randomUUID()}`;
  const docU1 = crypto.randomUUID();
  const docU2 = crypto.randomUUID();
  await addDocument(workspaceId, makeDoc(docU1, "fundamentos.pdf", "unidad-1", "Concepto clave: una variable almacena datos en memoria."));
  await addDocument(workspaceId, makeDoc(docU2, "flujo.pdf", "unidad-2", "Concepto clave: una variable controla el bucle while."));

  // Default strategy: rag
  const ragRes = await POST(new Request("http://localhost/api/rag/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-workspace-id": workspaceId },
    body: JSON.stringify({ query: "variable", partId: "unidad-1" }),
  }));
  assert.equal(ragRes.status, 200);
  const ragBody = await ragRes.json();
  assert.equal(ragBody.scope, "part");
  assert.equal(ragBody.strategy, "rag");
  assert.equal(ragBody.partId, "unidad-1");
  assert.equal(ragBody.sources.length, 1);
  assert.equal(ragBody.sources[0].documentId, docU1);
  assert.match(ragBody.context, /almacena datos en memoria/);
  assert.doesNotMatch(ragBody.context, /bucle while/);

  // Switch strategy to cag
  await setKnowledgeStrategy("cag");
  const cagRes = await POST(new Request("http://localhost/api/rag/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-workspace-id": workspaceId },
    body: JSON.stringify({ query: "pregunta sin coincidencia léxica", partId: "unidad-1" }),
  }));
  assert.equal(cagRes.status, 200);
  const cagBody = await cagRes.json();
  assert.equal(cagBody.scope, "part");
  assert.equal(cagBody.strategy, "cag");
  assert.equal(cagBody.partId, "unidad-1");
  assert.equal(cagBody.sources.length, 1);
  assert.equal(cagBody.sources[0].documentId, docU1);
});

test("C2 hace fallback a todo el curso con RAG cuando la parte no tiene documentos o no se envía partId", async () => {
  const { addDocument } = await vite.ssrLoadModule("/lib/documents/index.ts");
  const { setKnowledgeStrategy } = await vite.ssrLoadModule("/lib/course/knowledge.ts");
  const { POST } = await vite.ssrLoadModule("/app/api/rag/search/route.ts");

  const workspaceId = `ws-${crypto.randomUUID()}`;
  const docU1 = crypto.randomUUID();
  await addDocument(workspaceId, makeDoc(docU1, "fundamentos.pdf", "unidad-1", "Un algoritmo ordena pasos lógicos."));

  // Even if strategy is set to cag, fallback to course must use rag
  await setKnowledgeStrategy("cag");

  const fallbackRes = await POST(new Request("http://localhost/api/rag/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-workspace-id": workspaceId },
    body: JSON.stringify({ query: "algoritmo", partId: "unidad-3" }),
  }));
  assert.equal(fallbackRes.status, 200);
  const fallbackBody = await fallbackRes.json();
  assert.equal(fallbackBody.scope, "course");
  assert.equal(fallbackBody.strategy, "rag");
  assert.equal(fallbackBody.partId, "unidad-3");
  assert.equal(fallbackBody.sources[0].documentId, docU1);

  const noPartRes = await POST(new Request("http://localhost/api/rag/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-workspace-id": workspaceId },
    body: JSON.stringify({ query: "algoritmo" }),
  }));
  assert.equal(noPartRes.status, 200);
  const noPartBody = await noPartRes.json();
  assert.equal(noPartBody.scope, "course");
  assert.equal(noPartBody.strategy, "rag");
  assert.equal(noPartBody.partId, null);
  assert.equal(noPartBody.sources[0].documentId, docU1);
});

test("C2 con partId respeta los documentIds explícitos dentro de la parte", async () => {
  const { addDocument } = await vite.ssrLoadModule("/lib/documents/index.ts");
  const { POST } = await vite.ssrLoadModule("/app/api/rag/search/route.ts");

  const workspaceId = `ws-${crypto.randomUUID()}`;
  const docA = crypto.randomUUID();
  const docB = crypto.randomUUID();
  const docOther = crypto.randomUUID();
  await addDocument(workspaceId, makeDoc(docA, "a.pdf", "unidad-1", "Una variable almacena datos en memoria."));
  await addDocument(workspaceId, makeDoc(docB, "b.pdf", "unidad-1", "Una variable tiene un nombre y un tipo."));
  await addDocument(workspaceId, makeDoc(docOther, "c.pdf", "unidad-2", "Una variable controla un ciclo."));
  const search = async (body) => {
    const res = await POST(new Request("http://localhost/api/rag/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-workspace-id": workspaceId },
      body: JSON.stringify(body),
    }));
    assert.equal(res.status, 200);
    return res.json();
  };

  const selected = await search({ query: "variable", partId: "unidad-1", documentIds: [docA] });
  assert.equal(selected.scope, "part");
  assert.deepEqual(selected.sources.map((source) => source.documentId), [docA]);

  // A selection outside the part falls back to the course search over that selection.
  const outside = await search({ query: "variable", partId: "unidad-1", documentIds: [docOther] });
  assert.equal(outside.scope, "course");
  assert.equal(outside.strategy, "rag");
  assert.deepEqual(outside.sources.map((source) => source.documentId), [docOther]);

  // Omitted or null documentIds keep searching the whole part.
  for (const body of [{ query: "variable", partId: "unidad-1" }, { query: "variable", partId: "unidad-1", documentIds: null }]) {
    const whole = await search(body);
    assert.equal(whole.scope, "part");
    assert.deepEqual(whole.sources.map((source) => source.documentId).sort(), [docA, docB].sort());
  }
});

test("C2 devuelve scope none cuando no hay documentos indexados en el curso", async () => {
  const { POST } = await vite.ssrLoadModule("/app/api/rag/search/route.ts");
  const emptyWorkspace = "smae-curso-principal";

  const res = await POST(new Request("http://localhost/api/rag/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-workspace-id": emptyWorkspace },
    body: JSON.stringify({ query: "algoritmo", partId: "unidad-1" }),
  }));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    context: "",
    sources: [],
    embeddingUsed: false,
    truncated: false,
    strategy: "rag",
    scope: "none",
    partId: "unidad-1",
  });
});

test("C2 valida el formato de partId con ^[a-z0-9-]{1,40}$", async () => {
  const { POST } = await vite.ssrLoadModule("/app/api/rag/search/route.ts");
  const headers = { "Content-Type": "application/json", "x-workspace-id": "smae-curso-principal" };

  for (const invalidPartId of ["", "UNIDAD-1", "unidad_1", "con espacio", "a".repeat(41), 123]) {
    const res = await POST(new Request("http://localhost/api/rag/search", {
      method: "POST",
      headers,
      body: JSON.stringify({ query: "algoritmo", partId: invalidPartId }),
    }));
    assert.equal(res.status, 400, `Debió rechazar partId=${String(invalidPartId)}`);
  }
});
