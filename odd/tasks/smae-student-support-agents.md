# smae-student-support-agents
Objective: turn the vLLM manager (RenatoEspina/web@ae154d3, RAG only, no fine-tuning) into SMAE: a manager for vLLM plus 3 JADE student-support agents built on Parte 5's BDIS + MAPE-K structure and the AHA! adaptive hypermedia architecture (De Bra & Calvi).
Branch: feat/smae-student-support-agents (main is unborn). Delivery: single-pr (fresh repository, no base to slice against). Test runners: node:test (`npm run test:node`), JUnit 5 (`mvn -f agentes/pom.xml test`).

## Specs

S1. "adaptes el gestor de vllm para gestionar vllm y 3 agentes para apoyo estudiantil".
- The repository root is the manager imported from RenatoEspina/web@ae154d3. `agentes/` is the JADE Maven project.
- `./comandos.fish` keeps `vllm`, `embeddings`, `ollama`, `status`, `stop` and `down`. It adds `agentes` (build, start in the background, wait for `GET /health`), `agentes-stop` and `agentes-status`, and `status` also reports the agents.
- `GET /api/health` reports the agents gateway the way it already reports embeddings: in its own field, without changing the status code.
- The UI shows agent status and lets a student send questions to the agents.

S2. "por ahora solo incluye el modulo de rag y no el de finetuning".
- No fine-tuning code, scripts, docs, tests, LoRA flags, adapter env vars, UI link or CI steps remain: no trainer/, Terraria, LoRA, axolotl or adapters.
- The `lib/documents` module stays.
- Assumption: CAG stays, because it is a strategy of the same documents module.

S3. "basate en el parte 5 para hacer la implementacion de los agentes, mantiene la estructura que aplican pero obviamente cambia el contexto para el apoyo estudiantil".
- Parte 5's structure is kept:
  - `Agentes/BDIAgent` (BDIS fields, `mutateBeliefs`, `adoptIntention`, `getKnowledgePrompt`, `analyzeWithLlm`, `planWithLlm`) and `Agentes/LlmClient`.
  - `Comportamientos/MapekCyclicBehaviour` (monitor, analyze, plan, execute).
  - Multi-step behaviours that follow the `RequestPerformer` step pattern.
  - `Entorno.java` as the main class, which builds the container, starts the agents and keeps the registry.
- Skills are `SKILL|arg` commands. Execute validates the LLM plan against beliefs and the AHA rules, and falls back to the deterministic rule ("Alineación BDIS").
- Mutations are logged to the console as Parte 5 does.
- The context changes from the book market to student support. Prompts are in Spanish.
- The market iteration context becomes a session context: consultation number N handled by this run.

S4. "basate en la arquitectura AHA mantiendo la estructura que ya aplicamos a los agentes de sus creencias". The user clarified the source: "AHA! An open Adaptive Hypermedia Architecture de paul de bra y licia calvi".
- Domain model: a course JSON file (default `dominio/fundamentos-programacion.json`, overridable with `SMAE_DOMINIO`). Each concept has:
  - `id` and `nombre`.
  - `requiere`: an AHA Boolean expression over concept ids using `and`, `or`, `not` and parentheses. Empty means always desirable.
  - `genera`: the concept ids that become known after studying it.
  - `guia`: tutor guidance that may contain AHA conditional fragments `<!-- if EXPR -->…<!-- else -->…<!-- endif -->`.
- User model: one per student. It is a Boolean overlay (concept → known), plus the set of studied ("visited") concepts, plus a bounded access log.
- Adaptation, as AHA link annotation:
  - `bueno`: requires is true and the concept is not visited. It is recommended (AHA blue).
  - `neutral`: requires is true and the concept is visited (purple).
  - `malo`: requires is false (black). The missing prerequisites are listed.
- Conditional fragments are resolved against the user model before the guidance reaches the LLM.
- Beliefs keep Parte 5's string structure:
  - Segments are joined by `" | "` and use `Clave -> valor` entries.
  - `Historial de interacciones -> ninguna` is replaced on the first mutation and appended to afterwards.
  - Structured state lives next to the string and is reflected into it by regex replacement, as `updatePriceInBeliefs` does.
