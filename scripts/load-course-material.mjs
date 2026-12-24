#!/usr/bin/env node
// Uploads the course PDFs in material-curso/<partId>/ to the running manager.
// Idempotent: files already stored with the same name and partId are skipped,
// except documents stored without embeddings, which are deleted and uploaded again.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_BASE_URL = "http://127.0.0.1:3000";
const DEFAULT_MATERIAL_DIR = "material-curso";
const FALLBACK_PART_PATTERN = /^unidad-\d+$/;

class AuthError extends Error {}
class UnreachableError extends Error {}

async function request(fetchImpl, url, init) {
  let response;
  try {
    response = await fetchImpl(url, init);
  } catch (error) {
    throw new UnreachableError(error instanceof Error ? error.message : String(error));
  }
  if (response.status === 401 || response.status === 403) throw new AuthError();
  return response;
}

async function errorMessage(response) {
  try {
    const body = await response.json();
    if (body && typeof body.error === "string") return body.error;
  } catch {
    // Fall through to the generic message.
  }
  return `El gestor respondió con el estado ${response.status}.`;
}

async function fetchPartIds(fetchImpl, baseUrl, headers) {
  const response = await request(fetchImpl, `${baseUrl}/api/admin/course`, { headers });
  if (!response.ok) return null;
  try {
    const body = await response.json();
    const ids = Array.isArray(body?.parts)
      ? body.parts.map((part) => part?.id).filter((id) => typeof id === "string")
      : [];
    return ids.length > 0 ? new Set(ids) : null;
  } catch {
    return null;
  }
}

export async function loadCourseMaterial({
  baseUrl = DEFAULT_BASE_URL,
  materialDir = DEFAULT_MATERIAL_DIR,
  token = "",
  out = process.stdout,
  err = process.stderr,
  fetchImpl = globalThis.fetch,
} = {}) {
  const base = baseUrl.replace(/\/+$/, "");
  const headers = token ? { authorization: `Bearer ${token}` } : {};
  const say = (text) => out.write(`${text}\n`);
  const complain = (text) => err.write(`${text}\n`);

  let folders;
  try {
    folders = (await readdir(materialDir, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    complain(`No se encontró la carpeta de material: ${materialDir}`);
    return 1;
  }

  try {
    const knownParts = await fetchPartIds(fetchImpl, base, headers);
    const isPart = (name) => (knownParts ? knownParts.has(name) : FALLBACK_PART_PATTERN.test(name));

    const listing = await request(fetchImpl, `${base}/api/admin/documents`, { headers });
    if (!listing.ok) {
      complain(`No fue posible listar los documentos: ${await errorMessage(listing)}`);
      return 1;
    }
    const listed = await listing.json();
    const storedDocs = new Map(
      (Array.isArray(listed?.documents) ? listed.documents : []).map((doc) => [`${doc.partId}\u0000${doc.name}`, doc]),
    );
    const embeddingsDisabled = listed?.embeddingsEnabled === false;

    const totals = { uploaded: 0, reindexed: 0, skipped: 0, failed: 0 };
    for (const folder of folders) {
      if (!isPart(folder)) {
        say(`Carpeta omitida (no es una unidad del curso): ${folder}`);
        continue;
      }
      const files = (await readdir(path.join(materialDir, folder)))
        .filter((name) => name.toLowerCase().endsWith(".pdf"))
        .sort();
      for (const name of files) {
        const label = `${folder}/${name}`;
        const existing = storedDocs.get(`${folder}\u0000${name}`);
        let reindexing = false;
        if (existing) {
          // Only an explicit null means "stored without embeddings"; older servers omit the field.
          const lacksEmbeddings = existing.embeddingModel === null;
          if (lacksEmbeddings && embeddingsDisabled) {
            totals.skipped += 1;
            say(`omitido (sin embeddings; los embeddings están desactivados en el gestor): ${label}`);
            continue;
          }
          if (!lacksEmbeddings || typeof existing.id !== "string") {
            totals.skipped += 1;
            say(`omitido (ya cargado): ${label}`);
            continue;
          }
          const removal = await request(fetchImpl, `${base}/api/admin/documents/${encodeURIComponent(existing.id)}`, {
            method: "DELETE",
            headers,
          });
          if (!removal.ok) {
            totals.failed += 1;
            complain(`fallido: ${label}: no se pudo eliminar el documento sin embeddings: ${await errorMessage(removal)}`);
            continue;
          }
          reindexing = true;
        }
        const bytes = await readFile(path.join(materialDir, folder, name));
        const form = new FormData();
        form.set("partId", folder);
        form.set("file", new Blob([bytes], { type: "application/pdf" }), name);
        const response = await request(fetchImpl, `${base}/api/admin/documents`, {
          method: "POST",
          headers,
          body: form,
        });
        if (response.ok) {
          if (reindexing) {
            totals.reindexed += 1;
            say(`reindexado: ${label}`);
          } else {
            totals.uploaded += 1;
            say(`cargado: ${label}`);
          }
        } else {
          totals.failed += 1;
          complain(`fallido: ${label}: ${await errorMessage(response)}`);
        }
      }
    }

    say(`Resumen: ${totals.uploaded} cargados, ${totals.reindexed} reindexados, ${totals.skipped} omitidos, ${totals.failed} fallidos.`);
    return totals.failed > 0 ? 1 : 0;
  } catch (error) {
    if (error instanceof AuthError) {
      complain("El gestor rechazó la clave de acceso. Revisa APP_TOKEN en .env.local.");
      return 1;
    }
    if (error instanceof UnreachableError) {
      complain(`No se pudo conectar con el gestor en ${base}. Inícialo con npm run dev.`);
      return 1;
    }
    throw error;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  loadCourseMaterial({
    baseUrl: process.env.SMAE_MANAGER_URL || DEFAULT_BASE_URL,
    materialDir: process.env.SMAE_MATERIAL_DIR || DEFAULT_MATERIAL_DIR,
    token: process.env.APP_TOKEN || "",
  }).then(
    (code) => process.exit(code),
    (error) => {
      process.stderr.write(`Error inesperado: ${error instanceof Error ? error.message : String(error)}\n`);
      process.exit(1);
    },
  );
}
