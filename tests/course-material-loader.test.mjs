import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";

import { loadCourseMaterial } from "../scripts/load-course-material.mjs";

const TOKEN = "secret-token-do-not-print";

function collector() {
  const chunks = [];
  return { write: (text) => chunks.push(String(text)), text: () => chunks.join("") };
}

async function readBody(request) {
  const parts = [];
  for await (const part of request) parts.push(part);
  return Buffer.concat(parts);
}

async function startMock({
  existing = [],
  failFile = null,
  authStatus = null,
  parts = ["unidad-1", "unidad-2"],
  embeddingsEnabled,
} = {}) {
  const uploads = [];
  const deletes = [];
  const seenAuth = [];
  const server = createServer(async (request, response) => {
    seenAuth.push(request.headers.authorization ?? "");
    const json = (status, body) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    if (authStatus) return json(authStatus, { error: "Se requiere una clave de acceso." });
    if (request.url === "/api/admin/course" && request.method === "GET") {
      return json(200, { course: "x", parts: parts.map((id) => ({ id })) });
    }
    if (request.url === "/api/admin/documents" && request.method === "GET") {
      return json(200, {
        documents: existing,
        ...(embeddingsEnabled === undefined ? {} : { embeddingsEnabled }),
      });
    }
    if (request.method === "DELETE" && request.url?.startsWith("/api/admin/documents/")) {
      deletes.push(decodeURIComponent(request.url.split("/").pop()));
      return json(200, { ok: true });
    }
    if (request.url === "/api/admin/documents" && request.method === "POST") {
      const raw = await readBody(request);
      const text = raw.toString("latin1");
      const partId = /name="partId"\r\n\r\n([^\r]+)/.exec(text)?.[1];
      const fileName = /filename="([^"]+)"/.exec(text)?.[1];
      uploads.push({ partId, fileName });
      if (fileName === failFile) return json(415, { error: "Solo se admiten archivos PDF." });
      return json(201, { document: { id: "d", name: fileName, partId } });
    }
    return json(404, { error: "no" });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    uploads,
    deletes,
    seenAuth,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

describe("course material loader", () => {
  let dir;

  before(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "smae-material-"));
    for (const [folder, files] of Object.entries({
      "unidad-1": ["a.pdf"],
      "unidad-2": ["b.pdf", "c.pdf"],
      "informacion-curso": ["admin.pdf"],
    })) {
      await mkdir(path.join(dir, folder), { recursive: true });
      for (const file of files) await writeFile(path.join(dir, folder, file), "%PDF-1.4 fake");
    }
    await writeFile(path.join(dir, "unidad-2", "notes.txt"), "ignored");
  });

  after(() => rm(dir, { recursive: true, force: true }));

  async function run(mock, overrides = {}) {
    const out = collector();
    const err = collector();
    const code = await loadCourseMaterial({
      baseUrl: mock.url,
      materialDir: dir,
      token: TOKEN,
      out,
      err,
      ...overrides,
    });
    return { code, out: out.text(), err: err.text() };
  }

  test("uploads each PDF with the partId of its folder and skips non-part folders", async () => {
    const mock = await startMock();
    const result = await run(mock);
    await mock.close();
    assert.equal(result.code, 0);
    assert.deepEqual(
      mock.uploads.sort((a, b) => a.fileName.localeCompare(b.fileName)),
      [
        { partId: "unidad-1", fileName: "a.pdf" },
        { partId: "unidad-2", fileName: "b.pdf" },
        { partId: "unidad-2", fileName: "c.pdf" },
      ],
    );
    assert.match(result.out, /informacion-curso/);
    assert.match(result.out, /omitid/i);
  });

  test("skips files already stored with the same name and partId", async () => {
    const mock = await startMock({
      existing: [
        { id: "1", name: "a.pdf", partId: "unidad-1" },
        { id: "2", name: "b.pdf", partId: "unidad-1" },
      ],
    });
    const result = await run(mock);
    await mock.close();
    assert.equal(result.code, 0);
    assert.deepEqual(
      mock.uploads.map((u) => `${u.partId}/${u.fileName}`).sort(),
      ["unidad-2/b.pdf", "unidad-2/c.pdf"],
    );
  });

  test("deletes and re-uploads a stored document that has no embeddings", async () => {
    const mock = await startMock({
      embeddingsEnabled: true,
      existing: [
        { id: "id-a", name: "a.pdf", partId: "unidad-1", embeddingModel: null },
        { id: "id-b", name: "b.pdf", partId: "unidad-2", embeddingModel: "qwen3-embedding:4b" },
        { id: "id-c", name: "c.pdf", partId: "unidad-2", embeddingModel: "qwen3-embedding:4b" },
      ],
    });
    const result = await run(mock);
    await mock.close();
    assert.equal(result.code, 0);
    assert.deepEqual(mock.deletes, ["id-a"]);
    assert.deepEqual(mock.uploads, [{ partId: "unidad-1", fileName: "a.pdf" }]);
    assert.match(result.out, /reindexado: unidad-1\/a\.pdf/);
    assert.match(result.out, /omitido \(ya cargado\): unidad-2\/b\.pdf/);
    assert.match(result.out, /1 reindexados/);
  });

  test("does not reindex when the server reports embeddings disabled", async () => {
    const mock = await startMock({
      embeddingsEnabled: false,
      existing: [
        { id: "id-a", name: "a.pdf", partId: "unidad-1", embeddingModel: null },
        { id: "id-b", name: "b.pdf", partId: "unidad-2", embeddingModel: null },
        { id: "id-c", name: "c.pdf", partId: "unidad-2", embeddingModel: null },
      ],
    });
    const result = await run(mock);
    await mock.close();
    assert.equal(result.code, 0);
    assert.deepEqual(mock.deletes, []);
    assert.deepEqual(mock.uploads, []);
    assert.match(result.out, /embeddings (están )?desactivados/i);
  });

  test("a document without a known embeddings flag from an older server is skipped", async () => {
    const mock = await startMock({
      existing: [{ id: "id-a", name: "a.pdf", partId: "unidad-1" }],
    });
    const result = await run(mock);
    await mock.close();
    assert.deepEqual(mock.deletes, []);
    assert.ok(!mock.uploads.some((u) => u.fileName === "a.pdf"));
  });

  test("a failed upload is reported with the server message and exits non-zero", async () => {
    const mock = await startMock({ failFile: "c.pdf" });
    const result = await run(mock);
    await mock.close();
    assert.notEqual(result.code, 0);
    assert.match(result.out + result.err, /c\.pdf/);
    assert.match(result.out + result.err, /Solo se admiten archivos PDF\./);
    assert.equal(mock.uploads.length, 3);
  });

  test("sends the token as bearer but never prints it", async () => {
    const mock = await startMock({ failFile: "c.pdf" });
    const result = await run(mock);
    await mock.close();
    assert.ok(mock.seenAuth.length > 0);
    assert.ok(mock.seenAuth.every((header) => header === `Bearer ${TOKEN}`));
    assert.ok(!(result.out + result.err).includes(TOKEN));
  });

  test("401 prints a Spanish APP_TOKEN hint and exits non-zero", async () => {
    const mock = await startMock({ authStatus: 401 });
    const result = await run(mock);
    await mock.close();
    assert.notEqual(result.code, 0);
    assert.match(result.err, /APP_TOKEN/);
    assert.match(result.err, /\.env\.local/);
    assert.ok(!(result.out + result.err).includes(TOKEN));
    assert.equal(mock.uploads.length, 0);
  });

  test("unreachable manager prints a clear message and exits non-zero", async () => {
    const mock = await startMock();
    await mock.close();
    const result = await run(mock);
    assert.notEqual(result.code, 0);
    assert.match(result.err, /No se pudo conectar con el gestor en /);
    assert.match(result.err, /npm run dev/);
  });

  test("falls back to the unidad-N pattern when the course endpoint is unavailable", async () => {
    const mock = await startMock({ parts: [] });
    // An empty part list from the server is not usable: the pattern decides.
    const result = await run(mock);
    await mock.close();
    assert.equal(result.code, 0);
    assert.equal(mock.uploads.length, 3);
  });
});
