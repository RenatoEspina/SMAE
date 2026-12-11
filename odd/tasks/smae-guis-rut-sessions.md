# smae-guis-rut-sessions
Objective: split SMAE into three GUIs (student chat, LLM/agents administration, student administration), add student sessions keyed by RUT, move document management (RAG/CAG) into the administration, and make retrieval follow the course parts.
Branch: feat/smae-guis-rut-sessions, stacked on feat/smae-student-support-agents at 5dae7db. Delivery: single-pr on top of the previous branch. Test runners: node:test (`node --test tests/<file>`, `npm run test:node`) and JUnit 5 (`mvn -f agentes/pom.xml test`).

## Specs

S1. "la gui del chat cambiala, colores blanco con azul, elimina la opcion de chat libre y la referencia a los agentes"
- The student chat at `/` uses a white and blue palette. The administration GUIs share the same palette, for consistency.
- The chat has no "Chat directo" mode, no mode selector, no model selector, and no agent names, agent status, actions or MAPE-K trace.
- The chat keeps the answer, the sources (document name and page), the recommendation as "what to study next", and the student's progress per course part.
- AHA classes are shown in student language: `bueno` as "Recomendado", `neutral` as "Estudiado", `malo` as "Bloqueado" with "Requiere: …".

S2. "ahora tendremos 3 gui, una gui debe ser para manejar los llm y los agentes otra, para el chat y una nueva gui va a ser para gestionar a los estudiantes, desde los cuales podamos manejar todo lo correspondiente a ellos"
- `/`: the student chat (S1), behind the RUT session (S3).
- `/admin`: LLM and agents administration. It shows:
  - the status of vLLM (served model), embeddings, the agents gateway and its 3 agents, and the course summary;
  - the operating commands (`./comandos.fish …`). The manager runs inside workerd, so it cannot start processes.
  - an LLM test box that uses `POST /api/chat`;
  - an agents test consultation that uses `POST /api/agents/consulta`, with the full MAPE-K trace.
- `/admin/estudiantes`: student administration. It covers:
  - list, create, edit, activate or deactivate, and delete students;
  - view each student's progress per part, and reset it;
  - course documents (S4).
- Both `/admin*` pages require `APP_TOKEN`, using the existing token dialog pattern. Navigation links between the two admin pages are allowed; the student chat links to neither.

S3. "tambien vamos a implementar sesiones mediante el rut como clave, por ahora crea unos cuantos estudiantes de prueba simplemente"
- RUT validation: accept `12.345.678-5`, `12345678-5` or `123456785`, with a check digit 0-9 or K (case-insensitive). Validate the check digit with modulo 11.
  - The canonical form is digits plus `-` plus the uppercase check digit (`12345678-5`).
  - The display form has dots (`12.345.678-5`).
- Login: `POST /api/session {rut}`.
  - 200 sets the HttpOnly cookie `smae_session` (SameSite=Lax, Path=/, Max-Age from `SMAE_SESSION_TTL_SECONDS`, default 28800; `Secure` when the request is https, including `x-forwarded-proto: https`).
  - 400 "El RUT no es válido." for a bad format or check digit.
  - 401 "No fue posible iniciar sesión con ese RUT." for an unknown or inactive student. The same message for both avoids enumeration.
- The cookie is HMAC-SHA-256 signed (Web Crypto) with `SMAE_SESSION_SECRET`. When the secret is unset, a random per-process secret is used and a warning is logged.
- `GET /api/session` returns 200 or 401. `DELETE /api/session` returns 200 and clears the cookie.
- Student routes require the session and never `APP_TOKEN`. Admin routes require `APP_TOKEN` and never the session.
- Test students (in-memory store, seeded at startup, fictional people):
  - 11111111-1 "Estudiante Demo"
  - 20456789-1 "Camila Rojas Soto"
  - 19876543-0 "Matías González Pérez"
  - 21345678-4 "Valentina Muñoz Díaz"
  - 18765432-7 "Benjamín Silva Torres"
  - 22333444-K "Inactivo Prueba", with `active:false`
- Assumption: the store is in memory for now, so students created in the GUI disappear on restart and the seed remains. Persistence is a later step.

