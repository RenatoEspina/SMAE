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
  try {
    const store = await vite.ssrLoadModule("/lib/students/store.ts");
    await store.resetStudentsForTests?.();
  } catch {
    // Ignore before module exists.
  }
});

function extractCookieValue(setCookieHeader) {
  const match = /^smae_session=([^;]*)/.exec(setCookieHeader ?? "");
  return match ? match[1] : "";
}

test("ciclo de sesión: POST inicia sesión y fija cookie firmada, GET devuelve el estudiante y DELETE limpia la cookie", async () => {
  const previousSecret = process.env.SMAE_SESSION_SECRET;
  const previousTtl = process.env.SMAE_SESSION_TTL_SECONDS;
  process.env.SMAE_SESSION_SECRET = "secreto-de-prueba-32-caracteres-123456";
  process.env.SMAE_SESSION_TTL_SECONDS = "3600";

  try {
    const { POST, GET, DELETE } = await vite.ssrLoadModule("/app/api/session/route.ts");

    const loginRes = await POST(new Request("http://localhost/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rut: "20.456.789-1" }),
    }));
    assert.equal(loginRes.status, 200);
    const setCookie = loginRes.headers.get("set-cookie") ?? "";
    assert.match(setCookie, /^smae_session=/);
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Lax/);
    assert.match(setCookie, /Path=\//);
    assert.match(setCookie, /Max-Age=3600/);
    assert.doesNotMatch(setCookie, /;\s*Secure/i);

    const token = extractCookieValue(setCookie);
    const parts = token.split(".");
    assert.equal(parts.length, 4);
    assert.equal(Buffer.from(parts[0], "base64url").toString("utf8"), "20456789-1");
    assert.match(parts[1], /^\d+$/);
    assert.match(parts[2], /^[A-Za-z0-9_-]{22}$/, "random session id registered server-side");

    const loginBody = await loginRes.json();
    assert.deepEqual(loginBody.student, {
      rut: "20456789-1",
      rutDisplay: "20.456.789-1",
      name: "Camila Rojas Soto",
    });
    assert.equal(typeof loginBody.expiresAt, "number");

    const getRes = await GET(new Request("http://localhost/api/session", {
      headers: { Cookie: `smae_session=${token}` },
    }));
    assert.equal(getRes.status, 200);
    const getBody = await getRes.json();
    assert.deepEqual(getBody.student, loginBody.student);

    const delRes = await DELETE(new Request("http://localhost/api/session"));
    assert.equal(delRes.status, 200);
    assert.match(delRes.headers.get("set-cookie") ?? "", /Max-Age=0/);
  } finally {
    if (previousSecret === undefined) delete process.env.SMAE_SESSION_SECRET;
    else process.env.SMAE_SESSION_SECRET = previousSecret;
    if (previousTtl === undefined) delete process.env.SMAE_SESSION_TTL_SECONDS;
    else process.env.SMAE_SESSION_TTL_SECONDS = previousTtl;
  }
});

test("POST /api/session responde 400 para RUT inválido y 401 con el mismo mensaje para desconocido o inactivo", async () => {
  const { POST } = await vite.ssrLoadModule("/app/api/session/route.ts");

  const badFormat = await POST(new Request("http://localhost/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rut: "12.345.678-9" }),
  }));
  assert.equal(badFormat.status, 400);
  assert.deepEqual(await badFormat.json(), { error: "El RUT no es válido." });

  const unknown = await POST(new Request("http://localhost/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rut: "12.345.678-5" }),
  }));
  assert.equal(unknown.status, 401);
  assert.deepEqual(await unknown.json(), { error: "No fue posible iniciar sesión con ese RUT." });

  const inactive = await POST(new Request("http://localhost/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rut: "22.333.444-K" }),
  }));
  assert.equal(inactive.status, 401);
  assert.deepEqual(await inactive.json(), { error: "No fue posible iniciar sesión con ese RUT." });
});

