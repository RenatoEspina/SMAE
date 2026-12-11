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

const COURSE_WORKSPACE_ID = "smae-curso-principal";

beforeEach(async () => {
  process.env.SMAE_SESSION_SECRET = "secreto-pruebas-admin-1234567890";
  process.env.EMBEDDING_ENABLED = "false";
  delete process.env.APP_TOKEN;

  const store = await vite.ssrLoadModule("/lib/students/store.ts");
  await store.resetStudentsForTests();

  const knowledge = await vite.ssrLoadModule("/lib/course/knowledge.ts");
  await knowledge.resetKnowledgeForTests();

  const docs = await vite.ssrLoadModule("/lib/documents/index.ts");
  for (const doc of await docs.listDocuments(COURSE_WORKSPACE_ID)) {
    await docs.removeDocument(COURSE_WORKSPACE_ID, doc.id);
  }

  const client = await vite.ssrLoadModule("/lib/agents/client.ts");
  client.clearDomainCache();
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

async function unusedUrl() {
  const stub = await startStub(() => {});
  await stub.close();
  return stub.url;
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

function buildSamplePdfBytes(text = "Un algoritmo es una secuencia finita y ordenada de pasos que resuelve un problema.") {
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
    `4 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`,
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj;
  }
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

test("separación de autenticación: las rutas de administración exigen APP_TOKEN y una sesión de estudiante no otorga acceso", async () => {
  process.env.APP_TOKEN = "clave-admin-secreta";
  const { signSessionToken } = await vite.ssrLoadModule("/lib/session/index.ts");
  const { GET: getStudents } = await vite.ssrLoadModule("/app/api/admin/students/route.ts");
  const { GET: getKnowledge } = await vite.ssrLoadModule("/app/api/admin/knowledge/route.ts");
  const { GET: getDocuments } = await vite.ssrLoadModule("/app/api/admin/documents/route.ts");

  const studentCookie = `smae_session=${await signSessionToken("11111111-1")}`;

  for (const handler of [getStudents, getKnowledge, getDocuments]) {
    const denied = await handler(new Request("http://localhost/api/admin/test", {
      headers: { Cookie: studentCookie },
    }));
    assert.equal(denied.status, 401);
    assert.deepEqual(await denied.json(), { error: "Se requiere una clave de acceso." });

    const allowed = await handler(new Request("http://localhost/api/admin/test", {
      headers: { Authorization: "Bearer clave-admin-secreta" },
    }));
    assert.equal(allowed.status, 200);
  }
});

test("GET/POST /api/admin/students y PATCH/DELETE /api/admin/students/[rut] administran estudiantes", async () => {
  const { GET, POST } = await vite.ssrLoadModule("/app/api/admin/students/route.ts");
  const { PATCH, DELETE } = await vite.ssrLoadModule("/app/api/admin/students/[rut]/route.ts");

  const listRes = await GET(new Request("http://localhost/api/admin/students"));
  assert.equal(listRes.status, 200);
  const initialList = await listRes.json();
  assert.equal(initialList.students.length, 6);

  const createRes = await POST(new Request("http://localhost/api/admin/students", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      rut: "12.345.678-5",
      name: "Nuevo Estudiante",
      email: "nuevo@ejemplo.cl",
      active: true,
    }),
  }));
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  assert.equal(created.rut, "12345678-5");
  assert.equal(created.name, "Nuevo Estudiante");

  // Duplicate RUT -> 409
  const duplicateRes = await POST(new Request("http://localhost/api/admin/students", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rut: "12345678-5", name: "Duplicado" }),
  }));
  assert.equal(duplicateRes.status, 409);

  // PATCH with Promise params (Next 16)
  const patchRes = await PATCH(
    new Request("http://localhost/api/admin/students/12345678-5", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Nombre Editado", active: false }),
    }),
    { params: Promise.resolve({ rut: "12.345.678-5" }) },
  );
  assert.equal(patchRes.status, 200);
  const patched = await patchRes.json();
  assert.equal(patched.name, "Nombre Editado");
  assert.equal(patched.active, false);

  // DELETE with Promise params (agents down: the deletion still applies)
  process.env.SMAE_AGENTS_URL = await unusedUrl();
  const deleteRes = await DELETE(
    new Request("http://localhost/api/admin/students/12345678-5", { method: "DELETE" }),
    { params: Promise.resolve({ rut: "12345678-5" }) },
  );
  assert.equal(deleteRes.status, 200);
  assert.deepEqual(await deleteRes.json(), { ok: true, progressReset: false });

  // Deleting again -> 404
  const missingDelete = await DELETE(
    new Request("http://localhost/api/admin/students/12345678-5", { method: "DELETE" }),
    { params: Promise.resolve({ rut: "12345678-5" }) },
  );
  assert.equal(missingDelete.status, 404);
});

