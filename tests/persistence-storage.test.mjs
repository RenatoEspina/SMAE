import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { getPlatformProxy } from "wrangler";

const root = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const TEST_ADMIN_TOKEN = "test-persistence-admin-token";
const TEST_SESSION_SECRET = "test-persistence-session-secret-32chars!";

let vite;
let tempDir;
let platformProxy;

function adminHeaders(extra = {}) {
  return {
    Authorization: `Bearer ${TEST_ADMIN_TOKEN}`,
    ...extra,
  };
}

before(async () => {
  process.env.APP_TOKEN = TEST_ADMIN_TOKEN;
  process.env.SMAE_SESSION_SECRET = TEST_SESSION_SECRET;

  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "smae-d1-test-"));
  const wranglerConfigPath = path.join(tempDir, "wrangler.json");
  fs.writeFileSync(
    wranglerConfigPath,
    JSON.stringify({
      name: "smae-d1-test",
      compatibility_date: "2026-03-17",
      d1_databases: [
        {
          binding: "DB",
          database_name: "site-creator-d1",
          database_id: "00000000-0000-4000-8000-000000000000",
        },
      ],
    }),
  );

  platformProxy = await getPlatformProxy({
    configPath: wranglerConfigPath,
    persist: { path: path.join(tempDir, "persist") },
  });

  vite = await createServer({
    appType: "custom",
    configFile: false,
    root,
    resolve: { alias: { "@": root } },
    server: { middlewareMode: true },
  });
});

beforeEach(async () => {
  process.env.APP_TOKEN = TEST_ADMIN_TOKEN;
  process.env.SMAE_SESSION_SECRET = TEST_SESSION_SECRET;
  const storage = await vite.ssrLoadModule("/lib/storage/index.ts");
  storage.useMemoryStorageForTests();
  await storage.resetAllStorageForTests();
});

after(async () => {
  await vite?.close();
  await platformProxy?.dispose();
  if (tempDir) {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("S1: when DB binding is missing at runtime, storage falls back to in-memory adapter and logs one warning", async () => {
  const storage = await vite.ssrLoadModule("/lib/storage/index.ts");
  storage.resetStorageWarningForTests();

  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => {
    warnings.push(args.map(String).join(" "));
  };

  try {
    storage.setD1DatabaseForTests(null, { forceRuntimeFallback: true });
    const firstPorts = await storage.getStoragePorts();
    const secondPorts = await storage.getStoragePorts();
    assert.equal(firstPorts.kind, "memory");
    assert.equal(secondPorts.kind, "memory");
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /D1|memoria|memory/i);
  } finally {
    console.warn = originalWarn;
    storage.useMemoryStorageForTests();
  }
});

test("S1: D1 adapter creates tables automatically, seeds only when empty, and deleted seed student is not recreated on restart", async () => {
  const storage = await vite.ssrLoadModule("/lib/storage/index.ts");
  const { GET: getStudents, POST: createStudentRoute } = await vite.ssrLoadModule(
    "/app/api/admin/students/route.ts",
  );
  const { PATCH: patchStudentRoute, DELETE: deleteStudentRoute } = await vite.ssrLoadModule(
    "/app/api/admin/students/[rut]/route.ts",
  );

  storage.setD1DatabaseForTests(platformProxy.env.DB);
  await storage.resetAllStorageForTests();
  // Simulate fresh empty D1 database before first access
  await platformProxy.env.DB.prepare("DELETE FROM students").run();
  storage.simulateRestartForTests();

  // First access on empty table seeds the initial students
  const initialRes = await getStudents(
    new Request("http://localhost/api/admin/students", { headers: adminHeaders() }),
  );
  assert.equal(initialRes.status, 200);
  const initialBody = await initialRes.json();
  assert.equal(initialBody.students.length, 6);
  assert.ok(initialBody.students.some((s) => s.rut === "11111111-1"));

  // Create a new student, update an existing one, and delete seed student 11111111-1
  const createRes = await createStudentRoute(
    new Request("http://localhost/api/admin/students", {
      method: "POST",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        rut: "12.345.678-5",
        name: "Estudiante Persistente",
        email: "persistente@usach.cl",
      }),
    }),
  );
  assert.equal(createRes.status, 201);

  const patchRes = await patchStudentRoute(
    new Request("http://localhost/api/admin/students/20456789-1", {
      method: "PATCH",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ name: "Camila Actualizada D1" }),
    }),
    { params: Promise.resolve({ rut: "20456789-1" }) },
  );
  assert.equal(patchRes.status, 200);

  const deleteRes = await deleteStudentRoute(
    new Request("http://localhost/api/admin/students/11111111-1", {
      method: "DELETE",
      headers: adminHeaders(),
    }),
    { params: Promise.resolve({ rut: "11111111-1" }) },
  );
  assert.equal(deleteRes.status, 200);

  // Simulate manager restart against the same D1 database
  storage.simulateRestartForTests();

  const afterRestartRes = await getStudents(
    new Request("http://localhost/api/admin/students", { headers: adminHeaders() }),
  );
  assert.equal(afterRestartRes.status, 200);
  const afterRestartBody = await afterRestartRes.json();
  assert.equal(afterRestartBody.students.length, 6);
  assert.equal(
    afterRestartBody.students.some((s) => s.rut === "11111111-1"),
    false,
    "Deleted seed student must not be recreated on restart",
  );
  assert.equal(
    afterRestartBody.students.find((s) => s.rut === "12345678-5")?.name,
    "Estudiante Persistente",
  );
  assert.equal(
    afterRestartBody.students.find((s) => s.rut === "20456789-1")?.name,
    "Camila Actualizada D1",
  );
});

