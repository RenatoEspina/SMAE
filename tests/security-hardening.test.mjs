import assert from "node:assert/strict";
import { createServer as createHttpServer } from "node:http";
import test, { after, beforeEach } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

// D1: admin routes without APP_TOKEN only answer local requests.
// D2: sessions are server-side and can be revoked.
// D3: /api/config only reveals the provider and model to authorized callers.

const root = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const vite = await createServer({
  appType: "custom",
  configFile: false,
  root,
  resolve: { alias: { "@": root } },
  server: { middlewareMode: true },
});

after(async () => vite.close());

const load = (path) => vite.ssrLoadModule(path);

beforeEach(async () => {
  process.env.SMAE_SESSION_SECRET = "secreto-pruebas-seguridad-1234567890";
  process.env.EMBEDDING_ENABLED = "false";
  delete process.env.APP_TOKEN;
  delete process.env.SMAE_AGENTS_URL;
  await (await load("/lib/students/store.ts")).resetStudentsForTests();
  await (await load("/lib/session/index.ts")).resetSessionsForTests();
});

async function startGateway() {
  const requests = [];
  const server = createHttpServer((request, response) => {
    requests.push({ method: request.method, url: request.url });
    const match = request.url.match(/^\/estudiantes\/([^/]+)\/modelo$/);
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify(match ? { studentId: decodeURIComponent(match[1]), reset: true } : {}));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    requests,
    close: () => new Promise((resolve) => {
      server.closeAllConnections();
      server.close(resolve);
    }),
  };
}

async function unusedUrl() {
  const gateway = await startGateway();
  await gateway.close();
  return gateway.url;
}

function tunnelRequest(path, init = {}) {
  return new Request(`https://llmtest.example.org${path}`, {
    ...init,
    headers: { "cf-connecting-ip": "203.0.113.7", ...(init.headers ?? {}) },
  });
}

async function login(rut) {
  const { POST } = await load("/app/api/session/route.ts");
  const response = await POST(new Request("http://localhost/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rut }),
  }));
  assert.equal(response.status, 200);
  const cookie = response.headers.get("set-cookie").split(";")[0];
  return cookie;
}

async function whoAmI(cookie) {
  const { GET } = await load("/app/api/session/route.ts");
  return GET(new Request("http://localhost/api/session", { headers: { cookie } }));
}

const rutParams = (rut) => ({ params: Promise.resolve({ rut }) });

// ---------------------------------------------------------------------------
// D1
// ---------------------------------------------------------------------------

test("D1: sin APP_TOKEN, isAuthorized acepta solo peticiones locales", async () => {
  const { isAuthorized } = await load("/lib/http/request.ts");
  assert.equal(isAuthorized(new Request("http://127.0.0.1:3000/api/health")), true);
  assert.equal(isAuthorized(new Request("http://localhost:3000/api/health")), true);
  assert.equal(isAuthorized(new Request("http://[::1]:3000/api/health")), true);
  assert.equal(isAuthorized(new Request("https://llmtest.example.org/api/health")), false);
  assert.equal(isAuthorized(new Request("http://127.0.0.1:3000/api/health", {
    headers: { "cf-connecting-ip": "203.0.113.7" },
  })), false, "a request that came through Cloudflare is never local");
  assert.equal(isAuthorized(new Request("http://127.0.0.1:3000/api/health", {
    headers: { "x-forwarded-for": "203.0.113.7" },
  })), false, "a proxied request is never local");
});

test("D1: el servidor de desarrollo (Miniflare) marca las peticiones locales con cf-connecting-ip de loopback", async () => {
  // Observed with `npm run dev`: Miniflare adds `cf-connecting-ip: 127.0.0.1`
  // to every local request and keeps a value that is already present, which
  // is what a request through the real Cloudflare Tunnel carries.
  const { isAuthorized } = await load("/lib/http/request.ts");
  assert.equal(isAuthorized(new Request("http://127.0.0.1:3000/api/health", {
    headers: { "cf-connecting-ip": "127.0.0.1", "x-forwarded-host": "127.0.0.1:3000" },
  })), true);
  assert.equal(isAuthorized(new Request("http://localhost:3000/api/health", {
    headers: { "cf-connecting-ip": "::1" },
  })), true);
  assert.equal(isAuthorized(new Request("http://127.0.0.1:3000/api/health", {
    headers: { "cf-connecting-ip": "127.0.0.1", "x-forwarded-for": "203.0.113.7, 127.0.0.1" },
  })), false, "any non-loopback hop makes the request remote");
});