S4. "elimina el cargar archivos para los estudiantes y agrega el rag y cag a esta nueva gui asi podemos gestionarlo desde aqui"
- The student chat has no upload.
- `POST /api/documents` and its workspace UI are removed. Course documents live in one store (`COURSE_WORKSPACE_ID`) and are managed only from `/admin/estudiantes`:
  - upload a PDF assigned to a course part;
  - list documents per part;
  - delete a document;
  - choose the course knowledge strategy, RAG or CAG (`GET`/`PUT /api/admin/knowledge`, default `rag`).
- The existing `lib/documents` indexing and retrieval functions are reused; documents gain a `partId`.

S5. "como es un curso igual la materia esta gestionada por partes entonces puedes hacer que busque primero en la parte del curso correspondiente y luego en los archivos de esa parte o como tu estimes conveniente"
- The course JSON gains `partes: [{id, nombre, conceptos: [ids]}]`. Every concept belongs to exactly one part; unknown or duplicate ids are load-time errors. Default:
  - `unidad-1` "Unidad 1: Fundamentos" (algoritmos, variables, operadores)
  - `unidad-2` "Unidad 2: Control de flujo" (condicionales, ciclos)
  - `unidad-3` "Unidad 3: Modularidad y estructuras" (funciones, arreglos, recursion)
- Retrieval order:
  1. The tutor identifies the concept and therefore its part.
  2. It sends `partId` to `POST /api/rag/search`.
  3. The manager searches only that part's documents with the configured strategy (RAG or CAG).
  4. If the part has no documents, it searches all course documents with RAG.
  5. Without a concept, it searches all course documents with RAG.
- The C2 response adds `"strategy":"rag"|"cag"`, `"scope":"part"|"course"|"none"` and `"partId":string|null`; the existing fields are kept.
- C1 additions (agents gateway):
  - `GET /dominio` returns 200 `CourseDomain` (`lib/smae/contracts.ts`).
  - `GET /estudiantes/{studentId}/modelo` returns 200 `StudentModel`. An unknown student gets the initial model. An invalid id gets 400.
  - `DELETE /estudiantes/{studentId}/modelo` returns 200 `{"studentId","reset":true}` and is applied by the modelo-estudiante agent itself.
  - `POST /consultas` adds `partId` to `concept` and to each `concepts[]` item.
  - No data races: HTTP threads never touch the agent's mutable maps. Use an immutable snapshot for reads and agent-side processing for mutations.
- The full API and type contract is in `lib/smae/contracts.ts`. The parent owns it.

S6. Checks.
- `npm run lint`, `npm run typecheck`, `npm run build` and `npm run test:node` pass.
- `mvn -q -f agentes/pom.xml test` passes.
- The forbidden grep finds nothing: `grep -rIn -i -E "fine-?tun|lora|axolotl|terraria|trainer/" --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=odd --exclude-dir=dist --exclude-dir=target --exclude-dir=.sites-runtime .`
- New tests cover RUT validation, the session lifecycle and signature tampering, auth separation (a student session cannot call admin routes, `APP_TOKEN` cannot call student routes), every new route, part-scoped retrieval with its fallback, and the new gateway endpoints.

