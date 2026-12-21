# Rama `feat/smae-macos-ollama`: SMAE nativo en macOS (Apple Silicon por SSH)

Este documento resume qué agrega la rama, por qué, cómo cambia el despliegue y qué queda pendiente. La guía paso a paso para operar en el Mac está en [operacion.md, sección 10](../operacion.md#10-operación-en-macos-apple-silicon-por-ssh), y la bitácora completa de decisiones en [odd/tasks/smae-macos-port.md](../../odd/tasks/smae-macos-port.md). Los diagramas de comunicación entre módulos y agentes están en [arquitectura/diagramas.md](../arquitectura/diagramas.md).

## 1. Resumen

| Aspecto | Valor |
|---|---|
| Objetivo | Ejecutar SMAE en el Mac mini del profesor (Apple M4 Pro, 24 GB de memoria unificada, macOS), operado solo por SSH. |
| Rama base | `docs/smae-full-documentation` en `feae63a`. |
| Commits propios | 9 (`a582e59` … `1129698`), 4 de código y 5 de bitácora. |
| Archivos tocados | `comandos.fish`, `tests/agents-commands.test.mjs`, `README.md`, `docs/operacion.md`, `docs/arquitectura/stack.md`, `docs/KNOWN_LIMITATIONS.md` y `odd/tasks/smae-macos-port.md` (+1042 / −45 líneas). |
| Código de la aplicación | **Sin cambios.** El gestor (Next.js), los agentes (Java/JADE), los contratos C1, C2 y C3 y el dominio del curso son idénticos a la rama base. |
| Comportamiento en Linux | Idéntico byte a byte (verificado con un diferencial de 16 subcomandos de `comandos.fish`: salida, errores, códigos de salida y contenido y permisos de `.env.local`). |

> [!NOTE]
> **Sobre el nombre de la rama.** La rama se llama `…-ollama` porque el primer plan servía la generación con Ollama. El 2026-12-21 se corrigió el enfoque: la generación usa **`vllm-metal`** (la variante de vLLM para Apple Silicon) y Ollama solo sirve los **embeddings**, exactamente como en Linux. El nombre de la rama no se cambió.

## 2. Qué cambia y qué no

La arquitectura lógica es la misma en ambos sistemas: el gestor y los agentes hablan con un servidor compatible con OpenAI en `127.0.0.1:8000` (`LLM_PROVIDER=vllm`) y con Ollama en `127.0.0.1:11434`. Solo cambia **cómo se ejecutan** esos dos servicios.

| Pieza | Linux (rama base) | macOS (esta rama) |
|---|---|---|
| Generación | Contenedor `vllm/vllm-openai:v0.29.0` con CUDA (`docker compose`). | Proceso nativo `vllm serve` de **`vllm-metal` v0.35.0** (backend MLX, Metal). |
| Modelo por defecto | `RedHatAI/Qwen3.5-4B-quantized.w4a16` (`compressed-tensors`). | `mlx-community/Qwen3.5-9B-MLX-4bit` (alternativa: `mlx-community/Qwen3.5-4B-MLX-4bit`). |
| Memoria del LLM | `--gpu-memory-utilization 0.90` de 8 GB de VRAM. | `0.6` de la memoria unificada, para dejar espacio a Ollama y al sistema. |
| Banderas exclusivas de CUDA | `--kv-cache-dtype fp8`, `--compilation-config`, `--dtype`, `--language-model-only`. | Se omiten. Se exporta `VLLM_METAL_MULTIMODAL_MODE=text-only`. |
| Razonamiento de Qwen3.5 | `--default-chat-template-kwargs '{"enable_thinking":false}'`. | La misma bandera (la agregó la auditoría T2; sin ella el modelo razonaba y agotaba `max_tokens`). |
| Embeddings | Contenedor `ollama/ollama` en CPU (`qwen3-embedding:4b`). | `ollama serve` nativo con Metal (`qwen3-embedding:4b`). |
| Ciclo de vida | `docker compose -p smae up/stop/down`. | `nohup` + archivos PID en `.smae/` (`vllm.pid`, `ollama.pid`, `agentes.pid`). |
| Herramientas del sistema | `docker`, `nvidia-smi`, `ss`, `/proc`, `systemctl`. | `lsof`, `pgrep`, `kill`, `brew --prefix`. Ninguna herramienta exclusiva de Linux. |
| JDK para los agentes | El del sistema. | `openjdk@25` de Homebrew (keg-only): `agentes` exporta `JAVA_HOME` si no está definida. |
| Acceso a la web | `127.0.0.1:3000` local o túnel de Cloudflare. | Túnel SSH desde el portátil: `ssh -L 3000:127.0.0.1:3000 <usuario>@<ip>`. |
| `material --gpu` | Detiene vLLM y mueve Ollama a la GPU. | No aplica: informa y hace la carga normal (Ollama nativo ya usa Metal). |
| `./comandos.fish ollama` | Sirve un modelo de generación en Ollama. | Termina con error: en macOS la generación usa `./comandos.fish vllm`. |

## 3. Cambios por commit

| Commit | Tipo | Qué hace |
|---|---|---|
| `a582e59` | feat | Agrega el modo Darwin a `comandos.fish`: detecta `uname = Darwin`, inicia `vllm-metal` y Ollama de forma nativa, adapta `status`, `stop`, `down`, `agentes`, `material` y `help`, y agrega las pruebas del modo Darwin. Actualiza README, `operacion.md`, `stack.md` y `KNOWN_LIMITATIONS.md`. |
| `e16f18b` | fix | Agrega `--default-chat-template-kwargs '{"enable_thinking":false}'` al `vllm serve` de macOS (bloqueante de la auditoría), usa `pgrep -f 'vllm serve'` y redirige `< /dev/null` en los `nohup`. |
| `258e87e` | fix | Corrige `persist_llm_model` con el `chmod` de BSD: `--` iba después del modo y BSD lo tomaba como archivo (`chmod: --: No such file or directory`). Ahora es `chmod -- "$mode" "$temporary"`. |
| `5b5803f` | fix | Deja de usar `brew services`, que se niega a correr dentro de `tmux`. El script lanza `ollama serve` con `nohup`, guarda su PID en `.smae/ollama.pid` y solo detiene el Ollama que inició; un Ollama externo se reutiliza y se deja corriendo. |
| `08a16da`, `10b4e21`, `40c6bcd`, `66e5c9e`, `1129698` | docs | Bitácora de la tarea (T1–T6) en `odd/tasks/smae-macos-port.md`. |

## 4. Diseño del modo Darwin en `comandos.fish`

### Detección

```fish
set -g is_darwin_os 0
if test (uname 2>/dev/null) = Darwin
    set -g is_darwin_os 1
end
```

Cada acción pregunta `is_darwin` y, si es verdadero, toma la rama nativa; si no, sigue exactamente el camino de Linux.

### Resolución del modelo en `./comandos.fish vllm [modelo]` (macOS)

La precedencia, de menor a mayor, es:

1. `mlx-community/Qwen3.5-9B-MLX-4bit` (valor por defecto);
2. `LLM_MODEL` del entorno de la shell (no se lee desde `.env.local`);
3. `VLLM_MODEL` del entorno;
4. el argumento `[modelo]`.

Tras el arranque, el modelo efectivo se escribe en `LLM_MODEL` de `.env.local` (conservando sus permisos), para que el gestor y los agentes usen el mismo nombre.

### Propiedad de los procesos

| Proceso | Archivo PID | Cómo se verifica que el PID es el correcto | Quién lo detiene |
|---|---|---|---|
| `vllm serve` | `.smae/vllm.pid` | `kill -0` y que aparezca en `pgrep -f 'vllm serve'`. | `stop` / `down`: `SIGTERM`, y `SIGKILL` tras el período de gracia. |
| `ollama serve` iniciado por SMAE | `.smae/ollama.pid` | `kill -0` y que aparezca en `pgrep -f 'ollama serve'`. | `stop` / `down`, igual que vLLM. |
| Ollama externo (p. ej. `brew services start ollama` fuera de `tmux`) | ninguno | Responde `GET /api/tags` pero no hay PID propio válido. | Nadie: `stop` lo deja corriendo y lo indica. |
| JVM de agentes | `.smae/agentes.pid` | `kill -0` y `pgrep -f 'agentes/pom.xml'` (en Linux, `/proc/<pid>/cmdline`). | `agentes-stop`, `stop`, `down`. |

Los registros quedan en `.smae/vllm.log`, `.smae/ollama.log` y `.smae/agentes.log`.

### Secuencia de operación en el Mac

Dentro de `tmux` (`tmux new -s smae`), desde la raíz del repositorio y con `.env.local` creado:

```bash
./comandos.fish vllm       # Ollama nativo (inicia o reutiliza) + vllm-metal; sincroniza LLM_MODEL
./comandos.fish agentes    # compila e inicia los tres agentes JADE
npm run dev                # gestor en http://127.0.0.1:3000
./comandos.fish material   # sube los PDF de material-curso/<unidad>/ (copiados por scp, nunca por git)
```

Desde el portátil: `ssh -L 3000:127.0.0.1:3000 <usuario>@<ip>` y abrir `http://127.0.0.1:3000` o `http://127.0.0.1:3000/admin`.

## 5. Pruebas y verificación

| Verificación | Resultado registrado |
|---|---|
| `npm run test:node` | 194/194 (incluye 3 pruebas nuevas del modo Darwin con `uname`, `vllm`, `ollama`, `pgrep`, `kill`, `chmod` y `stat` simulados). |
| Pruebas enfocadas de `comandos.fish` | 10/10. |
| `npm run typecheck` y `npm run lint` | Sin errores. |
| `fish -n comandos.fish` | Sin errores de sintaxis. |
| Diferencial de Linux (`feae63a` contra cada fix) | Idéntico. |
| Primera ejecución real en el Mac (T5) | `vllm` arriba con el 9B MLX, `LLM_MODEL` sincronizado, embeddings disponibles, agentes 3/3 listos y el panel `/admin` mostrando el curso con 6 unidades y 22 conceptos. |

Las tres pruebas nuevas de [`tests/agents-commands.test.mjs`](../../tests/agents-commands.test.mjs):

- el modo Darwin inicia `vllm-metal` y `ollama serve` sin `brew services`, rechaza `ollama` como generador y no invoca herramientas exclusivas de Linux;
- el modo Darwin reutiliza un Ollama externo y lo deja corriendo en `stop` y `down`;
- `vllm` sin el comando instalado imprime las instrucciones de `brew tap` y `brew install`.

## 6. Estado y pendientes

| Tarea | Estado |
|---|---|
| T1 Modo macOS con `vllm-metal`, documentación y pruebas | Hecha (`a582e59`). |
| T2 Auditoría cruzada y correcciones | Hecha (`e16f18b`). |
| T3 Instalación en el Mac (`brew install node openjdk@25 maven ollama fish tmux` y `vllm-metal`) | En curso (la ejecuta el usuario). |
| T4 Código y material en el Mac | Hecha: rama publicada y material copiado por `scp`. |
| T5 Primera ejecución, salud, consulta de punta a punta y latencia 9B vs 4B | En curso: falta cargar el material, una consulta de punta a punta y medir la latencia. |
| T6 Ciclo de vida de Ollama sin `brew services` | Hecha (`5b5803f`). |

Observaciones abiertas (de la auditoría y de la primera ejecución):

- El proceso hijo *engine core* de `vllm-metal` podría sobrevivir al `SIGKILL` de respaldo, que solo se envía al PID principal.
- `JAVA_HOME` se fija con `brew --prefix openjdk@25` (el prefijo de la fórmula) y no con el *home* del JDK dentro de ella; funciona porque se antepone `bin` al `PATH`.
- `--max-num-batched-tokens 2048` es menor que `--max-model-len 8192`; si `vllm-metal` lo rechazara al arrancar, hay que subirlo a `8192`.
- Faltan pruebas del modo Darwin para la precedencia del modelo, `VLLM_GPU_MEMORY_UTILIZATION`, `down`, `embeddings`, vLLM muriendo antes de estar sano y reutilización de PID.
- Las tarjetas de comandos del panel `/admin` (`components/admin/commands-panel.tsx`) siguen describiendo contenedores de Linux («Inicia los contenedores de vLLM y Ollama»), lo que es inexacto en macOS.
- La caché de prefijos (CAG) en `vllm-metal` sigue marcada como experimental, por lo que su beneficio en macOS no está garantizado (ver [KNOWN_LIMITATIONS.md](../KNOWN_LIMITATIONS.md)).

## 7. Referencias

- Script de operación: [comandos.fish](../../comandos.fish) (funciones `start_vllm`, `ensure_darwin_ollama_running`, `darwin_vllm_pid`, `darwin_ollama_pid`, `stop_darwin_vllm`, `stop_darwin_ollama`, `setup_darwin_java`, `persist_llm_model`).
- Pruebas: [tests/agents-commands.test.mjs](../../tests/agents-commands.test.mjs).
- Guía de operación en macOS: [operacion.md, sección 10](../operacion.md#10-operación-en-macos-apple-silicon-por-ssh).
- Tecnologías y versiones: [arquitectura/stack.md](../arquitectura/stack.md).
- Limitaciones: [KNOWN_LIMITATIONS.md](../KNOWN_LIMITATIONS.md).
- Bitácora: [odd/tasks/smae-macos-port.md](../../odd/tasks/smae-macos-port.md).
- Diagramas de comunicación: [arquitectura/diagramas.md](../arquitectura/diagramas.md).