test("PATCH /api/admin/students/[rut] rechaza un cambio de RUT en el cuerpo en vez de ignorarlo", async () => {
  const { PATCH } = await vite.ssrLoadModule("/app/api/admin/students/[rut]/route.ts");
  const { getStudent } = await vite.ssrLoadModule("/lib/students/store.ts");
  const patch = (body) => PATCH(
    new Request("http://localhost/api/admin/students/20456789-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ rut: "20456789-1" }) },
  );

  const changed = await patch({ rut: "11111111-1", name: "Otro Nombre" });
  assert.equal(changed.status, 400);
  assert.deepEqual(await changed.json(), { error: "El RUT de un estudiante no se puede modificar." });
  assert.equal((await getStudent("20456789-1"))?.name, "Camila Rojas Soto");

  // The same RUT, in any accepted format, is not a change.
  const same = await patch({ rut: "20.456.789-1", name: "Camila Rojas" });
  assert.equal(same.status, 200);
  assert.equal((await same.json()).name, "Camila Rojas");
});

test("GET y DELETE /api/admin/students/[rut]/progress obtienen y reinician el progreso de un estudiante", async () => {
  const stub = await startStub((req, res) => {
    if (req.url === "/dominio" && req.method === "GET") {
      return sendJson(res, 200, DOMAIN_FIXTURE);
    }
    if (req.url === "/estudiantes/11111111-1/modelo" && req.method === "GET") {
      return sendJson(res, 200, {
        studentId: "11111111-1",
        concepts: [
          { id: "plataforma-java-compilacion", name: "Plataforma Java, bytecode y main", partId: "unidad-1", linkClass: "neutral", known: true, missing: [] },
          { id: "tipos-control-consola", name: "Tipos, operadores, control de flujo y consola", partId: "unidad-2", linkClass: "bueno", known: false, missing: [] },
          { id: "arreglos-matrices", name: "Arreglos, matrices (matriz) y arreglos de objetos", partId: "unidad-2", linkClass: "malo", known: false, missing: ["tipos-control-consola"] },
        ],
        known: ["plataforma-java-compilacion"],
        visited: ["plataforma-java-compilacion"],
        log: [],
      });
    }
    if (req.url === "/estudiantes/11111111-1/modelo" && req.method === "DELETE") {
      return sendJson(res, 200, { studentId: "11111111-1", reset: true });
    }
    sendJson(res, 404, { error: "No encontrado" });
  });

  try {
    process.env.SMAE_AGENTS_URL = stub.url;
    const { GET, DELETE } = await vite.ssrLoadModule("/app/api/admin/students/[rut]/progress/route.ts");

    const getRes = await GET(
      new Request("http://localhost/api/admin/students/11111111-1/progress"),
      { params: Promise.resolve({ rut: "11.111.111-1" }) },
    );
    assert.equal(getRes.status, 200);
    const progress = await getRes.json();
    assert.equal(progress.course, "ICI 2241 Programación Avanzada");
    assert.equal(progress.known, 1);
    assert.equal(progress.total, 3);

    const resetRes = await DELETE(
      new Request("http://localhost/api/admin/students/11111111-1/progress", { method: "DELETE" }),
      { params: Promise.resolve({ rut: "11.111.111-1" }) },
    );
    assert.equal(resetRes.status, 200);
    assert.deepEqual(await resetRes.json(), { studentId: "11111111-1", reset: true });

    const notFoundRes = await GET(
      new Request("http://localhost/api/admin/students/12345678-5/progress"),
      { params: Promise.resolve({ rut: "12345678-5" }) },
    );
    assert.equal(notFoundRes.status, 404);
  } finally {
    await stub.close();
  }
});

test("GET /api/admin/course combina el dominio del gateway con el conteo de documentos por parte", async () => {
  const stub = await startStub((req, res) => {
    if (req.url === "/dominio" && req.method === "GET") {
      return sendJson(res, 200, DOMAIN_FIXTURE);
    }
    sendJson(res, 404, { error: "No encontrado" });
  });

  try {
    process.env.SMAE_AGENTS_URL = stub.url;
    const { addDocument } = await vite.ssrLoadModule("/lib/documents/index.ts");
    const { GET } = await vite.ssrLoadModule("/app/api/admin/course/route.ts");

    const docId = crypto.randomUUID();
    await addDocument(COURSE_WORKSPACE_ID, {
      id: docId,
      name: "guia-u1.pdf",
      partId: "unidad-1",
      sizeBytes: 120,
      pages: 1,
      characters: 50,
      createdAt: Date.now(),
      chunks: [{
        id: `${docId}-0`,
        documentId: docId,
        documentName: "guia-u1.pdf",
        page: 1,
        index: 0,
        text: "Contenido de la unidad 1.",
      }],
    });

    const res = await GET(new Request("http://localhost/api/admin/course"));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.course, "ICI 2241 Programación Avanzada");
    assert.equal(body.parts.length, 2);
    assert.equal(body.parts[0].id, "unidad-1");
    assert.equal(body.parts[0].documents, 1);
    assert.equal(body.parts[1].id, "unidad-2");
    assert.equal(body.parts[1].documents, 0);
  } finally {
    await stub.close();
  }
});