S7. "lanza agentes de gemini argon en alto para programarlo y luego levanta un agente claude para revisarlo y corregirlo"
- The writers are Orca workers with `--agent antigravity --model gemini-4-argon-high`.
- Then one Claude agent reviews the whole change and fixes what it finds.
- Docs are updated by the unit that owns each area: README, docs/arquitectura/sistema.md, docs/dominios/*, docs/operacion.md, agentes/README.md, and a new docs/interfaz.md.

S8. User L9 ("aplicalas las 3 me suenan bien") approves D1-D3 as proposed.
- D1: when APP_TOKEN is empty, the admin and integration routes (`/api/admin/**`, `/api/chat`, `/api/agents/consulta`, `/api/health`, `/api/rag/search`, full `/api/config`) answer only local requests. A request is local when:
  - its host is loopback;
  - any `cf-connecting-ip` header is loopback (Miniflare adds 127.0.0.1 in dev);
  - any `x-forwarded-for` hops are all loopback.

  Through the Cloudflare Tunnel these routes answer 401. When APP_TOKEN is set, the behavior is unchanged.
- D2: sessions are registered server-side. The token is `base64url(rut).exp.sessionId.base64url(sig)`.
  - Logout revokes the session.
  - Deactivating or deleting a student revokes all of that student's sessions.
  - Deleting a student also resets their agents model, best effort. The response is `{ok, progressReset}`.
  - A restart signs everyone out.
- D3: `GET /api/config` without authorization returns only `{"authRequired":true}`; with authorization it returns the full config. The admin pages send the key.

## Tasks

| ID | Specs | Route | Status | Commit |
|----|-------|-------|--------|--------|
| T0 | S5 | inline (parent): contract `lib/smae/contracts.ts` and this document | done | see L3 |
| T1 | S5 (C1, domain parts), S6 | Orca Gemini Argon high, unit J (`agentes/**`, agent docs) | done | see L5 |
| T2 | S3, S4, S5 (C2, manager side), S6 | Orca Gemini Argon high, unit M (manager backend, its tests and docs) | done | see L7 |
| T3 | S1, S2, S6 | Orca Gemini Argon high, unit U (the 3 GUIs, theme, docs/interfaz.md) | done | see L6 |
| T4 | all | Claude review and correction (Risk items 2 and 4), subagent Opus | done | see L8 |
| T5 | S8 | inline (parent), test first; independent verifier Gemini 3.8 Flash high (Risk item 2) | done | see L9-L11 |

Route evidence: J, M and U are independent units with disjoint edit surfaces, each several hundred lines, launched together. That is Writer trigger (a). The contract file decouples them.

## Log

L1 (2026-11-07, user): "nono, por ahora te dare unas cuantas tareas igual, primero que todo, la gui del chat cambiala, colores blanco con azul, elimina la opcion de chat libre y la referencia a los agentes, segundo ahora tendremos 3 gui, una gui debe ser para manejar los llm y los agentes otra, para el chat y una nueva gui va a ser para gestionar a los estudiantes, desde los cuales podamos manejar todo lo correspondiente a ellos, tambien vamos a implementar sesiones mediante el rut como clave, por ahora crea unos cuantos estudiantes de prueba simplemente,tambien elimina el cargar archivos para los estudiantes y agrega el rag y cag a esta nueva gui asi podemos gestionarlo desde aqui, como es un curso igual la materia esta gestionada por partes entonces puedes hacer que busque primero en la parte del curso correspondiente y luego en los archivos de esa parte o como tu estimes conveniente, lanza agentes de gemini argon en alto para programarlo y luego levanta un agente claude para revisarlo y corregirlo"

L2 (decisions and assumptions):
- RUT alone is the credential, as requested. It is weak, because RUTs are not secret. This is flagged in the docs; a password or OTP is a later step.
- The manager runs in workerd (Cloudflare vite plugin), which has no child processes. So `/admin` shows status and commands instead of start/stop buttons.
- The admin GUIs reuse the chat palette.
- The MAPE-K trace moves to `/admin`.
- `/api/chat` stays as an admin-only LLM test.
- `/api/agents/consulta` stays as an admin-only agents test.

L3 (T0): contract written in lib/smae/contracts.ts on a new branch from 5dae7db.

L4 (launch): debc6c6 committed (contract + plan). Units J, M and U were started as Orca workers (`antigravity`, `gemini-4-argon-high`) in the same tree with disjoint surfaces. Builds are serialized with `flock /tmp/smae-build.lock`. The parent reconciles tests/runtime-core.test.mjs and tests/gateway-status.test.mjs (page.tsx assertions) at integration. Unit specs are in the session scratchpad under guis/.

L5 (T1 evidence): unit J reported 86/86 JUnit tests in 11 classes, a successful package and a clean grep (report at /tmp/smae-unit-j-uCyEim/report.md, Risk: item 4). The parent spot check `mvn -q test` gave 86 pass. Committed as the agents unit.

L6 (T3 evidence):
- Unit U reported 28/28 of its tests passing, tsc and eslint exit 0, a successful build and a clean grep (report at /tmp/smae-unit-u-bv3rJt/unit-u-report.md, Risk: none).
- The parent reconciled tests/runtime-core.test.mjs and tests/gateway-status.test.mjs:
  - The telemetry assertions now read app/admin/page.tsx.
  - The embedding label assertion now reads components/admin/status-cards.tsx.
  - The knowledgeHint page assertion was dropped, because the mode selector was removed by S1/S4.
  - Both files then pass, 36/36.
- Note for the reviewer: U added lib/ui/rut.ts (client-side RUT feedback), which may duplicate M's lib/students/rut.ts. lib/ui/knowledge-status.ts `knowledgeHint` may now be unused.

L7 (T2 evidence and integration):
- Unit M reported 67 passing tests in 12 suites, tsc and eslint clean, a locked build and a clean grep (report at /tmp/smae-unit-m-hkyVMU/unit-m-report.md).
- Parent integration after the 3 units: `npm run lint` exit 0, `npx tsc --noEmit` exit 0, `npm run build` complete, `npm run test:node` 138/138, `mvn test` 86/86 (spot check after J), forbidden grep 0.
- Commits: ae18a5d (J), 5384b05 (U), d3e6bc1 (M).

L8 (T4, Claude Opus review and correction): one correction batch, each fix test first, RED to GREEN.
- Blockers fixed:
  - F1: the recommendation reason reached the student in AHA jargon.
  - F2: the tab title and description named the agents. The root title is now "SMAE — Apoyo al aprendizaje del curso", and app/admin/layout.tsx carries the admin title.
  - F3: C2 dropped explicit documentIds inside a part.
- Warnings fixed:
  - F4: a PATCH with a different RUT now returns 400.
  - F5: gateway 4xx messages leaked to the student; they now map to 502.
  - F6: the progress panel spun forever on error.
  - F7: the RUT logic was duplicated. It now has a single source in lib/students/rut.ts.
- Also: F8 removed the dead knowledgeHint, F9 fixed the docs, and F10 shared parseAdminCourse.
- Not fixed:
  - W1: a stale study registration can land after a reset in a low-likelihood JADE ordering case.
  - W2: a reset that times out after dispatch can still apply. It is idempotent.
- Needs decision:
  - D1: with an empty APP_TOKEN, every admin route is open, students included.
  - D2: sessions are stateless, so logout does not revoke a cookie, and a re-created RUT inherits the old cookies and progress.
  - D3: /api/config is public.
- Smoke check in /tmp/tmp.UrxcLOt8Dp, all passing: login, consultation with partId unidad-1, progress, inactive / unknown / bad check digit, upload to a part, scope part / course, reset, and auth separation in both directions.
- Verification: lint 0, tsc 0, build OK, test:node 142/142, mvn 86/86, grep 0. The parent spot check test:node gave 142/142.

L9 (2026-11-07, user): "aplicalas las 3 me suenan bien"

L10 (T5 evidence):
- RED: tests/security-hardening.test.mjs, 13 tests, all failing before the change.
- GREEN: 14/14.
- Live dev-server probe:
  - Miniflare adds `cf-connecting-ip: 127.0.0.1` to local requests and keeps a client-supplied value. The first version therefore rejected local dev, and a RED test plus a fix now treat loopback values as local.
  - After the fix, live: local `/api/config` returns the full config and `/api/admin/students` returns 200; with `cf-connecting-ip: 203.0.113.7`, `/api/admin/students` returns 401 and `/api/config` returns `{"authRequired":true}`.
- Updated assertions: the session token has 4 parts (session.test.mjs), and the admin DELETE now returns `progressReset` (admin-api.test.mjs, with the agents pointed at an unused URL).
- Checks: lint 0, tsc 0, build 0, test:node 156/156, grep 0.

L11 (S8 verifier + correction):
- Gemini verifier (report /tmp/tmp.E4hHJSKaQu/verification_report.md): D2, D3 and regressions PASS.
- D1 BLOCKER: `cf-connecting-ip: 127.0.0.1, 203.0.113.7` gave 200, because `isLoopbackIp` used `startsWith("127.")` and never split the value.
  - It is not reachable through the real tunnel, since Cloudflare overwrites the header and the Host is the public domain. It was fixed anyway.
- Correction batch, test first. RED: the new test "cf-connecting-ip solo cuenta como local si es una única IP de loopback válida" failed. GREEN: `isLoopbackIp` now requires exactly one valid 127.0.0.0/8, ::1 or ::ffff:127.x address.
- Recheck limited to the blocker, on a live dev server: "127.0.0.1, 203.0.113.7" gives 401, "127.evil.example" gives 401, a remote IP gives 401, plain local gives 200.
- Checks: lint 0, tsc 0, test:node 157/157.
