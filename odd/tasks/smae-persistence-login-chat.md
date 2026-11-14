# smae-persistence-login-chat
Objective: implement the findings of the 2026-11-14 review: persistent state, safer RUT login, a chat with history and formatting, fewer LLM calls per consultation, honest progress labels, and admin fixes.
Branch: feat/smae-persistence-login-chat, stacked on feat/smae-guis-rut-sessions at 216a846. Delivery: one commit per task (T1..T6) so pull-request slices can be cut later; push and pull requests are the user's decision.
Test runners: node:test (`node --test tests/<file>`, `npm run test:node`) and JUnit 5 (`mvn -q -f agentes/pom.xml test`).

## Specs

The specs come from the review findings the user asked to implement (L1, L2). Design choices the user did not state are marked "Assumption".

S1. Persistence of the manager state. Finding: "Todo se pierde al reiniciar. Estudiantes, sesiones, documentos indexados y la estrategia RAG/CAG viven en memoria del gestor."
- Students, sessions, course documents (with chunks and embeddings), the knowledge strategy and the chat history (S5) survive a restart of the manager under both `npm run dev` and `npm start`.
- Storage is Cloudflare D1 through the existing Drizzle setup (`db/index.ts`, `db/schema.ts`, `drizzle/`), with the binding `DB` enabled in `.openai/hosting.json`. Assumption: D1 is the right store because the manager runs inside workerd and has no file system.
- The tables are created without a manual step: the first use of the database runs idempotent `CREATE TABLE IF NOT EXISTS` statements (or the generated Drizzle migrations, applied automatically). `./comandos.fish` needs no new mandatory command.
- Hexagonal boundary: `lib/storage/` defines one port per aggregate (students, sessions, documents, settings, chat history) with two adapters, D1 and in-memory. Domain modules (`lib/students`, `lib/session`, `lib/documents`, `lib/course/knowledge`) depend on the port only. The node tests use the in-memory adapter; when the `DB` binding is missing at runtime the manager also falls back to the in-memory adapter and logs one warning.
- Validation rules, error messages, status codes and response shapes of the existing routes do not change. Store functions may become async.
- The seed students are inserted only when the students table is empty. A student deleted by the admin is not re-created on restart while other students remain.
- Sessions: the revocation rules of the current registry are kept (logout, deactivation and deletion revoke; expired sessions are rejected and cleaned up). A restart no longer signs everyone out when `SMAE_SESSION_SECRET` is set.
- Documents: chunk text and embedding vectors are stored one row per chunk, so no row exceeds the D1 row size limit. The CAG context cache stays in memory.
- If D1 proves unusable locally under `npm run dev` or `npm start`, stop and ask the coordinator before choosing another store.

S2. Persistence of the student models in the agents. Finding: "Los modelos de progreso viven en memoria de la JVM."
- The modelo-estudiante agent writes its models to a JSON file after every mutation (study, doubt, reset) and loads the file at start.
- Location: `SMAE_DATA_DIR` (default `agentes/data/`, ignored by git), file `modelos-estudiantes.json`. The write is atomic (temporary file, then move).
- Only the agent's own thread reads and writes the file; HTTP threads keep using immutable snapshots.
- A missing file means empty models. A corrupt file is renamed to `*.corrupt-<timestamp>`, logged, and the agent starts empty; it never prevents start-up.
- Concept ids that no longer exist in the domain are dropped at load.

S3. Login hardening. Finding: "Cualquiera entra como cualquier estudiante. El login pide solo el RUT … y `POST /api/session` no limita intentos."
- Attempt limit: at most 5 failed logins per RUT and at most 30 per client address in 10 minutes; further attempts get 429 with "Demasiados intentos. Espera unos minutos e inténtalo de nuevo." and a `Retry-After` header. A successful login clears the counters of that RUT. The client address is `cf-connecting-ip`, else the first `x-forwarded-for` hop, else "local". Counters may live in memory.
- PIN. Assumption: an optional per-student PIN of 4 to 8 digits, set or cleared by the admin.
  - A student with a PIN must send it: `POST /api/session` accepts `{ rut, pin? }`.
  - A student without a PIN keeps logging in with the RUT only, so the seed and demo flow still work.
  - Wrong or missing PIN gets the same 401 message as an unknown RUT ("No fue posible iniciar sesión con ese RUT."), plus `pinRequired: true` only when the RUT exists, is active and has a PIN, so the form can show the PIN field. Assumption: revealing that a RUT has a PIN is acceptable because the attempt limit bounds enumeration.
  - The PIN is stored as PBKDF2-SHA-256 (WebCrypto, per-student random salt, at least 100 000 iterations) and compared in constant time. It is never returned by any API; admin responses expose only `hasPin: boolean`.
  - Admin: `POST /api/admin/students` and `PATCH /api/admin/students/{rut}` accept `pin` (string of 4 to 8 digits to set, `null` to clear). Setting or clearing a PIN revokes that student's sessions.