test("D1: cf-connecting-ip solo cuenta como local si es una única IP de loopback válida", async () => {
  const { isAuthorized } = await load("/lib/http/request.ts");
  const withConnectingIp = (value) => isAuthorized(new Request("http://127.0.0.1:3000/api/health", {
    headers: { "cf-connecting-ip": value },
  }));
  for (const spoofed of [
    "127.0.0.1, 203.0.113.7",
    "127.0.0.1,203.0.113.7",
    "127.evil.example",
    "127.0.0.1.attacker.example",
    "127.0.0.256",
    "127.0.0",
    "::ffff:127.0.0.1, 203.0.113.7",
    "",
  ]) {
    assert.equal(withConnectingIp(spoofed), false, `"${spoofed}" must count as remote`);
  }
  for (const loopback of ["127.0.0.1", "127.1.2.3", "::1", "::ffff:127.0.0.1", " 127.0.0.1 "]) {
    assert.equal(withConnectingIp(loopback), true, `"${loopback}" is loopback`);
  }
  assert.equal(isAuthorized(new Request("http://127.0.0.1:3000/api/health", {
    headers: { "x-forwarded-for": "127.0.0.1, 127.evil.example" },
  })), false, "every x-forwarded-for hop must be a valid loopback address");
});

test("D1: con APP_TOKEN se mantiene la verificación por clave en cualquier origen", async () => {
  process.env.APP_TOKEN = "clave-larga-de-pruebas";
  const { isAuthorized } = await load("/lib/http/request.ts");
  assert.equal(isAuthorized(new Request("http://127.0.0.1:3000/api/health")), false);
  assert.equal(isAuthorized(tunnelRequest("/api/health", {
    headers: { Authorization: "Bearer clave-larga-de-pruebas" },
  })), true);
});

test("D1: por el túnel y sin APP_TOKEN, las rutas de administración responden 401", async () => {
  const { GET } = await load("/app/api/admin/students/route.ts");
  const response = await GET(tunnelRequest("/api/admin/students"));
  assert.equal(response.status, 401);

  const local = await GET(new Request("http://localhost/api/admin/students"));
  assert.equal(local.status, 200);
});

test("D1: una sesión de estudiante por el túnel no abre las rutas de administración sin APP_TOKEN", async () => {
  const cookie = await login("20.456.789-1");
  const { GET } = await load("/app/api/admin/students/route.ts");
  const response = await GET(tunnelRequest("/api/admin/students", { headers: { cookie } }));
  assert.equal(response.status, 401);
});

// ---------------------------------------------------------------------------
// D2
// ---------------------------------------------------------------------------

test("D2: cerrar sesión revoca la cookie aunque se vuelva a enviar", async () => {
  const cookie = await login("20.456.789-1");
  assert.equal((await whoAmI(cookie)).status, 200);

  const { DELETE } = await load("/app/api/session/route.ts");
  const logout = await DELETE(new Request("http://localhost/api/session", {
    method: "DELETE",
    headers: { cookie },
  }));
  assert.equal(logout.status, 200);

  assert.equal((await whoAmI(cookie)).status, 401);
});

test("D2: borrar y volver a crear un RUT no revive sus cookies anteriores", async () => {
  process.env.SMAE_AGENTS_URL = await unusedUrl();
  const cookie = await login("20.456.789-1");

  const item = await load("/app/api/admin/students/[rut]/route.ts");
  const removed = await item.DELETE(
    new Request("http://localhost/api/admin/students/20456789-1", { method: "DELETE" }),
    rutParams("20456789-1"),
  );
  assert.equal(removed.status, 200);

  const list = await load("/app/api/admin/students/route.ts");
  const created = await list.POST(new Request("http://localhost/api/admin/students", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rut: "20.456.789-1", name: "Camila Rojas Soto" }),
  }));
  assert.equal(created.status, 201);

  assert.equal((await whoAmI(cookie)).status, 401);
});