- Necessary deviation: the service runs indefinitely, so the history keeps only the last `SMAE_MAX_HISTORIAL` entries (default 8).
- Agents. Assumption: the user named no roles, so each agent maps to one AHA model:
  - `orientador` (`AgenteOrientador`), the AHA adaptation engine. It receives consultations, coordinates the other two, classifies concepts and decides the recommendation. Skills: `RECOMENDAR_CONCEPTO|id` (the id must be `bueno`), `SUGERIR_PRERREQUISITO|id` (the id must be a missing prerequisite of the question's concept and must be `bueno`), `RESPONDER`. The fallback is a missing prerequisite when the question's concept is `malo`, otherwise the first `bueno` concept in domain order, otherwise `RESPONDER`.
  - `modelo-estudiante` (`AgenteModeloEstudiante`), the AHA user model. It serves and updates overlay models. Skills: `INFORMAR_MODELO` (deterministic query), `REGISTRAR_ESTUDIO|id` (marks the concept visited and applies `genera`), `REGISTRAR_DUDA|id` (marks it visited without generating knowledge). The fallback is `REGISTRAR_ESTUDIO` unless the concept was `malo`, in which case it is `REGISTRAR_DUDA`. That last rule is an assumption, because the 1998 paper defines no update for undesirable reads.
  - `tutor` (`AgenteTutor`), the AHA domain model plus RAG. It identifies the concept (`IDENTIFICAR_CONCEPTO|id`, restricted to domain ids, with a deterministic lexical fallback, else null). It retrieves context from the manager's RAG endpoint and answers with adaptive presentation: the resolved guidance, the RAG context inside `<documentos>` with anti-injection rules, and the student's known and missing prerequisites.

S5. Integration contract (fixed; both sides implement exactly this).
- C1. Agents gateway, in Java inside Entorno, using JDK `com.sun.net.httpserver`. It binds to `SMAE_AGENTS_HOST` (default `127.0.0.1`) on `SMAE_AGENTS_PORT` (default `8090`).
  - `GET /health` returns 200 with `{"ok":true,"agents":[{"name":"orientador","role":"adaptacion","ready":true},{"name":"modelo-estudiante","role":"modelo-usuario","ready":true},{"name":"tutor","role":"dominio","ready":true}],"domain":{"course":string,"concepts":number}}`. It returns 503 with `"ok":false` while any agent is not registered.
  - `POST /consultas` takes `{"studentId":string matching ^[A-Za-z0-9_-]{3,80}$,"question":string of 1..4000 chars,"workspaceId":string|null,"documentIds":string[]|null}`. It returns 200 with `{"answer":string,"concept":{"id","name"}|null,"action":"RECOMENDAR_CONCEPTO"|"SUGERIR_PRERREQUISITO"|"RESPONDER","recommendation":{"conceptId","name","reason"}|null,"concepts":[{"id","name","linkClass":"bueno"|"neutral"|"malo","known":bool,"missing":[id]}],"sources":[{"documentId","documentName","page","pageEnd"?,"chunkId","snippet","score"?}],"ragUsed":bool,"trace":[{"agent","phase":"monitor"|"analyze"|"plan"|"execute","text"}],"consultation":number}`.
  - Error responses from `POST /consultas`: 400 `{"error"}` for an invalid body, 503 while agents are not ready, and 504 when the system does not answer within `SMAE_CONSULTA_TIMEOUT_MS` (default 120000).
  - Consultations are processed one at a time, in FIFO order. Entorno hands each one to `orientador` through O2A.
- C2. Manager RAG endpoint `POST /api/rag/search`:
  - Requires the `x-workspace-id` header (existing pattern) and `Authorization: Bearer <APP_TOKEN>` when `APP_TOKEN` is set.
  - The body is `{"query":string of 1..4000 chars,"documentIds"?:string[]}`.
  - Returns 200 `{"context":string,"sources":KnowledgeSource[],"embeddingUsed":bool,"truncated":bool}`. With no documents it returns `{"context":"","sources":[],"embeddingUsed":false,"truncated":false}`.
  - Returns 401 when unauthorized and 400 for an invalid workspace or body.
  - It calls the existing `buildKnowledgeContext(workspaceId,"rag",query,ids)` and never re-implements retrieval.
  - The Java tutor calls it at `SMAE_MANAGER_URL` (default `http://127.0.0.1:3000`), sending `SMAE_APP_TOKEN` when set. When the manager is unreachable, the tutor answers without RAG (`ragUsed:false`) and the trace says so.
- C3. Manager agents proxy `POST /api/agents/consulta`:
  - Uses the same auth as chat. The body is `{"studentId","question","documentIds"?}` and the workspace comes from `x-workspace-id`, which is optional (null means no RAG).
  - Forwards to `${SMAE_AGENTS_URL:-http://127.0.0.1:8090}/consultas` with `SMAE_AGENTS_TIMEOUT_MS` (default 130000).
  - Relays a 200 body as is. An unreachable gateway becomes 503 `"Los agentes no están disponibles. Inícialos con ./comandos.fish agentes."`, a timeout becomes 504, and a gateway 4xx keeps its status and error.
- LLM: the Java `LlmClient` reads `LLM_BASE_URL` (default `http://127.0.0.1:8000`) and `LLM_MODEL` (default `Qwen/Qwen3.5-0.8B`), the same variables as the manager. It keeps HTTP/1.1, `enable_thinking:false` and `<think>` stripping. It must be injectable for tests.

S6. Checks.
- Root: `npm run lint`, `npm run typecheck`, `npm run build` and `npm run test:node` pass.
  - `grep -rIn -i -E "fine-?tun|lora|axolotl|terraria|trainer/" --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=odd .` finds nothing.
  - Tests cover C2, C3 and the health agents field.
  - Core assertions from the dropped fine-tune tests are migrated: startup ordering, Ollama on CPU, the runtime base-model check, and chat telemetry.
- `agentes/`: `mvn -q -f agentes/pom.xml test` passes. It covers:
  - Unit tests for the AHA expression parser, link classes, `genera`, conditional fragments and bounded beliefs.
  - One end-to-end test that boots JADE and the gateway against stub LLM and stub manager HTTP servers. It asserts the response shape and that the user model changed.

S7. Docs. The README covers SMAE's purpose, the architecture, and how to run it (`./comandos.fish vllm`, `npm run dev`, `./comandos.fish agentes`). `agentes/README.md` covers the AHA mapping and the BDIS beliefs.

## Tasks

| ID | Specs | Route | Status | Commit |
|----|-------|-------|--------|--------|
| T0 | S2 | inline | done | 27fdb8a (mechanical import, excludes fine-tuning paths) |
| T1 | S2, S6 | delegated writer A (parallel unit: root manager) | done (partial: `.env.example` blocked by permissions) | see L8 |
| T2 | S3, S4, S5-C1, S6 | delegated writer B (parallel unit: `agentes/`) | done | 0fe4006 (AHA core), next commit (agents + gateway) |
| T3 | S1, S5-C2/C3, S6, S7 | delegated writer A (continues after T1 commit) | done | see L11 |
| T4 | all | independent verifier, Orca worker `antigravity` / `gemini-3.8-flash-high` (Risk items 2 and 4: new HTTP gateway and the HTTP↔JADE threading) | done: S1-S7 pass, no blockers; real GPU step skipped | see L18 |
| T5 | S3-S6 | 2 Gemini code reviewers (Orca, `gemini-3.8-flash-high`): slice 5186ff3..0fe4006 and fa31df1 | done: both APPROVE, no blockers | see L16-L17 |
| T6 | S1, S3-S6 | one correction batch: Orca Gemini writer (`gemini-3.8-flash-high`) | done | see L20 |

Route evidence: T1+T3 (root, TypeScript/fish) and T2 (`agentes/**`, Java) are independent units of behavior with disjoint edit surfaces, each several hundred lines, launched together. That is Writer trigger (a). The S5 contract decouples them.

## Log

L1 (2026-11-06, user): "https://github.com/RenatoEspina/web, https://github.com/RenatoEspina/Parte-5-mi-implementacion", necesito que adaptes el gestor de vllm para gestionar vllm y 3 agentes para apoyo estudiantil por ahora solo incluye el modulo de rag y no el de finetuning, luego basate en el parte 5 para hacer la implementacion de los agentes, mantiene la estructura que aplican pero obviamente cambia el contexto para el apoyo estudiantil y tambien basate en la arquitectura AHA mantiendo la estructura que ya aplicamos a los agentes de sus creencias

L2 (2026-11-06, user): "AHA! An open Adaptive Hypermedia Architecture de paul de bra y licia calvi"

L3 (2026-11-06, user): "continua tuve que moverme urgente disculpa"

L4 (evidence). The AHA source was read from https://www.contrib.andrew.cmu.edu/~plb/HT98_workshop/DeBra.html (De Bra & Calvi, HT'98). It establishes:
- The user model is Boolean (concept → true/false).
- `<!-- requires EXPR -->` uses Boolean expressions with and/or/not.
- `<!-- generates C -->` makes concepts known after reading.
- Conditional fragments use `<!-- if -->/<!-- else -->/<!-- endif -->`.
- Links are good (blue), neutral (purple, already read) or bad (black, requirement false).
- There is no hierarchy and no rule for undesirable reads.

L5 (decision). The domain is academic learning support ("Fundamentos de Programación" example course), swappable via JSON. This is an assumption, because "apoyo estudiantil" could also mean student services.

L6 (environment): JDK 27, Maven 3.10, JADE m4.5.3 in ~/.m2, Node 26, RTX 5060 Laptop 8 GB. RDD is on by default.

L7 (progress): T0 committed as 27fdb8a. node_modules copied from the local checkout of web (identical package-lock). Writers A (T1) and B (T2) launched in parallel. The Engram mirror is pending: auto mode could not review the mem_save call because a hook changes its input.

L8 (T1 evidence): writer A ran `npm run lint` (exit 0), `npm run typecheck` (exit 0), `npm run build` (exit 0) and `npm run test:node` (55/55 pass), and the core assertions now live in tests/runtime-core.test.mjs (14 tests). The parent spot-checked `npm run lint` (no issues) and cleaned eslint.config.mjs. The S6 grep still hits `.env.example` lines 12, 15-18, 68 and 69, because session permissions deny reading and editing that file. The user has to clean it or allow the edit.

L9 (native review of 5186ff3): the assessment was high (shell in ci.yml). The user granted consent. The `risk` and `reliability` lenses approved it, and it was acknowledged with authority burned (lineage review-6626272117e7e79d). The reviewed boundary is now 5186ff3.
- Advisory: defensive .gitignore entries for trainer/adapters (parent will add).
- Advisory: warn about running containers of the legacy `llm-bridge` compose project (sent to writer A).
- Advisory: exercise LLM_ADAPTER_MODELS in the allowlist test (sent to writer A).
- The review ran in a detached scratch worktree, so writer B's in-flight untracked `agentes/` files were not part of the candidate.

L10 (2026-11-06, user): "los siguientes agentes tiralos mediante gemini, usa 3.8 flash"
- Decision: every agent launched from now on, starting with T4 and any correction writers, runs as an Orca worker with `--agent antigravity --model gemini-3.8-flash-high`.
- The Gemini CLI agent cannot take `--model` from Orca, so it cannot be pinned to 3.8 Flash.
- Writers A and B were already running and continue as they are.

L11 (T3 evidence): writer A reported:
- `npm run lint` exit 0, `npm run typecheck` exit 0, `npm run build` exit 0, `npm run test:node` 89/89, `fish -n comandos.fish` exit 0.
- The S6 grep only hits `.env.example`.
- The differential check against 5186ff3 shows `/api/chat` identical in 14 cases. `/api/health` differs only by the new `agents` field.
- The parent spot check `npm run test:node` gave 89 pass, 0 fail.
- Accepted decisions: gateway 503/504 pass through with their own error; invalid gateway JSON or 5xx becomes 502; C2 `documentIds:null` means all documents (chat keeps its old rule); `/api/config` is unchanged; `agentes-stop` only signals a PID whose cmdline contains `agentes/pom.xml`.
- Pending: a real `./comandos.fish agentes` run and a browser check, both after T2.

L12 (native assess of 398c0c7 against 5186ff3, committed-only, clean worktree): tier medium, review_due false (`under_budget`). It stays pending in the open slice. Next step: when the high-risk Java unit is committed, close this slice first, then review the Java commit alone against the new boundary.

L13 (T2 evidence): writer B reported:
- `mvn -q -f agentes/pom.xml test`: 69 tests, 0 failures, 11 classes. The JADE classes passed three runs in a row.
- `-DskipTests package` exit 0.
- A real `exec:java` smoke run with the LLM and the manager down: /health 200, consultation 200 through the deterministic fallbacks, SIGTERM exits in about 4 s.
- Fixed in passing:
  - On JDK 27, `HttpServer.stop()` does not free a bound-but-unstarted port, so the gateway is bound last.
  - `AgentContainer.kill()` leaves the ams/df threads alive, so shutdown uses `getPlatformController().kill()`.
- Parent checks:
  - Spot check `mvn -q test`: 69 pass.
  - Commit 0fe4006 (pure `Aha/` core) builds alone offline with 38 tests passing.
  - Removed the root APDescription.txt left by the smoke run (JADE now writes to `${java.io.tmpdir}/smae-jade/`).
- Choices inside the contract:
  - `ragUsed` is true only for non-blank context.
  - 400 is checked before 503.
  - 405/404 for a wrong method or path.
  - `REGISTRAR_DUDA` is accepted for a `bueno` concept; `REGISTRAR_ESTUDIO` is rejected for a `malo` one.

L14 (commits): 0fe4006 (AHA core, builds alone, 38 tests) and fa31df1 (agents + gateway, 69 tests total). The T4 verifier was launched as an Orca Gemini worker with the spec in the session scratchpad.

L15 (native review). Escalated assessments:
- Slice 5186ff3..0fe4006: item 2, high.
- fa31df1 against 0fe4006: item 4, high.

Both STARTs returned a consent envelope. The user answered "Levanta un agente revisor desde gemini y no levantes el de gentle ai" and "Levanta un agente gemini no un agente de gentle para revisarlo". The provider-issued `declined` invocation ran for both candidates and returned `declined_this_candidate` with matching targets. RDD was not toggled. Two Gemini reviewers were started instead (T5).

L16 (Gemini review 2, fa31df1): APPROVE, no blockers. It ran 69 JUnit and 89 node tests in /tmp/smae-review-KGIkyo; the report is at /tmp/smae-review-report.md. Five suggestions:
- F01: step 6 of AtenderConsultaPerformer does not check cancellation before its 2 LLM calls.
- F02: test helper `puertoLibre` has a TOCTOU window.
- F03: question length is checked after `strip()`.
- F04: `neutralizar` only escapes `<documentos>`.
- F05: `updateBeliefSegment` regex is not scoped to the header.

Candidates for the single correction batch: F01, F03.

L17 (Gemini review 1, slice 5186ff3..0fe4006): APPROVE, no blockers. It ran 89 node and 38 JUnit tests in /tmp/smae-review-ERs3w9; the report is at /tmp/smae-review-report-slice1.md. Findings:
- F01 WARNING: `AlineacionBdis.decidirRegistro` NPEs on a null conceptId. It is not reachable today, because step 4 only runs with a concept.
- F02 WARNING: C3 sends `documentIds: []` for invalid ids, while the test title says null.
- F03: `ComandoPlan` does not strip markdown `*`.
- F04: the UI tests are static source assertions.
- F05: `resolveStudentId` is not guarded against localStorage SecurityError.
- F06: `comandos.fish agentes` does not export SMAE_* from .env.local.

Correction batch, pending T4: R2-F01, R2-F03, R1-F01, R1-F02, R1-F03, R1-F05, R1-F06.

L18 (T4 verifier, Gemini): S1-S7 PASS, no blockers. It ran in /tmp/tmp.ouAU8a8QLx; the report is verification_report.md.
- Static checks: lint, typecheck and build clean; 89 node and 69 JUnit tests pass; grep hits only `.env.example`.
- Probes passed: C1 shape and 400 cases, counter, deterministic fallback, FIFO with 3 concurrent students and no leakage, 504 with a late reply discarded and the next consultation clean, 127.0.0.1 bind, C2 401/400/empty/context, C3 503/504/relay/4xx/null workspace, a wrong token degrading to ragUsed:false, health agents up/down, chat matching 5186ff3.
- Step 3 (real GPU) was skipped. The host systemd `ollama serve` (active) holds 127.0.0.1:11434, so the compose Ollama cannot bind.
- Advisories: the 503 cold-start window is not externally observable; the vinext dev server reads env from .env.local.
- The parent removed the reviewers' scratch directories.

L19 (decision): T6 is one correction batch with R2-F01, R2-F03, R1-F01, R1-F02, R1-F03, R1-F05, R1-F06, a host-Ollama port check, the T4 concurrency probe as a JUnit test, and README notes. The spec is in the session scratchpad.

L20 (T6 evidence): the Gemini writer reported all 10 items done, each with RED→GREEN.
- Its checks: lint, typecheck and build exit 0; `npm run test:node` 94/94; `mvn test` 73/73; `fish -n` exit 0; grep hits only `.env.example`.
- Parent spot checks:
  - `mvn -q test`: 73 pass.
  - Live `fish comandos.fish vllm` on this machine with the system Ollama active: exit 1 with the port-11434 message, and 0 containers started.

L21 (close): commits 7e8e711 and 23222aa were assessed medium against fa31df1 (`under_budget`, 456 lines), so no review is due. All Orca workers succeeded and their scratch is removed.

Pending, all owned by the user:
- Clean `.env.example`; session permissions block it.
- The real GPU end-to-end run: stop the system Ollama (`sudo systemctl stop ollama`), then run `./comandos.fish vllm`, `npm run dev` and `./comandos.fish agentes`.
- A browser check of the agents UI.
- Push and a PR. `main` is unborn.