- `isAuthorized` compares `APP_TOKEN` in constant time.
- Login form: the PIN field (`type="password"`, `inputMode="numeric"`, `autoComplete="current-password"`) appears after the server answers `pinRequired`.

S4. Honest progress wording. Finding: "El progreso dice «completados» por solo preguntar."
- Assumption: the AHA rule is kept (studying a concept whose prerequisites are met marks it known); only the wording changes.
- The progress panel summary reads "{known}/{total} temas vistos" instead of "completados". The label "Estudiado" for `neutral` is kept.

S5. Chat. Findings: "Sin memoria de conversación", "El historial se borra al recargar", "Sin formato de código", "`scrubAgentNames` rompe respuestas legítimas", "La recomendación no es accionable", "Las fuentes no muestran el fragmento", and the wait: "el estudiante solo ve tres puntitos".
- History storage: each successful consultation stores the question and the answer payload (answer, concept, recommendation, sources) per student in the chat-history port (S1). At most the last 50 messages per student are kept.
- `GET /api/student/history` (student session required) returns `{ messages: [...] }` in chronological order; the chat loads it after login and after a reload. `DELETE /api/student/history` clears it; the chat has a "Nueva conversación" button that calls it. Deleting a student deletes their history.
- Conversation memory: `POST /consultas` (contract C1) accepts an optional `history: [{ role: "user" | "assistant", content: string }]`. The manager sends the last 6 stored messages, each cut to 600 characters; the client never supplies history. The tutor adds them to its answer prompt under a "Conversación previa" section, neutralized like the documents, and uses them only for the answer, not for the student model. A consultation without `history` behaves as today.
- Formatting: assistant answers render a safe Markdown subset built in the repository (no new dependency, no `dangerouslySetInnerHTML`): fenced code blocks, inline code, bold, italics, ordered and unordered lists, paragraphs. Code blocks use a monospace font and scroll horizontally. Any other syntax stays as plain text.
- Scrubbing: the student route replaces only explicit agent identifiers in the answer and in the recommendation reason: `modelo-estudiante`, `agente tutor`, `agente orientador`, `agente modelo` (case-insensitive) become "asistente". The bare words "tutor" and "orientador" and the source snippets are never rewritten.
- Recommendation: the "Te recomendamos estudiar: X" card has a button "Preguntar sobre este tema" that sends "Explícame {name}". Concepts in the progress panel with class `bueno` are buttons with the same behavior; `neutral` and `malo` concepts are not clickable. Both are disabled while a consultation is in flight.
- Sources: each source pill expands on click (and with the keyboard) to show its snippet.
- Waiting state: while a consultation is in flight the indicator shows "Preparando tu respuesta…", and after 15 seconds "Esto puede tardar hasta un par de minutos." Out of scope: token streaming and parallel consultations in the gateway.

S6. Fewer LLM calls. Finding: "Una consulta hace 5 llamadas secuenciales al LLM … la identificación léxica del concepto ya existe como respaldo, y usarla primero ahorra dos de las cinco."
- New agents setting `SMAE_TUTOR_IDENTIFICACION` with values `lexica-primero` (default) and `llm`.
- `lexica-primero`: when `AlineacionBdis.identificarLexico` finds a concept for the question, the tutor skips its analyze and plan LLM calls; the trace records an analyze entry and a plan entry stating that the concept was identified lexically without the LLM, and execute proceeds as today. When the lexical match finds nothing, the LLM path runs as today.
- `llm`: today's behavior, unchanged.
- The orientador's analyze and plan calls are unchanged.
- Assumption: skipping the tutor's LLM analyze and plan by default is acceptable for the course's MAPE-K requirements because the cycle still runs and is traced; `llm` restores the previous behavior.

S7. Administration. Findings: "Errores silenciosos", "Página monolítica", "Sin carga masiva".
- Errors: when any of the admin data requests fails with a status other than 401, the affected section shows an error message with the status and a "Reintentar" button, instead of an empty table.
- Structure: `app/admin/estudiantes/page.tsx` becomes a thin page that composes two containers, one for students and one for course contents (documents and strategy), each owning its state and requests; presentational components stay in `components/admin/`. Behavior and copy do not change apart from this spec.
- Bulk import: `POST /api/admin/students/import` accepts `{ csv: string }` with the header `rut,nombre,correo` (`correo` optional, comma or semicolon separated, at most 500 rows). It returns `{ created: number, skipped: [{ line, rut, reason }] }`; invalid and duplicate rows are skipped, the rest are created. The students section has an "Importar CSV" control (file input) that shows the result.
- PIN: the student form has an optional PIN field and a "Quitar PIN" action; the table shows whether a student has a PIN.