test("D2: desactivar y reactivar a un estudiante no revive sus cookies anteriores", async () => {
  const cookie = await login("20.456.789-1");
  const item = await load("/app/api/admin/students/[rut]/route.ts");
  const patch = (active) => item.PATCH(
    new Request("http://localhost/api/admin/students/20456789-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active }),
    }),
    rutParams("20456789-1"),
  );
  assert.equal((await patch(false)).status, 200);
  assert.equal((await patch(true)).status, 200);
  assert.equal((await whoAmI(cookie)).status, 401);
});

test("D2: borrar a un estudiante reinicia su progreso en los agentes", async () => {
  const gateway = await startGateway();
  process.env.SMAE_AGENTS_URL = gateway.url;
  try {
    const item = await load("/app/api/admin/students/[rut]/route.ts");
    const response = await item.DELETE(
      new Request("http://localhost/api/admin/students/20456789-1", { method: "DELETE" }),
      rutParams("20456789-1"),
    );
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.progressReset, true);
    assert.deepEqual(
      gateway.requests.filter((request) => request.method === "DELETE").map((request) => request.url),
      ["/estudiantes/20456789-1/modelo"],
    );
  } finally {
    await gateway.close();
  }
});

test("D2: si los agentes no responden, el borrado igual se aplica e informa progressReset:false", async () => {
  process.env.SMAE_AGENTS_URL = await unusedUrl();
  const item = await load("/app/api/admin/students/[rut]/route.ts");
  const response = await item.DELETE(
    new Request("http://localhost/api/admin/students/20456789-1", { method: "DELETE" }),
    rutParams("20456789-1"),
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.progressReset, false);
  const { getStudent } = await load("/lib/students/store.ts");
  assert.equal(await getStudent("20456789-1"), null);
});

// ---------------------------------------------------------------------------
// D3
// ---------------------------------------------------------------------------

test("D3: /api/config sin autorización solo informa authRequired", async () => {
  process.env.APP_TOKEN = "clave-larga-de-pruebas";
  const { GET } = await load("/app/api/config/route.ts");
  const response = await GET(new Request("http://localhost/api/config"));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { authRequired: true });
});

test("D3: /api/config con la clave entrega la configuración completa", async () => {
  process.env.APP_TOKEN = "clave-larga-de-pruebas";
  const { GET } = await load("/app/api/config/route.ts");
  const response = await GET(new Request("http://localhost/api/config", {
    headers: { Authorization: "Bearer clave-larga-de-pruebas" },
  }));
  const body = await response.json();
  assert.equal(body.authRequired, true);
  assert.equal(typeof body.provider, "string");
  assert.equal(typeof body.model, "string");
  assert.ok(Array.isArray(body.models));
  assert.equal(typeof body.embedding, "object");
});

test("D3: sin APP_TOKEN, /api/config es completa en local y mínima por el túnel", async () => {
  const { GET } = await load("/app/api/config/route.ts");
  const local = await (await GET(new Request("http://127.0.0.1:3000/api/config"))).json();
  assert.equal(local.authRequired, false);
  assert.equal(typeof local.model, "string");

  const remote = await (await GET(tunnelRequest("/api/config"))).json();
  assert.deepEqual(remote, { authRequired: true });
});

test("D3: las páginas de administración piden /api/config con la clave", async () => {
  const { readFile } = await import("node:fs/promises");
  for (const page of ["app/admin/page.tsx", "app/admin/estudiantes/page.tsx"]) {
    const source = await readFile(new URL(`../${page}`, import.meta.url), "utf8");
    assert.match(source, /fetch\("\/api\/config", \{[^}]*headers: authHeaders\(/, page);
  }
});