test("S1: sessions survive manager restart in D1 when SMAE_SESSION_SECRET is set and keep revocation rules", async () => {
  const storage = await vite.ssrLoadModule("/lib/storage/index.ts");
  const { POST: loginRoute, GET: sessionRoute, DELETE: logoutRoute } = await vite.ssrLoadModule(
    "/app/api/session/route.ts",
  );
  const { PATCH: patchStudentRoute } = await vite.ssrLoadModule(
    "/app/api/admin/students/[rut]/route.ts",
  );
  const { signSessionToken, verifySessionToken } = await vite.ssrLoadModule(
    "/lib/session/index.ts",
  );

  storage.setD1DatabaseForTests(platformProxy.env.DB);
  await storage.resetAllStorageForTests();

  const loginRes = await loginRoute(
    new Request("http://localhost/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rut: "11.111.111-1" }),
    }),
  );
  assert.equal(loginRes.status, 200);
  const setCookie = loginRes.headers.get("set-cookie") ?? "";
  const cookieHeader = setCookie.split(";")[0];
  assert.match(cookieHeader, /^smae_session=/);

  // Simulate manager restart with same SMAE_SESSION_SECRET and same D1 database
  storage.simulateRestartForTests();

  const checkRes = await sessionRoute(
    new Request("http://localhost/api/session", {
      headers: { Cookie: cookieHeader },
    }),
  );
  assert.equal(checkRes.status, 200);
  const checkBody = await checkRes.json();
  assert.equal(checkBody.student.rut, "11111111-1");

  // Expired session is rejected and cleaned up from D1
  const expiredToken = await signSessionToken("11111111-1", 1_700_000_000);
  const expiredSessionId = expiredToken.split(".")[2];
  const verifiedExpired = await verifySessionToken(expiredToken, 1_700_000_010);
  assert.equal(verifiedExpired, null);
  const expiredRow = await platformProxy.env.DB.prepare(
    "SELECT token_id FROM sessions WHERE token_id = ?",
  )
    .bind(expiredSessionId)
    .first();
  assert.equal(expiredRow, null);

  // Deactivating the student revokes their session in D1
  const deactivateRes = await patchStudentRoute(
    new Request("http://localhost/api/admin/students/11111111-1", {
      method: "PATCH",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ active: false }),
    }),
    { params: Promise.resolve({ rut: "11111111-1" }) },
  );
  assert.equal(deactivateRes.status, 200);

  const afterDeactivateRes = await sessionRoute(
    new Request("http://localhost/api/session", {
      headers: { Cookie: cookieHeader },
    }),
  );
  assert.equal(afterDeactivateRes.status, 401);

  // Re-activate, login again, then logout revokes session
  await patchStudentRoute(
    new Request("http://localhost/api/admin/students/11111111-1", {
      method: "PATCH",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ active: true }),
    }),
    { params: Promise.resolve({ rut: "11111111-1" }) },
  );
  const secondLogin = await loginRoute(
    new Request("http://localhost/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rut: "11111111-1" }),
    }),
  );
  const secondCookie = (secondLogin.headers.get("set-cookie") ?? "").split(";")[0];

  const logoutRes = await logoutRoute(
    new Request("http://localhost/api/session", {
      method: "DELETE",
      headers: { Cookie: secondCookie },
    }),
  );
  assert.equal(logoutRes.status, 200);

  const afterLogoutRes = await sessionRoute(
    new Request("http://localhost/api/session", {
      headers: { Cookie: secondCookie },
    }),
  );
  assert.equal(afterLogoutRes.status, 401);
});