test("POST/GET /api/admin/documents y DELETE /api/admin/documents/[id] validan partId contra el gateway y gestionan PDFs", async () => {
  const downUrl = await unusedUrl();
  process.env.SMAE_AGENTS_URL = downUrl;

  const { GET, POST } = await vite.ssrLoadModule("/app/api/admin/documents/route.ts");
  const { DELETE } = await vite.ssrLoadModule("/app/api/admin/documents/[id]/route.ts");

  const pdfBytes = buildSamplePdfBytes();

  // Gateway down -> 503 with exact message
  const formDown = new FormData();
  formDown.set("file", new File([pdfBytes], "apuntes-u1.pdf", { type: "application/pdf" }));
  formDown.set("partId", "unidad-1");
  const downRes = await POST(new Request("http://localhost/api/admin/documents", {
    method: "POST",
    body: formDown,
  }));
  assert.equal(downRes.status, 503);
  assert.deepEqual(await downRes.json(), {
    error: "No fue posible validar la parte del curso: los agentes no están disponibles.",
  });

  // Start stub gateway for domain validation
  const stub = await startStub((req, res) => {
    if (req.url === "/dominio" && req.method === "GET") {
      return sendJson(res, 200, DOMAIN_FIXTURE);
    }
    sendJson(res, 404, { error: "No encontrado" });
  });

  try {
    process.env.SMAE_AGENTS_URL = stub.url;

    // Unknown partId -> 400
    const formUnknownPart = new FormData();
    formUnknownPart.set("file", new File([pdfBytes], "apuntes.pdf", { type: "application/pdf" }));
    formUnknownPart.set("partId", "unidad-99");
    const unknownPartRes = await POST(new Request("http://localhost/api/admin/documents", {
      method: "POST",
      body: formUnknownPart,
    }));
    assert.equal(unknownPartRes.status, 400);

    // Valid upload -> 201
    const formValid = new FormData();
    formValid.set("file", new File([pdfBytes], "apuntes-u1.pdf", { type: "application/pdf" }));
    formValid.set("partId", "unidad-1");
    const uploadRes = await POST(new Request("http://localhost/api/admin/documents", {
      method: "POST",
      body: formValid,
    }));
    assert.equal(uploadRes.status, 201);
    const uploaded = await uploadRes.json();
    const docId = uploaded.id ?? uploaded.document?.id;
    assert.equal(typeof docId, "string");
    assert.equal(uploaded.partId ?? uploaded.document?.partId, "unidad-1");

    // GET lists the uploaded CourseDocument
    const listRes = await GET(new Request("http://localhost/api/admin/documents"));
    assert.equal(listRes.status, 200);
    const listed = await listRes.json();
    assert.equal(listed.documents.length, 1);
    assert.equal(listed.documents[0].id, docId);
    assert.equal(listed.documents[0].partId, "unidad-1");
    assert.equal(listed.documents[0].name, "apuntes-u1.pdf");

    // DELETE removes the document
    const delRes = await DELETE(
      new Request(`http://localhost/api/admin/documents/${docId}`, { method: "DELETE" }),
      { params: Promise.resolve({ id: docId }) },
    );
    assert.equal(delRes.status, 200);
    assert.deepEqual(await delRes.json(), { ok: true });

    const listAfter = await (await GET(new Request("http://localhost/api/admin/documents"))).json();
    assert.equal(listAfter.documents.length, 0);
  } finally {
    await stub.close();
  }
});

test("GET y PUT /api/admin/knowledge consultan y actualizan KnowledgeSettings", async () => {
  const { GET, PUT } = await vite.ssrLoadModule("/app/api/admin/knowledge/route.ts");

  const initialRes = await GET(new Request("http://localhost/api/admin/knowledge"));
  assert.equal(initialRes.status, 200);
  assert.deepEqual(await initialRes.json(), { strategy: "rag" });

  const putCag = await PUT(new Request("http://localhost/api/admin/knowledge", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ strategy: "cag" }),
  }));
  assert.equal(putCag.status, 200);
  assert.deepEqual(await putCag.json(), { strategy: "cag" });

  const afterPut = await GET(new Request("http://localhost/api/admin/knowledge"));
  assert.deepEqual(await afterPut.json(), { strategy: "cag" });

  const invalidPut = await PUT(new Request("http://localhost/api/admin/knowledge", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ strategy: "otra" }),
  }));
  assert.equal(invalidPut.status, 400);
});
