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
| T2 | S1–S4 | Cross-family audit of T1 | delegated: Opus subagent | pending | |
| T3 | S5 | Install commands for the user to run on the Mac | parent gives commands; user runs | in progress | |
| T4 | S6 | Get the code and material onto the Mac | waiting on the user's choice: push or rsync | in progress: chain pushed; macOS branch after T1+T2 | |
| T5 | S7 | First run on the Mac, health check, end-to-end query, latency | user runs, parent guides | pending | |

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