test("S1: documents, chunks (one row per chunk with embeddings), and knowledge strategy survive restart in D1 while CAG cache stays in memory", async () => {
  const storage = await vite.ssrLoadModule("/lib/storage/index.ts");
  const { addDocument, buildKnowledgeContext } = await vite.ssrLoadModule("/lib/documents/index.ts");
  const { GET: getDocumentsRoute } = await vite.ssrLoadModule(
    "/app/api/admin/documents/route.ts",
  );
  const { DELETE: deleteDocumentRoute } = await vite.ssrLoadModule(
    "/app/api/admin/documents/[id]/route.ts",
  );
  const { GET: getKnowledgeRoute, PUT: putKnowledgeRoute } = await vite.ssrLoadModule(
    "/app/api/admin/knowledge/route.ts",
  );
  const { POST: ragSearchRoute } = await vite.ssrLoadModule(
    "/app/api/rag/search/route.ts",
  );
  const { COURSE_WORKSPACE_ID } = await vite.ssrLoadModule("/lib/smae/contracts.ts");

  storage.setD1DatabaseForTests(platformProxy.env.DB);
  await storage.resetAllStorageForTests();

  const docId = "doc-persist-00001";
  await addDocument(COURSE_WORKSPACE_ID, {
    id: docId,
    name: "persistencia-d1.pdf",
    partId: "unidad-1",
    sizeBytes: 1024,
    pages: 2,
    characters: 120,
    createdAt: Date.now(),
    embeddingProvider: "ollama",
    embeddingModel: "qwen3-embedding:4b",
    embeddingDimension: 2,
    chunks: [
      {
        id: `${docId}-c0`,
        documentId: docId,
        documentName: "persistencia-d1.pdf",
        page: 1,
        index: 0,
        text: "Una variable almacena un valor tipado en la memoria principal.",
        embedding: [0.8, 0.2],
      },
      {
        id: `${docId}-c1`,
        documentId: docId,
        documentName: "persistencia-d1.pdf",
        page: 2,
        index: 1,
        text: "Un ciclo while repite instrucciones mientras la condición sea verdadera.",
        embedding: [0.1, 0.9],
      },
    ],
  });

  // Verify one row per chunk in D1
  const chunkCountRow = await platformProxy.env.DB.prepare(
    "SELECT COUNT(*) AS count FROM document_chunks WHERE workspace_id = ? AND document_id = ?",
  )
    .bind(COURSE_WORKSPACE_ID, docId)
    .first();
  assert.equal(Number(chunkCountRow.count), 2);

  // Set knowledge strategy to cag
  const putStrategyRes = await putKnowledgeRoute(
    new Request("http://localhost/api/admin/knowledge", {
      method: "PUT",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ strategy: "cag" }),
    }),
  );
  assert.equal(putStrategyRes.status, 200);

  // Warm up in-memory CAG cache before restart
  const firstSearch = await ragSearchRoute(
    new Request("http://localhost/api/rag/search", {
      method: "POST",
      headers: adminHeaders({
        "Content-Type": "application/json",
        "x-workspace-id": COURSE_WORKSPACE_ID,
      }),
      body: JSON.stringify({ query: "variable", partId: "unidad-1" }),
    }),
  );
  assert.equal(firstSearch.status, 200);
  const firstSearchBody = await firstSearch.json();
  assert.equal(firstSearchBody.strategy, "cag");
  assert.equal(firstSearchBody.scope, "part");
  assert.match(firstSearchBody.context, /memoria principal/);

  const cachedCtx = await buildKnowledgeContext(COURSE_WORKSPACE_ID, "cag", "ciclo", [docId]);
  assert.equal(cachedCtx?.cacheHit, true);

  // Simulate manager restart (clears in-memory CAG cache, keeps D1 tables)
  storage.simulateRestartForTests();

  const getKnowledgeAfterRestart = await getKnowledgeRoute(
    new Request("http://localhost/api/admin/knowledge", { headers: adminHeaders() }),
  );
  assert.equal(getKnowledgeAfterRestart.status, 200);
  assert.deepEqual(await getKnowledgeAfterRestart.json(), { strategy: "cag" });

  const getDocsAfterRestart = await getDocumentsRoute(
    new Request("http://localhost/api/admin/documents", { headers: adminHeaders() }),
  );
  assert.equal(getDocsAfterRestart.status, 200);
  const docsBody = await getDocsAfterRestart.json();
  assert.equal(docsBody.documents.length, 1);
  assert.equal(docsBody.documents[0].id, docId);
  assert.equal(docsBody.documents[0].partId, "unidad-1");
  assert.equal(docsBody.documents[0].chunks, 2);

  // First CAG build after restart misses in-memory cache and reloads chunks + embeddings from D1
  const ctxAfterRestart = await buildKnowledgeContext(
    COURSE_WORKSPACE_ID,
    "cag",
    "variable",
    [docId],
  );
  assert.equal(ctxAfterRestart?.cacheHit, false);

  const searchAfterRestart = await ragSearchRoute(
    new Request("http://localhost/api/rag/search", {
      method: "POST",
      headers: adminHeaders({
        "Content-Type": "application/json",
        "x-workspace-id": COURSE_WORKSPACE_ID,
      }),
      body: JSON.stringify({ query: "variable", partId: "unidad-1" }),
    }),
  );
  const searchAfterRestartBody = await searchAfterRestart.json();
  assert.equal(searchAfterRestartBody.strategy, "cag");
  assert.match(searchAfterRestartBody.context, /memoria principal/);

  // Delete document removes both document and chunk rows from D1
  const delDocRes = await deleteDocumentRoute(
    new Request(`http://localhost/api/admin/documents/${docId}`, {
      method: "DELETE",
      headers: adminHeaders(),
    }),
    { params: Promise.resolve({ id: docId }) },
  );
  assert.equal(delDocRes.status, 200);

  const remainingChunks = await platformProxy.env.DB.prepare(
    "SELECT COUNT(*) AS count FROM document_chunks WHERE workspace_id = ? AND document_id = ?",
  )
    .bind(COURSE_WORKSPACE_ID, docId)
    .first();
  assert.equal(Number(remainingChunks.count), 0);
});