S8. Checks.
- `npm run lint`, `npm run typecheck`, `npm run build` and `npm run test:node` pass.
- `mvn -q -f agentes/pom.xml test` passes.
- The forbidden grep finds nothing: `grep -rIn -i -E "fine-?tun|lora|axolotl|terraria|trainer/" --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=odd --exclude-dir=dist --exclude-dir=target --exclude-dir=.sites-runtime .`
- Test first: one failing test per rule before its implementation, through the public interface (routes, gateway endpoints), asserting output, status and persisted data. For each existing route or command whose code changes, one test proves its previous behavior still holds.
- Docs follow the behavior: `README.md`, `docs/operacion.md`, `docs/dominios/gestor.md`, `docs/dominios/agentes.md`, `agentes/README.md`, `docs/interfaz.md` where they describe what changed; new environment variables are documented there and in `.env.example`.

## Tasks

| ID | Specs | Route | Status | Commit |
|----|-------|-------|--------|--------|
| T1 | S1, S8 | Orca Gemini Argon high (user-named writer) | done | f98561a |
| T2 | S2, S8 | Orca Gemini Argon high | done | 6f81cc7 |
| T3 | S3, S8 | Orca Gemini Argon high | done | f1ac984 |
| T4 | S6, S8 | Orca Gemini Argon high | done | 3e5d6e2 |
| T5 | S4, S5, S8 | Orca Gemini Argon high | done | 939c7dc |
| T6 | S7, S8 | Orca Gemini Argon high | done | 1b7c0ad |
| T7 | all | Claude review of the branch (Risk items 2 and 5), then corrections | corrections applied | c1e68c2 |

Order: T1, T2, T3, T4, T5, T6. T3, T5 and T6 build on the storage ports of T1.
Route evidence: the user named the writer ("manda aun agente argon de gemini a implementarlo"). One worker runs the tasks in sequence because T3, T5 and T6 share files with T1 (stores, routes, contracts).
Forecast: about 2 500 authored changed lines, well over the 400-line slice budget; one commit per task keeps the slices separable.

## Log

