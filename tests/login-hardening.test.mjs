import assert from "node:assert/strict";
import test, { after, beforeEach } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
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
  process.env.SMAE_SESSION_SECRET = "secreto-login-hardening-32-chars-1234";
  delete process.env.APP_TOKEN;

  const storage = await vite.ssrLoadModule("/lib/storage/index.ts");
  storage.useMemoryStorageForTests();

  const store = await vite.ssrLoadModule("/lib/students/store.ts");
  await store.resetStudentsForTests();

  const session = await vite.ssrLoadModule("/lib/session/index.ts");
  session.resetLoginAttemptsForTests?.();
});

function extractCookieValue(setCookieHeader) {
  const match = /^smae_session=([^;]*)/.exec(setCookieHeader ?? "");
  return match ? match[1] : "";
}

test("S3: límite de intentos por RUT (máximo 5 fallos en 10 minutos, el 6º devuelve 429 con Retry-After, y un ingreso exitoso limpia el contador del RUT)", async () => {
  const { POST } = await vite.ssrLoadModule("/app/api/session/route.ts");
  const { createStudent } = await vite.ssrLoadModule("/lib/students/store.ts");

  await createStudent({
    rut: "12.345.678-5",
    name: "Estudiante Con PIN",
    pin: "1234",
  });

  // 4 failed attempts from IP 10.0.0.1 for RUT 12345678-5 -> 401
  for (let i = 1; i <= 4; i += 1) {
    const res = await POST(
      new Request("http://localhost/api/session", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": `10.0.0.${i}`,
        },
        body: JSON.stringify({ rut: "12.345.678-5", pin: "0000" }),
      }),
    );
    assert.equal(res.status, 401, `Intento ${i} debe devolver 401`);
  }

  // Successful login on 5th try clears the RUT counter
  const okRes = await POST(
    new Request("http://localhost/api/session", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "cf-connecting-ip": "10.0.0.50",
      },
      body: JSON.stringify({ rut: "12.345.678-5", pin: "1234" }),
    }),
  );
  assert.equal(okRes.status, 200);

  // Now 5 new failed attempts from distinct IPs for the same RUT -> 401
  for (let i = 1; i <= 5; i += 1) {
    const res = await POST(
      new Request("http://localhost/api/session", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": `10.0.1.${i}`,
        },
        body: JSON.stringify({ rut: "12.345.678-5", pin: "9999" }),
      }),
    );
    assert.equal(res.status, 401, `Fallo ${i} tras limpieza debe devolver 401`);
  }

  // The 6th attempt for that RUT (even from a brand-new IP and with the right PIN) returns 429 with Retry-After
  const sixthRes = await POST(
    new Request("http://localhost/api/session", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "cf-connecting-ip": "10.0.1.99",
      },
      body: JSON.stringify({ rut: "12.345.678-5", pin: "1234" }),
    }),
  );
  assert.equal(sixthRes.status, 429);
  assert.deepEqual(await sixthRes.json(), {
    error: "Demasiados intentos. Espera unos minutos e inténtalo de nuevo.",
  });
  const retryAfter = Number(sixthRes.headers.get("retry-after"));
  assert.ok(Number.isInteger(retryAfter) && retryAfter > 0 && retryAfter <= 600);
});

test("S3: límite de intentos por IP cliente (cf-connecting-ip, primer hop de x-forwarded-for, o 'local')", async () => {
  const { POST } = await vite.ssrLoadModule("/app/api/session/route.ts");

  const ruts = [
    "12.345.678-5",
    "15.987.654-3",
    "22.333.444-K",
    "12.345.678-5",
    "15.987.654-3",
  ];

  // 5 failed attempts from the same first hop in x-forwarded-for across different RUTs
  for (let i = 0; i < 5; i += 1) {
    const res = await POST(
      new Request("http://localhost/api/session", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": `203.0.113.42, 10.0.0.${i + 1}`,
        },
        body: JSON.stringify({ rut: ruts[i] }),
      }),
    );
    assert.equal(res.status, 401);
  }

  // 6th attempt from 203.0.113.42 is blocked with 429 even for a valid active RUT
  const blockedIpRes = await POST(
    new Request("http://localhost/api/session", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "203.0.113.42, 10.0.0.99",
      },
      body: JSON.stringify({ rut: "11.111.111-1" }),
    }),
  );
  assert.equal(blockedIpRes.status, 429);
  assert.deepEqual(await blockedIpRes.json(), {
    error: "Demasiados intentos. Espera unos minutos e inténtalo de nuevo.",
  });
  assert.ok(Number(blockedIpRes.headers.get("retry-after")) > 0);

  // Another IP can still log in with 11.111.111-1
  const otherIpRes = await POST(
    new Request("http://localhost/api/session", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "cf-connecting-ip": "198.51.100.7",
      },
      body: JSON.stringify({ rut: "11.111.111-1" }),
    }),
  );
  assert.equal(otherIpRes.status, 200);
});

