# SMAE: run on a remote Mac mini (macOS, SSH only)

Objective: run SMAE on the professor's Mac mini, using native Ollama with Metal instead of vLLM with CUDA, operated only over SSH.
Branch: `feat/smae-macos-ollama` (from `docs/smae-full-documentation` at feae63a). Delivery: one commit per unit; push and PR are the user's decision.
Test runners:
- `cd agentes && mvn -q test` (Java 25);
- `npm run test:node` and `npm run typecheck`;
- `npm run lint`;
- `fish -n comandos.fish`.

## Specs

- **S1. Generation with vLLM for macOS.** User correction, 2026-12-21: "el proyecto tiene que ser con la implementacion de vllm para mac, no con ollama".
  - The model is served on the Mac by the Apple Silicon variant of vLLM. Verified in L9: `vllm-project/vllm-metal` v0.35.0 (2026-12-12, MLX backend), installed with `brew tap vllm-project/vllm-metal https://github.com/vllm-project/vllm-metal` and `brew install vllm-project/vllm-metal/vllm-metal`. Its recipes send `"chat_template_kwargs": {"enable_thinking": false}` for Qwen3.5, so the clients need no change.
  - The agents and the manager keep `LLM_PROVIDER=vllm` and the OpenAI-compatible API.
  - The Ollama-generation approach is dropped.
- **S2. Model on the Mac.** MLX format; compressed-tensors (`RedHatAI/...w4a16`) is not documented for vllm-metal. Candidates, both verified on Hugging Face: `mlx-community/Qwen3.5-9B-MLX-4bit` and `mlx-community/Qwen3.5-4B-MLX-4bit`.
- **S3. macOS mode in `comandos.fish`.** The plan says: "un modo macOS que se activa solo en Darwin, sin `docker compose`, `nvidia-smi`, `systemctl`, `ss` ni `/proc`".
  - It starts vLLM for macOS natively instead of the Docker container.
  - Embeddings stay on native Ollama (`qwen3-embedding:4b`), as on Linux. The user confirmed this in L10.
  - Every Darwin command must work inside `tmux` over SSH, where S4 runs them. `brew services` refuses to run there (L18), so the script manages `ollama serve` itself and reuses an Ollama it did not start.
  - Linux behavior must stay byte-for-byte identical.
- **S4. Documentation.** The plan says: "Documentar el despliegue en Mac en `docs/operacion.md`." The steps are the Homebrew install, `kitten ssh`, the `ssh -L 3000:127.0.0.1:3000` tunnel and `tmux`.
- **S5. Install on the Mac.** The plan says: "`brew install node openjdk@25 maven ollama fish tmux`".
  - The user runs these commands, because SSH access to the Mac is theirs alone.
  - Verified formulas, 2026-12-21: openjdk@25 25.0.5.1 (keg-only), node 26.15.1, maven 3.10.3, ollama 0.40.25, fish 4.9.3, tmux 3.8a and cloudflared 2026.12.2.
- **S6. Code, data and material on the Mac.** The plan says:
  - "`git clone` del repo, después de hacer push de las ramas (decisión tuya). La otra opción es `rsync` por SSH";
  - "`material-curso/` se copia por `scp`, nunca a git".
- **S7. Run and verify.** The plan says:
  - "procesos dentro de `tmux`";
  - "`/api/health` en verde, una consulta de estudiante de punta a punta, comparar la latencia del 9B y del 4B con la del laptop".

