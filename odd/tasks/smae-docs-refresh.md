# SMAE: full documentation refresh

Objective: verify all project documentation against the current code, fix what is stale, and fill the gaps (stack, strategies, AHA!, MAPE-K).
Branch: `docs/smae-full-documentation` (from `feat/smae-aha-rule-course-material` at d2734e3). Delivery: one commit per unit; PR slicing is the user's decision.
Test runner: none for prose. Checks are structural: links resolve, every code claim matches the source, and `npm run lint` is unaffected.

## Specs

- **S1. Review and fix.** "revisa como esta la documentacion actual del proyecto, actualizala si es necesario".
  - Scope: every Markdown doc in `docs/`, `README.md` and `agentes/README.md`.
  - Every factual claim must match the current code: names, defaults, env vars, ports, commands, flags, file paths, call counts, versions and line references.
  - Fix stale claims, broken links and stale line-number references. Prefer symbol references (`Class.method`, `file.ts` + function name) over line numbers; keep a line number only after checking it.
- **S2. What the project uses.** "documenta todo, lo que se utiliza".
  - Cover every technology the project uses, with versions read from the repo:
    - hardware and the GPU/VRAM settings;
    - the vLLM image and flags, and the generation model;
    - Ollama and the embedding model;
    - Next.js, React, vinext, Vite, workerd/wrangler, D1 and Drizzle, Tailwind and shadcn, unpdf;
    - Java, JADE, Jackson and Maven;
    - Docker Compose, `comandos.fish` and the Cloudflare tunnel.
  - For each technology, say why it was chosen when the repo or docs record the reason.
- **S3. The strategies.** "las estrategias".
  - Document every strategy the system applies, explaining what it is, why it is used, and where it lives in the code:
    - hybrid RAG with RRF, CAG, and RAG scoped by course part;
    - concept identification, lexical first and then the LLM;
    - the deterministic AHA! registration rule;
    - "Alineación BDIS" validation and its fallback rule;
    - prompt-injection defenses;
    - timeouts, cancellation and the FIFO dispatcher;
    - per-batch embedding timeouts and the reindexing of PDFs that lack embeddings;
    - course material loading per unit, and the GPU loading mode.
- **S4. AHA! and MAPE-K.** "aha, mape-k, etc, todo".
  - `docs/arquitectura/aha.md` and `docs/arquitectura/bdis-mapek.md` must fully and accurately describe the current behavior.
  - This includes the deterministic registration rule: 3 LLM calls per question in lexical-first mode, 5 in llm mode.
  - Also explain how a student currently progresses between topics and units: per-concept prerequisites, and a topic becomes "conocido" when the student asks about it while it is available.
  - Link the open idea `docs/ideas/chat-por-modulo.md` as not implemented.
- **S5. Say where it is.** "dime donde la dejes porfa". `docs/README.md` must index every document, including any new ones and `docs/ideas/`. The parent reports the locations to the user.

**Assumptions** (not stated by the user):
- Docs stay in the project's neutral, professional Spanish.
- The repo is public: no secrets, tokens, `.env*` contents, personal data, home paths or course PDF contents.

## Tasks

| ID | Specs | Unit | Route | Status | Commit |
|---|---|---|---|---|---|
| T1 | S1, S4 | Agents and the AHA!/MAPE-K architecture: `docs/arquitectura/aha.md`, `docs/arquitectura/bdis-mapek.md`, `docs/dominios/agentes.md`, `agentes/README.md` | delegated (Opus writer; parallel units) | done (244 links OK, no line refs) | 7d239f6 |
| T2 | S1 | Manager and operations: `README.md`, `docs/arquitectura/sistema.md`, `docs/dominios/gestor.md`, `docs/interfaz.md`, `docs/operacion.md`, `docs/KNOWN_LIMITATIONS.md`, `docs/SCALING_MULTI_AGENT.md` | delegated (Opus writer; parallel units) | done (232 links OK, no line refs) | 5a655e4 |
| T3 | S2, S3, S5 | New docs `docs/arquitectura/stack.md` and `docs/arquitectura/estrategias.md`, plus the `docs/README.md` index and `docs/ideas/` | delegated (Opus writer; parallel units) | done (192 links OK, 35 versions OK) | 41bd7d2 |
| T4 | S1–S5 | Cross-family audit of the whole diff against the code | delegated (Antigravity Neon auditor) | done (5 blockers + 6 advisories fixed, recheck clean) | bc5e390 |