test("S3: PIN opcional por estudiante (PBKDF2-SHA-256 >= 100 000 iteraciones, pinRequired solo para activos con PIN, hasPin en admin y revocación de sesiones al cambiar o quitar PIN)", async () => {
  const { GET: getStudents, POST: createStudentRoute } = await vite.ssrLoadModule(
    "/app/api/admin/students/route.ts",
  );
  const { PATCH: patchStudentRoute } = await vite.ssrLoadModule(
    "/app/api/admin/students/[rut]/route.ts",
  );
  const { POST: loginRoute, GET: getSessionRoute } = await vite.ssrLoadModule(
    "/app/api/session/route.ts",
  );
  const { getStoragePorts } = await vite.ssrLoadModule("/lib/storage/index.ts");

  // Invalid PINs are rejected with 400 on POST and PATCH
  for (const badPin of ["123", "123456789", "12a4", "abcd", 1234]) {
    const badCreate = await createStudentRoute(
      new Request("http://localhost/api/admin/students", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rut: "12.345.678-5", name: "Pin Inválido", pin: badPin }),
      }),
    );
    assert.equal(badCreate.status, 400, `Debió rechazar PIN inválido en POST: ${badPin}`);

    const badPatch = await patchStudentRoute(
      new Request("http://localhost/api/admin/students/11111111-1", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: badPin }),
      }),
      { params: Promise.resolve({ rut: "11111111-1" }) },
    );
    assert.equal(badPatch.status, 400, `Debió rechazar PIN inválido en PATCH: ${badPin}`);
  }

  // Create student with a valid 6-digit PIN
  const createRes = await createStudentRoute(
    new Request("http://localhost/api/admin/students", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rut: "12.345.678-5",
        name: "Estudiante Con PIN",
        pin: "482610",
      }),
    }),
  );
  assert.equal(createRes.status, 201);
  const createdBody = await createRes.json();
  assert.equal(createdBody.hasPin, true);
  assert.equal(createdBody.student.hasPin, true);
  assert.equal("pin" in createdBody, false);
  assert.equal("pinHash" in createdBody, false);
  assert.equal("pinSalt" in createdBody, false);

  // Inspect raw storage: PBKDF2 hash and salt are stored, never plaintext PIN
  const ports = await getStoragePorts();
  const stored = await ports.students.get("12345678-5");
  assert.ok(stored?.pinHash && stored.pinHash !== "482610");
  assert.ok(stored?.pinSalt && stored.pinSalt.length >= 16);

  // Admin GET /api/admin/students exposes hasPin: boolean and never returns PIN/hash/salt
  const listBody = await (await getStudents(new Request("http://localhost/api/admin/students"))).json();
  const listedWithPin = listBody.students.find((s) => s.rut === "12345678-5");
  const listedDemo = listBody.students.find((s) => s.rut === "11111111-1");
  assert.equal(listedWithPin?.hasPin, true);
  assert.equal(listedDemo?.hasPin, false);
  assert.equal("pin" in listedWithPin, false);
  assert.equal("pinHash" in listedWithPin, false);

  // Login without PIN for student with PIN -> 401 + pinRequired: true
  const missingPinRes = await loginRoute(
    new Request("http://localhost/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "10.10.0.1" },
      body: JSON.stringify({ rut: "12.345.678-5" }),
    }),
  );
  assert.equal(missingPinRes.status, 401);
  assert.deepEqual(await missingPinRes.json(), {
    error: "No fue posible iniciar sesión con ese RUT.",
    pinRequired: true,
  });

  // Login with wrong PIN -> 401 + pinRequired: true
  const wrongPinRes = await loginRoute(
    new Request("http://localhost/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "10.10.0.2" },
      body: JSON.stringify({ rut: "12.345.678-5", pin: "000000" }),
    }),
  );
  assert.equal(wrongPinRes.status, 401);
  assert.deepEqual(await wrongPinRes.json(), {
    error: "No fue posible iniciar sesión con ese RUT.",
    pinRequired: true,
  });

  // Unknown RUT or inactive student -> 401 WITHOUT pinRequired
  const unknownRes = await loginRoute(
    new Request("http://localhost/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "10.10.0.3" },
      body: JSON.stringify({ rut: "15.987.654-3" }),
    }),
  );
  assert.equal(unknownRes.status, 401);
  assert.deepEqual(await unknownRes.json(), {
    error: "No fue posible iniciar sesión con ese RUT.",
  });

  // Deactivate the student with PIN -> 401 WITHOUT pinRequired
  await patchStudentRoute(
    new Request("http://localhost/api/admin/students/12345678-5", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active: false }),
    }),
    { params: Promise.resolve({ rut: "12345678-5" }) },
  );
  const inactiveWithPinRes = await loginRoute(
    new Request("http://localhost/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "10.10.0.4" },
      body: JSON.stringify({ rut: "12.345.678-5" }),
    }),
  );
  assert.equal(inactiveWithPinRes.status, 401);
  assert.deepEqual(await inactiveWithPinRes.json(), {
    error: "No fue posible iniciar sesión con ese RUT.",
  });

  // Reactivate student and log in with correct PIN -> 200
  await patchStudentRoute(
    new Request("http://localhost/api/admin/students/12345678-5", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active: true }),
    }),
    { params: Promise.resolve({ rut: "12345678-5" }) },
  );
  const okLogin = await loginRoute(
    new Request("http://localhost/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "10.10.0.5" },
      body: JSON.stringify({ rut: "12.345.678-5", pin: "482610" }),
    }),
  );
  assert.equal(okLogin.status, 200);
  const token1 = extractCookieValue(okLogin.headers.get("set-cookie"));
  assert.ok(token1);

  // Changing the PIN revokes existing sessions
  const changePinRes = await patchStudentRoute(
    new Request("http://localhost/api/admin/students/12345678-5", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: "9081" }),
    }),
    { params: Promise.resolve({ rut: "12345678-5" }) },
  );
  assert.equal(changePinRes.status, 200);
  assert.equal((await changePinRes.json()).hasPin, true);

  const checkRevoked1 = await getSessionRoute(
    new Request("http://localhost/api/session", {
      headers: { Cookie: `smae_session=${token1}` },
    }),
  );
  assert.equal(checkRevoked1.status, 401, "Cambiar el PIN debe revocar las sesiones activas");

  // Log in with new PIN -> 200, then clear PIN with null -> revokes session and allows RUT-only login
  const okLogin2 = await loginRoute(
    new Request("http://localhost/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "10.10.0.6" },
      body: JSON.stringify({ rut: "12.345.678-5", pin: "9081" }),
    }),
  );
  assert.equal(okLogin2.status, 200);
  const token2 = extractCookieValue(okLogin2.headers.get("set-cookie"));

  const clearPinRes = await patchStudentRoute(
    new Request("http://localhost/api/admin/students/12345678-5", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: null }),
    }),
    { params: Promise.resolve({ rut: "12345678-5" }) },
  );
  assert.equal(clearPinRes.status, 200);
  assert.equal((await clearPinRes.json()).hasPin, false);

  const checkRevoked2 = await getSessionRoute(
    new Request("http://localhost/api/session", {
      headers: { Cookie: `smae_session=${token2}` },
    }),
  );
  assert.equal(checkRevoked2.status, 401, "Quitar el PIN debe revocar las sesiones activas");

  const rutOnlyLogin = await loginRoute(
    new Request("http://localhost/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "10.10.0.7" },
      body: JSON.stringify({ rut: "12.345.678-5" }),
    }),
  );
  assert.equal(rutOnlyLogin.status, 200);
});