L1. 2026-11-14, user: "revisa lo que haya, busca problemas y propon mejoras para la aplicacion, el flujo, gui, etc"
L2. 2026-11-14, user: "realiza el plan detallado de cada punto para su implementacion y manda aun agente argon de gemini a implementarlo"
L3. 2026-11-14, parent: the review that L2 refers to listed four core problems (RUT-only login without attempt limit; all state in memory; five sequential LLM calls per consultation on a single dispatcher; "completados" after one question), six chat problems and four admin problems. S1-S7 quote them. Decisions taken without the user and marked as assumptions: D1 as store, optional PIN, wording-only fix for progress, lexical-first identification as default, in-repository Markdown subset. Streaming and parallel consultations are left out.
L4. 2026-11-14, worker (T1, f98561a): implemented S1 hexagonal storage ports (`lib/storage/`) with Cloudflare D1 (`db/schema.ts`, `db/index.ts`, `.openai/hosting.json`, `drizzle/0000_known_landau.sql`) and in-memory adapters. Checks: `node --test tests/persistence-storage.test.mjs` (6/6 pass), `npm run test:node` (163/163 pass), `npm run typecheck` (exit 0), `npm run lint` (exit 0), and live D1 restart persistence under both `npm run dev` and `npm start` (pass).
L5. 2026-11-14, worker (T2, 6f81cc7): implemented S2 atomic JSON persistence of student models (`modelos-estudiantes.json` in `SMAE_DATA_DIR`, default `agentes/data/`) on the `modelo-estudiante` agent thread after study, doubt and reset, with domain-concept pruning and `.corrupt-<timestamp>` recovery at start-up. Checks: `mvn -q -f agentes/pom.xml test` (exit 0), `node --test tests/agents-commands.test.mjs` (7/7 pass), `npm run typecheck` (exit 0), `npm run lint` (exit 0).
L6. 2026-11-14, worker (T3, f1ac984): implemented S3 login rate limit (5 failed attempts per client IP and per RUT in 10 minutes, 429 with `Retry-After`, cleared per RUT on success), optional 4..8-digit PIN with WebCrypto PBKDF2-SHA-256 (100,000 iterations), session revocation on PIN set/clear, conditional PIN input in `StudentLoginForm`, and constant-time `APP_TOKEN` comparison in `isAuthorized`. Checks: `node --test tests/login-hardening.test.mjs tests/session.test.mjs tests/students.test.mjs tests/admin-api.test.mjs tests/ui-student-chat.test.mjs` (33/33 pass), `npm run typecheck` (exit 0), `npm run lint` (exit 0).
L7. 2026-11-14, worker (T4, 3e5d6e2): implemented S6 lexical-first concept identification in `TutoriaServer` (`SMAE_TUTOR_IDENTIFICACION=lexica-primero` default, `llm` opt-in), skipping `analyze` and `plan` LLM calls on lexical matches while recording MAPE-K traces and retaining full LLM fallback. Checks: `mvn -q -f agentes/pom.xml test` (exit 0), `node --test tests/agents-commands.test.mjs` (7/7 pass), `npm run typecheck` (exit 0), `npm run lint` (exit 0).
L8. 2026-11-14, worker (T5, 939c7dc): implemented S4 honest progress wording (`"{known}/{total} temas vistos"`) and S5 chat history (`GET`/`DELETE /api/student/history`, cap at 50, delete on student removal, `"Nueva conversación"` button), C1 `history` conversation memory (last 6 messages cut to 600 chars, neutralized in `TutoriaServer.promptRespuesta` without affecting student model), safe Markdown subset (`components/student/markdown-content.tsx`), explicit-only agent scrubbing, actionable recommendation and `bueno` progress buttons, expandable source snippets, and 15s waiting indicator (`components/student/waiting-indicator.tsx`). Checks: `node --test tests/student-chat-improvements.test.mjs tests/student-api.test.mjs tests/ui-student-chat.test.mjs` (23/23 pass), `mvn -q -f agentes/pom.xml test` (exit 0), `npm run typecheck` (exit 0), `npm run lint` (exit 0).
L9. 2026-11-14, worker (T6, 1b7c0ad): implemented S7 admin improvements: `POST /api/admin/students/import` (comma/semicolon CSV up to 500 rows with `{ created, skipped }`), `"Importar CSV"` file input, PIN indicator (`Con PIN` / `Sin PIN`) and `"Quitar PIN"` action in `StudentsTable`, visible error banner with HTTP status and `"Reintentar"` button on non-401 load failures in `StudentsTable` and `CourseContentsPanel`, and container split (`StudentsContainer` and `CourseContentsContainer` composed by thin `app/admin/estudiantes/page.tsx`). Checks: `node --test tests/admin-improvements.test.mjs tests/ui-admin.test.mjs tests/admin-api.test.mjs` (17/17 pass), `npm run typecheck` (exit 0), `npm run lint` (exit 0).
L10. 2026-11-14, coordinator (T7 review): "Coordinator review of feat/smae-persistence-login-chat found three items. Fix them test-first in ONE commit ('fix: ...', no AI attribution), same rules as the original task, then report with worker_done. 1. Unbounded login attempt maps (lib/session/index.ts: failedAttemptsByIp, failedAttemptsByRut). A caller can send many distinct valid RUTs or spoofed x-forwarded-for values and grow them without limit, because an entry is pruned only when that same key is checked again. Cap each map (for example 10 000 keys), sweeping expired entries first and then evicting the oldest. Test: after more than the cap of distinct keys the map size stays at the cap, and the limit for a recent key still applies. 2. Requirement change to S3 (coordinator decision): a whole classroom shares one address behind NAT, so 5 failures per address would lock everyone out. New rule: at most 5 failed logins per RUT and at most 30 per client address in 10 minutes. Update S3 in odd/tasks/smae-persistence-login-chat.md (rewrite only that bullet), append a Log entry quoting this message, and update the tests and docs that state the per-address number. 3. Unrequested environment changes: vite.config.ts sets CLOUDFLARE_INCLUDE_PROCESS_ENV=true, and registerWorkerEnv (db/index.ts) copies every string binding into process.env. Together they hand the whole shell environment (for example HF_TOKEN) to the worker runtime, which no spec asked for. Determine by experiment whether D1 persistence under npm run dev and npm start works without each of them. Remove whatever is not required. If one is required, keep it restricted to the variables the manager actually reads (an explicit allow-list) and explain why in a code comment and in the report. Also getDb() currently returns drizzle over an empty object when no binding is registered: make it throw a clear error instead, or remove it if unused."
L11. 2026-11-14, worker (T7, c1e68c2): capped `failedAttemptsByIp` and `failedAttemptsByRut` at 10,000 keys (sweeping expired entries first and evicting oldest), updated per-IP failed login limit to 30 in 10 minutes (5 per RUT), removed `CLOUDFLARE_INCLUDE_PROCESS_ENV` from `vite.config.ts` and `process.env` copying from `registerWorkerEnv` after verifying neither is required for D1 persistence under `npm run dev` or `npm start`, and made `getDb()` throw when `DB` is not registered. Checks: `node --test tests/login-hardening.test.mjs tests/persistence-storage.test.mjs` (12/12 pass), `npm run lint` (exit 0), `npm run typecheck` (exit 0), `npm run build` (exit 0), `npm run test:node` (178/178 pass), and live `npm run dev` + `npm start` restart persistence checks (pass).