**Route evidence.**
- T1 to T3 are independent units with disjoint edit surfaces, each needing several minutes of reading code (Writer trigger a).
- The user's standing routing for complex work: an Opus writer, with an auditor from the other model family.

## Log

- **L1 (2026-12-12), user request:** "revisa como esta la documentacion actual del proyecto, actualizala si es necesario y dime donde la dejes porfa, documenta todo, lo que se utiliza, las estrategias, aha, mape-k, etc, todo"
- **L2, initial survey:**
  - The docs total about 2,700 lines across 12 files.
  - 40 line-number references could be stale.
  - No document lists the full stack: React, Tailwind and shadcn are not mentioned.
  - No document consolidates the strategies.
  - `cloudflared` is not mentioned by name.
  - The docs index does not list `docs/ideas/`.
- **L3, writers launched:**
  - T1, T2 and T3 run as three Opus writers in parallel, each limited to its own files.
  - The first T2 launch was denied by the permission classifier. It was relaunched with stricter wording: no `.env*` reads of any kind.
  - Next step: T4 audit by Antigravity Neon once all three return.
- **L4, T3 done (41bd7d2):** created `stack.md` and `estrategias.md`, updated the index, and fixed one sentence in the idea doc.
  - Findings outside T3's scope:
    - `odd/research/ici2241-course-map.md` has an absolute home path in its header. Pre-existing; not changed.
    - `.env.example` at HEAD names `Qwen/Qwen3.5-0.8B`. The user's uncommitted edit covers it.
    - `HF_HUB_OFFLINE` is not wired in the compose file.
- **L5, T2 done (5a655e4):** stale claims fixed:
  - `EMBEDDING_TIMEOUT_MS` was documented as 30000; the code default is 120000, applied per batch.
  - The RAG index and sessions were described as living in memory; they are in D1.
  - The loopback rule on `cf-connecting-ip` was wrong.
  - The body of the gateway's 503 response was wrong.
  - The docs described a Wrangler log that is never written.
  - Added: `material` needs the agents running.
  - KNOWN_LIMITATIONS rewritten. It now has the progression limitation and the provider limitation.
- **L6, T1 done (7d239f6):**
  - `aha.md` rewritten. It covers the deterministic rule (§3.6), how a student progresses with the real unit 1 → 2 → 3 chain (§4), and the pedagogical limitation (§4.4), linking the idea.
  - `bdis-mapek.md` rewritten, with a per-agent MAPE-K table and an LLM-call table: 3 calls with a unique lexical winner, otherwise 5.
  - Stale claims fixed:
    - student models are persisted to `SMAE_DATA_DIR/modelos-estudiantes.json`;
    - the UI colours and labels;
    - there are 14 test classes;
    - F01 is now fixed in code.
- **L7, T4 started:** Antigravity `gemini-4-neon-high` read-only audit of 41bd7d2, 5a655e4 and 7d239f6 (dispatch ctx_ac5ce817a326).
- **L8, T4 audit result:** S3, S4 and S5 met; S1 and S2 partly met.
  - 668 links and 21 anchors resolve, with no private data.
  - Five blockers:
    1. The README says the gateway is reached only through `/api/agents/consulta`.
    2. The `sistema.md` sequence diagram uses the admin C3 route instead of `/api/student/consulta`.
    3. The C2 course-wide fallback ignores `explicitIds`.
    4. `stack.md` omits the orientador as an LLM caller.
    5. `operacion.md` says port 8090 serves C3.
  - Plus six factual advisories, including the RRF weight scale (70/30, not 0.7/0.3).
  - The parent spot-checked the C3 auth and the weight scale.
  - Routed one correction batch to a Sonnet fixer (simple work).
- **L9, correction batch (bc5e390):** all 11 findings fixed by the Sonnet fixer. The parent's recheck of blockers 1–5 and the weight scale is clean. Feature closed.