test("la verificación rechaza firmas alteradas, cookies expiradas y estudiantes inactivos", async () => {
  const previousSecret = process.env.SMAE_SESSION_SECRET;
  process.env.SMAE_SESSION_SECRET = "secreto-fijo-para-verificar-seguridad";

  try {
    const { signSessionToken } = await vite.ssrLoadModule("/lib/session/index.ts");
    const { updateStudent } = await vite.ssrLoadModule("/lib/students/store.ts");
    const { GET } = await vite.ssrLoadModule("/app/api/session/route.ts");

    const nowSec = Math.floor(Date.now() / 1000);
    const validToken = await signSessionToken("11111111-1", nowSec + 600);
    const [rutB64, exp, sig] = validToken.split(".");

    // Tampered signature
    const tamperedSig = sig.slice(0, -2) + (sig.endsWith("AA") ? "BB" : "AA");
    const tamperedRes = await GET(new Request("http://localhost/api/session", {
      headers: { Cookie: `smae_session=${rutB64}.${exp}.${tamperedSig}` },
    }));
    assert.equal(tamperedRes.status, 401);

    // Tampered RUT with original signature
    const otherRutB64 = Buffer.from("20456789-1", "utf8").toString("base64url");
    const swappedRes = await GET(new Request("http://localhost/api/session", {
      headers: { Cookie: `smae_session=${otherRutB64}.${exp}.${sig}` },
    }));
    assert.equal(swappedRes.status, 401);

    // Expired cookie
    const expiredToken = await signSessionToken("11111111-1", nowSec - 10);
    const expiredRes = await GET(new Request("http://localhost/api/session", {
      headers: { Cookie: `smae_session=${expiredToken}` },
    }));
    assert.equal(expiredRes.status, 401);

    // Deactivated student after login
    await updateStudent("11111111-1", { active: false });
    const deactivatedRes = await GET(new Request("http://localhost/api/session", {
      headers: { Cookie: `smae_session=${validToken}` },
    }));
    assert.equal(deactivatedRes.status, 401);
  } finally {
    if (previousSecret === undefined) delete process.env.SMAE_SESSION_SECRET;
    else process.env.SMAE_SESSION_SECRET = previousSecret;
  }
});

test("Set-Cookie agrega Secure cuando la URL es https o x-forwarded-proto es https", async () => {
  const { POST, DELETE } = await vite.ssrLoadModule("/app/api/session/route.ts");

  const httpsRes = await POST(new Request("https://smae.ejemplo.cl/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rut: "11111111-1" }),
  }));
  assert.equal(httpsRes.status, 200);
  assert.match(httpsRes.headers.get("set-cookie") ?? "", /;\s*Secure\b/);

  const forwardedRes = await POST(new Request("http://localhost/api/session", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-forwarded-proto": "https",
    },
    body: JSON.stringify({ rut: "11111111-1" }),
  }));
  assert.equal(forwardedRes.status, 200);
  assert.match(forwardedRes.headers.get("set-cookie") ?? "", /;\s*Secure\b/);

  const clearRes = await DELETE(new Request("http://localhost/api/session", {
    headers: { "x-forwarded-proto": "https" },
  }));
  assert.match(clearRes.headers.get("set-cookie") ?? "", /;\s*Secure\b/);
});

test("cuando SMAE_SESSION_SECRET no está definido se genera un secreto por proceso y se advierte una sola vez", async () => {
  const previousSecret = process.env.SMAE_SESSION_SECRET;
  delete process.env.SMAE_SESSION_SECRET;
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));

  try {
    const { signSessionToken, verifySessionToken, resetFallbackSecretForTests } = await vite.ssrLoadModule("/lib/session/index.ts");
    resetFallbackSecretForTests?.();

    const nowSec = Math.floor(Date.now() / 1000);
    const token1 = await signSessionToken("11111111-1", nowSec + 300);
    const token2 = await signSessionToken("20456789-1", nowSec + 300);

    const verified1 = await verifySessionToken(token1);
    const verified2 = await verifySessionToken(token2);
    assert.equal(verified1?.student.rut, "11111111-1");
    assert.equal(verified2?.student.rut, "20456789-1");
    assert.equal(warnings.filter((w) => /SMAE_SESSION_SECRET/.test(w)).length, 1);
  } finally {
    console.warn = originalWarn;
    if (previousSecret === undefined) delete process.env.SMAE_SESSION_SECRET;
    else process.env.SMAE_SESSION_SECRET = previousSecret;
  }
});