test("S3: isAuthorized compara APP_TOKEN en tiempo constante y StudentLoginForm muestra el campo de PIN cuando pinRequired es true", async () => {
  process.env.APP_TOKEN = "token-secreto-tiempo-constante";
  const { isAuthorized, constantTimeEqualStrings } = await vite.ssrLoadModule("/lib/http/request.ts");
  assert.equal(typeof constantTimeEqualStrings, "function");
  assert.equal(constantTimeEqualStrings("abc", "abc"), true);
  assert.equal(constantTimeEqualStrings("abc", "abd"), false);
  assert.equal(constantTimeEqualStrings("abc", "abcd"), false);

  assert.equal(
    isAuthorized(
      new Request("https://remote.example/api/admin/students", {
        headers: { Authorization: "Bearer token-secreto-tiempo-constante" },
      }),
    ),
    true,
  );
  assert.equal(
    isAuthorized(
      new Request("https://remote.example/api/admin/students", {
        headers: { Authorization: "Bearer token-secreto-tiempo-constantX" },
      }),
    ),
    false,
  );

  const { StudentLoginForm } = await vite.ssrLoadModule("/components/student/login-form.tsx");
  const withoutPinHtml = renderToStaticMarkup(
    React.createElement(StudentLoginForm, {
      rut: "12.345.678-5",
      onRutChange: () => {},
      onSubmit: () => {},
    }),
  );
  assert.doesNotMatch(withoutPinHtml, /type="password"/);

  const withPinHtml = renderToStaticMarkup(
    React.createElement(StudentLoginForm, {
      rut: "12.345.678-5",
      pin: "1234",
      pinRequired: true,
      onRutChange: () => {},
      onPinChange: () => {},
      onSubmit: () => {},
    }),
  );
  assert.match(withPinHtml, /type="password"/);
  assert.match(withPinHtml, /inputMode="numeric"/);
  assert.match(withPinHtml, /autoComplete="current-password"/);
});