**Mac facts** (the user's survey, 2026-12-21):
- Apple M4 Pro, 12 cores, 24 GB of unified memory, macOS 27.3, 397 GiB free.
- The user is admin, and Homebrew is at `/opt/homebrew`.
- Missing: Node, a JDK, Maven, Ollama, fish and tmux.

## Tasks

| ID | Specs | Unit | Route | Status | Commit |
|---|---|---|---|---|---|
| T1 | S1–S4 | macOS mode with vLLM for macOS, plus docs and tests | delegated: Antigravity `gemini-4-neon-high` | done (193/193 tests, Linux diff identical) | a582e59 |
| T2 | S1–S4 | Cross-family audit of T1, then one correction batch | delegated: Opus audit; Sonnet fixer | done (blocker fixed, 9/9 focused tests, Linux diff identical) | e16f18b |
| T3 | S5 | Install commands for the user to run on the Mac | parent gives commands; user runs | in progress | |
| T4 | S6 | Get the code and material onto the Mac | GitHub push (user choice); material by scp | done: material copied; macOS branch pushed | e16f18b |
| T5 | S7 | First run on the Mac, health check, end-to-end query, latency | user runs, parent guides | in progress: vLLM up; BSD chmod bug being fixed | |
| T6 | S3, S4 | Ollama lifecycle without `brew services` (works in tmux) | delegated: Antigravity `gemini-4-carbon-high` (medium, user routing rule) | done (10/10 focused, 194/194 suite, Linux diff identical) | 5b5803f |

## Log

- **L1 (2026-12-17), user request:** "con el contexto del proyecto que tienes crea un plan para transformar este proyecto en uno que funcione en una minimac por ssh, si necesitas info del dispositivo tendras que darme el comando que quieres que ejecute es la unica manera en el que tengo acceso"
- **L2 (2026-12-21):** the user approved the plan with "si dale". The plan lives at `.claude/plans/…/plan-for-review.md`, outside the repo.
- **L3:** quota check: Claude session 7% used; Antigravity 0% used.
- **L4:** T1 worker started (Antigravity gemini-4-neon-high). Install commands given to the user for T3.
- **L5 (2026-12-21), user:** "por github era lo que tenia pensado".
  - Pushed `feat/smae-qwen35-4b-vllm`, `feat/smae-aha-rule-course-material` and `docs/smae-full-documentation` to origin (11 new commits). The privacy scan was clean and the commits carry no attribution trailers.
  - `feat/smae-macos-ollama` is pushed only after T1 and T2.
- **L6 (2026-12-21), user correction:** "lo otro, el proyecto tiene que ser con la implementacion de vllm para mac, no con ollama que vi que dejaste el comando para descargar qwen en ollama".
  - The T1 worker was interrupted (msg_b02611acb503).
  - S1–S3 were rewritten.
  - Open question to the user: whether embeddings may stay on Ollama.
- **L7:** a Sonnet research subagent is checking vLLM on Apple Silicon: the `vllm-metal` plugin, install steps, Qwen3.5 MLX repos, `chat_template_kwargs`, embeddings and memory limits.
- **L8:** the T1 worker stopped. Its Ollama-generation work is uncommitted in the tree and saved as a scratch patch: LlmClient and Entorno provider handling, the ollama default, `comandos.fish` Darwin mode with native Ollama, and tests. It waits for the L7 research before being kept or reverted.
- **L9, L7 research verified by the parent:**
  - The `vllm-metal` install, the `enable_thinking` recipe, release v0.35.0 and both MLX repos were spot-checked.
  - vllm-metal can serve embeddings (`--runner pooling`, experimental), but only Qwen3-Embedding-0.6B is documented.
  - Since the clients need no change, the Ollama-generation edits to LlmClient, Entorno, `lib/llm` and their tests were reverted. They remain in the scratch patch.
  - `comandos.fish` and `tests/agents-commands.test.mjs` are kept, to be adapted to vllm-metal.
- **L10 (2026-12-21), user:** "si obvio si la idea era mantener lo mismo que tenemos pero para la mac".
  - Embeddings stay on Ollama.
  - T1 was re-specified for vllm-metal and sent to the same worker as a follow-up.
- **L11:** the user's Mac reports `vllm --version` = `0.35.0+cpu` (the Triton warning is expected on macOS). Added `VLLM_METAL_MULTIMODAL_MODE=text-only` to the worker's task.
- **L12, T1 done (a582e59):**
  - `comandos.fish` Darwin mode: native vllm-metal with the default MLX 9B, util 0.6, text-only mode, and Ollama for embeddings.
  - Tests: 193/193 pass; typecheck and lint clean; the Linux differential is identical.
  - Next step: T2, an Opus audit.
- **L13, next steps before compaction:**
  - T2 Opus audit running (read-only).
  - Then fix any blockers.
  - Then push `feat/smae-macos-ollama`.
  - Mac setup: `git fetch`, `git switch feat/smae-macos-ollama`, `npm install`, and `.env.local` (APP_TOKEN, SMAE_SESSION_SECRET), written by the user.
  - Start in `tmux`: `./comandos.fish vllm`, then `agentes`, then `npm run dev`, then `material`.
  - Laptop: `ssh -L 3000:127.0.0.1:3000`.
  - Already on the Mac: material copied, repo cloned (main), `vllm --version` 0.35.0+cpu.
- **L14, T2 audit result (Opus, read-only):**
  - Verdicts: S2 met; S1, S3 and S4 partly met because of one blocker.
  - Blocker: the Darwin `vllm serve` call lacked `--default-chat-template-kwargs '{"enable_thinking":false}'`. The manager's chat client sends no `chat_template_kwargs`, so on the Mac Qwen3.5 would reason and eat `max_tokens`. `docs/arquitectura/stack.md:84` claimed no changes were needed.
  - Linux differential feae63a vs a582e59 over 16 subcommands: identical stdout, stderr, exit codes and `.env.local` content/mode.
  - Advisories applied with the fix: `pgrep -f 'vllm serve'`, `< /dev/null` on Darwin `nohup` launches, macOS default in the `VLLM_MODEL` docs row, `LLM_MODEL` env-var note.
  - Advisories left open: engine-core child may survive the 15 s SIGKILL fallback; `JAVA_HOME` uses the brew prefix, not the JDK home; `--max-num-batched-tokens 2048` below `--max-model-len 8192` (raise to 8192 if startup rejects it); Darwin test gaps (model precedence, util override, `down`, `embeddings`, vLLM dying before health, PID reuse).
  - Correction batch delegated to a Sonnet writer.
- **L15, T2 correction batch done (e16f18b):**
  - RED: the Darwin test failed on the `vllm serve` argv without the flag; GREEN after the fix.
  - Checks: `fish -n` ok; `npm run test:node` 193/193; focused test 9/9; Linux differential of `help` and `agentes-status` against 08a16da identical.
  - Bounded recheck of the blocker by the parent: the flag is at `comandos.fish:507` and asserted in the Darwin test; `stack.md:84` reworded.
  - Native assess over feae63a..e16f18b: risk medium, `review_due` false (`under_budget`).
  - `< /dev/null` is not covered by a test (the `nohup` stub logs argv only).
  - Next: push `feat/smae-macos-ollama`, then T5 on the Mac. During T5, check that `./comandos.fish status` finds vLLM, which confirms the `pgrep -f 'vllm serve'` pattern matches the real process.
- **L16, T5 first run on the Mac (2026-12-21):**
  - vLLM started: `vLLM está disponible en http://127.0.0.1:8000 (PID 14524)`, and `./comandos.fish status` found it, so the `pgrep -f 'vllm serve'` pattern matches the real process. Ollama and `qwen3-embedding:4b` are OK.
  - Then it failed, verbatim:
    ```
    chmod: --: No such file or directory
    Error: No fue posible conservar los permisos de .env.local.
    ```
  - Cause: the BSD `chmod` fallback in `persist_llm_model` put `--` after the mode operand. BSD getopt does not permute, so `--` was taken as a file. `LLM_MODEL` was not written and `.env.local.tmp` was left behind.
  - T5 reopened as a bugfix; the fix is delegated to a Sonnet writer with a BSD-faithful `chmod`/`stat` stub test.
- **L17, BSD chmod fix (258e87e):**
  - `chmod -- "$mode" "$temporary"`. RED reproduced the user's exact error with BSD-faithful `chmod`/`stat` stubs; GREEN after the fix.
  - Checks: `fish -n` ok; focused test 9/9; `npm run test:node` 193/193; the Linux differential of `vllm <model>` against 10b4e21 is identical (output, exit code, `.env.local` content and mode 640).
  - Scan of the Darwin-reachable code: no other external command has `--` after an operand.
  - Next: on the Mac, `./comandos.fish stop`, `git pull`, `./comandos.fish vllm`, then continue T5.
- **L18, T5 second run (2026-12-21):**
  - After the chmod fix, `./comandos.fish vllm` worked end to end: `LLM_MODEL sincronizado en .env.local: mlx-community/Qwen3.5-9B-MLX-4bit` and `Embeddings disponibles en http://127.0.0.1:11434 usando qwen3-embedding:4b`.
  - `./comandos.fish stop` inside `tmux` stopped vLLM, then failed, verbatim:
    ```
    Error: Invalid usage: `brew services` cannot run under tmux!
    Error: No fue posible detener Ollama con 'brew services stop ollama'.
    ```
  - Ollama only started before because the user had already run `brew services start ollama` outside tmux.
  - Decision (parent): on Darwin, `comandos.fish` runs `ollama serve` itself, with a pid file like vLLM, and never calls `brew services`. An Ollama it did not start is reused and left running. T6 opened.
- **L19, T5 progress (2026-12-21):** after `./comandos.fish agentes` and `npm run dev` on the Mac, the admin panel shows vLLM connected with `mlx-community/Qwen3.5-9B-MLX-4bit`, embeddings `qwen3-embedding:4b` available, JADE agents 3/3 ready, and the course with 6 units, 22 concepts and 0 PDFs. Next: `./comandos.fish material`, then an end-to-end student query and latency. Advisory: the admin panel's command cards still describe Linux containers ("Inicia los contenedores de vLLM y Ollama"), which is inaccurate on macOS.
- **L20, T6 done (5b5803f):**
  - The Carbon worker replaced every Darwin `brew services` call. The script now starts `nohup ollama serve` with `.smae/ollama.pid`, and `darwin_ollama_pid` mirrors `darwin_vllm_pid`.
  - An external Ollama is reused, and `stop`/`down` leave it running with a hint. `status` reports whether Ollama is SMAE-managed or external.
  - Checks reported: RED reproduced the tmux failure; then focused tests 10/10, `npm run test:node` 194/194, lint 0 errors, typecheck ok, and the Linux differential identical. Parent spot check: `fish -n` ok and focused tests 10/10.
  - On the Mac, the Ollama already started with `brew services` counts as external, so `stop` leaves it running.
- **L21, T5 material loaded (2026-12-21):** after `git pull`, `./comandos.fish material` on the Mac printed `Resumen: 16 cargados, 0 reindexados, 0 omitidos, 0 fallidos.` The admin panel shows 16 PDFs across the 6 units. The dev log has harmless pdf.js font warnings (`Required "glyf" table is not found`, `TT: undefined function: 21`) and the React dev-mode `eval()` notice. The `POST /api/admin/documents` calls took 0.9–12.2 s each. Next: an end-to-end student query, and its latency read from the `POST /api/student/consulta` line of the dev log.
- **L22, T5 end-to-end student queries on the Mac (9B, 2026-12-21):**
  - Four queries from a new student, each followed by `POST /api/student/consulta 200` in 21.7 s, 20.2 s, 20.6 s and 23.5 s. `POST /api/rag/search` took 143–700 ms.
  - Bytecode question and `main` question: correct answers on topic "Plataforma Java, bytecode y main". It was marked Estudiado, and "Tipos, operadores, control de flujo y consola" became Recomendado (AHA! rule OK).
  - Singleton (blocked): answered, warned to review encapsulation and OO perspectives first, not marked studied. This matches `aha.md:181`.
  - Findings, not caused by the port; the same logic runs on Linux:
    - "¿Cuál es la diferencia entre una clase y un objeto?" was classified as "Diagrama UML de clases, objetos, composición y agregación" (unit 3). That is likely a unique lexical winner in `lexica-primero`, because both words appear in the label.
    - Tutor wording leaks internal state: it narrates in the third person ("Como el estudiante no tiene conocimientos previos…"), cites "tu modelo indica que aún no dominas…", and on the clase/objeto query wrongly claims "Como ya conoces los conceptos de clase y objeto".
  - The dev log shows a public quick tunnel opened by the dev process ("Tunnel still open, expires in 50m").
  - Next: latency with `mlx-community/Qwen3.5-4B-MLX-4bit` (S7), then the user decides whether to open a separate feature for the classification and wording findings.
