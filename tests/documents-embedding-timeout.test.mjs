import assert from "node:assert/strict";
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

after(async () => {
  await vite.close();
});

function buildPdfBytes(lines) {
  const shown = lines.map((line) => `(${line}) Tj T*`).join("\n");
  const stream = `BT /F1 10 Tf 12 TL 20 780 Td\n${shown}\nET`;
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

function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    }, { once: true });
  });
}

test("el tiempo límite de embeddings se aplica por lote y no a todo el PDF", async () => {
  const { indexPdf } = await vite.ssrLoadModule("/lib/documents/pdf.ts");
  const originalFetch = globalThis.fetch;
  const names = ["EMBEDDING_ENABLED", "EMBEDDING_PROVIDER", "EMBEDDING_MODEL", "EMBEDDING_BATCH_SIZE", "EMBEDDING_TIMEOUT_MS"];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));

  process.env.EMBEDDING_ENABLED = "true";
  process.env.EMBEDDING_PROVIDER = "ollama";
  process.env.EMBEDDING_MODEL = "qwen3-embedding:4b";
  process.env.EMBEDDING_BATCH_SIZE = "1";
  process.env.EMBEDDING_TIMEOUT_MS = "5000";

  let calls = 0;
  globalThis.fetch = async (_input, init) => {
    calls += 1;
    await delay(2000, init?.signal);
    const body = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ embeddings: body.input.map(() => [1, 0]) }), { status: 200 });
  };

  try {
    const lines = Array.from({ length: 70 }, (_, i) => `Linea ${i}: palabra del curso de programacion orientada a objetos en Java.`);
    const bytes = buildPdfBytes(lines);
    const started = Date.now();
    const indexed = await indexPdf(bytes, "largo.pdf", bytes.byteLength);
    const elapsed = Date.now() - started;

    assert.ok(indexed.chunks.length >= 3, `se esperaban al menos 3 fragmentos, hubo ${indexed.chunks.length}`);
    assert.equal(calls, indexed.chunks.length);
    assert.ok(elapsed > 5000, `el total (${elapsed} ms) debía superar el tiempo límite`);
    assert.ok(indexed.chunks.every((chunk) => Array.isArray(chunk.embedding)));
    assert.equal(indexed.embeddingModel, "qwen3-embedding:4b");
  } finally {
    globalThis.fetch = originalFetch;
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  }
});