test("S1: chatHistory port persists messages per student in D1 across restart, caps at 50 messages, and clears on student deletion", async () => {
  const storage = await vite.ssrLoadModule("/lib/storage/index.ts");
  const { DELETE: deleteStudentRoute } = await vite.ssrLoadModule(
    "/app/api/admin/students/[rut]/route.ts",
  );

  storage.setD1DatabaseForTests(platformProxy.env.DB);
  await storage.resetAllStorageForTests();

  const ports = await storage.getStoragePorts();
  const batch = [];
  for (let i = 1; i <= 30; i += 1) {
    batch.push(
      {
        role: "user",
        content: `Pregunta ${i}`,
        createdAt: 1_700_000_000_000 + i * 2,
      },
      {
        role: "assistant",
        content: `Respuesta ${i}`,
        answer: `Respuesta ${i}`,
        concept: { id: "variables", name: "Variables" },
        recommendation: { conceptId: "ciclos", conceptName: "Ciclos", reason: "Sigue con ciclos." },
        sources: [],
        createdAt: 1_700_000_000_000 + i * 2 + 1,
      },
    );
  }
  await ports.chatHistory.append("11111111-1", batch);

  // Simulate manager restart
  storage.simulateRestartForTests();
  const portsAfterRestart = await storage.getStoragePorts();
  const stored = await portsAfterRestart.chatHistory.list("11111111-1");

  // Capped at last 50 messages in chronological order (turns 6..30)
  assert.equal(stored.length, 50);
  assert.equal(stored[0].role, "user");
  assert.equal(stored[0].content, "Pregunta 6");
  assert.equal(stored[49].role, "assistant");
  assert.equal(stored[49].content, "Respuesta 30");
  assert.equal(stored[49].concept?.id, "variables");

  // Deleting the student deletes their chat history
  const deleteRes = await deleteStudentRoute(
    new Request("http://localhost/api/admin/students/11111111-1", {
      method: "DELETE",
      headers: adminHeaders(),
    }),
    { params: Promise.resolve({ rut: "11111111-1" }) },
  );
  assert.equal(deleteRes.status, 200);

  const afterDelete = await portsAfterRestart.chatHistory.list("11111111-1");
  assert.deepEqual(afterDelete, []);
});

test("S1: existing routes updated for async storage preserve validation rules, error messages, status codes, and response shapes", async () => {
  const { GET: getStudents, POST: createStudentRoute } = await vite.ssrLoadModule(
    "/app/api/admin/students/route.ts",
  );
  const { PATCH: patchStudentRoute, DELETE: deleteStudentRoute } = await vite.ssrLoadModule(
    "/app/api/admin/students/[rut]/route.ts",
  );
  const { GET: getProgressRoute } = await vite.ssrLoadModule(
    "/app/api/admin/students/[rut]/progress/route.ts",
  );
  const { POST: loginRoute, GET: sessionRoute } = await vite.ssrLoadModule(
    "/app/api/session/route.ts",
  );
  const { GET: getDocumentsRoute } = await vite.ssrLoadModule(
    "/app/api/admin/documents/route.ts",
  );
  const { DELETE: deleteDocumentRoute } = await vite.ssrLoadModule(
    "/app/api/admin/documents/[id]/route.ts",
  );
  const { GET: getKnowledgeRoute, PUT: putKnowledgeRoute } = await vite.ssrLoadModule(
    "/app/api/admin/knowledge/route.ts",
  );

  // Unauthorized check on admin routes
  const unauthRes = await getStudents(new Request("https://remote.example/api/admin/students"));
  assert.equal(unauthRes.status, 401);

  // Duplicate student returns 409
  const dupRes = await createStudentRoute(
    new Request("http://localhost/api/admin/students", {
      method: "POST",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ rut: "11.111.111-1", name: "Duplicado" }),
    }),
  );
  assert.equal(dupRes.status, 409);

  // Updating unknown student returns 404
  const unknownPatch = await patchStudentRoute(
    new Request("http://localhost/api/admin/students/12345678-5", {
      method: "PATCH",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ name: "No Existe" }),
    }),
    { params: Promise.resolve({ rut: "12345678-5" }) },
  );
  assert.equal(unknownPatch.status, 404);

  // Deleting unknown student returns 404
  const unknownDelete = await deleteStudentRoute(
    new Request("http://localhost/api/admin/students/12345678-5", {
      method: "DELETE",
      headers: adminHeaders(),
    }),
    { params: Promise.resolve({ rut: "12345678-5" }) },
  );
  assert.equal(unknownDelete.status, 404);

  // Progress for unknown student returns 404
  const unknownProgress = await getProgressRoute(
    new Request("http://localhost/api/admin/students/12345678-5/progress", {
      headers: adminHeaders(),
    }),
    { params: Promise.resolve({ rut: "12345678-5" }) },
  );
  assert.equal(unknownProgress.status, 404);

  // Session invalid RUT returns 400; missing cookie on GET returns 401
  const invalidLogin = await loginRoute(
    new Request("http://localhost/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rut: "12.345.678-9" }),
    }),
  );
  assert.equal(invalidLogin.status, 400);
  const missingSession = await sessionRoute(new Request("http://localhost/api/session"));
  assert.equal(missingSession.status, 401);

  // Documents list and delete unknown document
  const docsList = await getDocumentsRoute(
    new Request("http://localhost/api/admin/documents", { headers: adminHeaders() }),
  );
  assert.equal(docsList.status, 200);
  assert.deepEqual(await docsList.json(), { documents: [], embeddingsEnabled: true });

  const missingDocDel = await deleteDocumentRoute(
    new Request("http://localhost/api/admin/documents/doc-inexistente-123456", {
      method: "DELETE",
      headers: adminHeaders(),
    }),
    { params: Promise.resolve({ id: "doc-inexistente-123456" }) },
  );
  assert.equal(missingDocDel.status, 404);

  // Knowledge strategy validation
  const badStrategy = await putKnowledgeRoute(
    new Request("http://localhost/api/admin/knowledge", {
      method: "PUT",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ strategy: "invalida" }),
    }),
  );
  assert.equal(badStrategy.status, 400);

  const defaultKnowledge = await getKnowledgeRoute(
    new Request("http://localhost/api/admin/knowledge", { headers: adminHeaders() }),
  );
  assert.equal(defaultKnowledge.status, 200);
  assert.deepEqual(await defaultKnowledge.json(), { strategy: "rag" });
});

test("S1: getDb throws a clear error when no D1 binding is registered and worker env does not leak arbitrary variables", async () => {
  const dbModule = await vite.ssrLoadModule("/db/index.ts");

  dbModule.clearRegisteredWorkerDbForTests?.();
  assert.throws(
    () => dbModule.getDb(),
    /D1 database binding.*not registered/i,
  );

  delete process.env.HF_TOKEN_UNREQUESTED_TEST;
  dbModule.registerWorkerEnv({
    DB: platformProxy.env.DB,
    HF_TOKEN_UNREQUESTED_TEST: "secret-should-not-leak",
  });
  assert.equal(process.env.HF_TOKEN_UNREQUESTED_TEST, undefined);
  assert.ok(dbModule.getDb());
  dbModule.clearRegisteredWorkerDbForTests?.();

  const viteConfigSource = fs.readFileSync(path.join(root, "vite.config.ts"), "utf8");
  assert.doesNotMatch(viteConfigSource, /CLOUDFLARE_INCLUDE_PROCESS_ENV/);
});
