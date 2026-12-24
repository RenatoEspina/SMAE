# Tecnologías utilizadas

Este documento lista cada tecnología que usa SMAE: para qué sirve, qué versión usa, dónde se configura y por qué se eligió, cuando el repositorio registra el motivo. Cada versión sale del archivo indicado. Si un motivo o una versión no están registrados, el documento lo dice.

Para ver cómo se conectan las piezas en tiempo de ejecución, lee [sistema.md](sistema.md). Para ver las estrategias (RAG, CAG, AHA!, tiempos de espera), lee [estrategias.md](estrategias.md).

## Resumen de versiones

| Capa | Tecnología | Versión | Fuente |
|---|---|---|---|
| Hardware | NVIDIA RTX 5060 Laptop, 8 GB de VRAM (Blackwell, `sm_120`) | — | Comentario de [docker-compose.yml](../../docker-compose.yml) |
| Generación | vLLM (imagen `vllm/vllm-openai`) | `v0.29.0` | [docker-compose.yml](../../docker-compose.yml), [comandos.fish](../../comandos.fish) |
| Generación (macOS) | `vllm-metal` (plugin oficial Apple Silicon, backend MLX) | `v0.35.0` | [comandos.fish](../../comandos.fish), [operacion.md](../operacion.md) |
| Generación | Modelo `RedHatAI/Qwen3.5-4B-quantized.w4a16` (Linux) / `mlx-community/Qwen3.5-9B-MLX-4bit` (macOS) | W4A16 (`compressed-tensors`) / MLX 4-bit | [docker-compose.yml](../../docker-compose.yml), [lib/llm/config.ts](../../lib/llm/config.ts), [comandos.fish](../../comandos.fish) |
| Embeddings | Ollama (imagen `ollama/ollama`) | `latest` (sin fijar) | [docker-compose.yml](../../docker-compose.yml) |
| Embeddings | Modelo `qwen3-embedding:4b` | etiqueta `4b` | [lib/embeddings/config.ts](../../lib/embeddings/config.ts), [comandos.fish](../../comandos.fish) |
| Gestor | Next.js | `16.3.5` | [package.json](../../package.json) |
| Gestor | React y React DOM | `19.3.0` | [package.json](../../package.json) |
| Gestor | vinext | `0.0.50` | [package.json](../../package.json) |
| Gestor | Vite | `8.3.0` | [package.json](../../package.json) |
| Gestor | `@vitejs/plugin-rsc` | `0.5.34` | [package.json](../../package.json) |
| Gestor | `@cloudflare/vite-plugin` | `1.54.8` | [package.json](../../package.json) |
| Gestor | wrangler | `4.131.1` | [package.json](../../package.json) |
| Gestor | workerd | `1.20260911.1` | `package-lock.json` (dependencia transitiva) |
| Gestor | Miniflare | `5.20260911.0-alpha` | `package-lock.json` (dependencia transitiva) |
| Persistencia | Cloudflare D1 (binding `DB`) | — | [.openai/hosting.json](../../.openai/hosting.json), [vite.config.ts](../../vite.config.ts) |
| Persistencia | `drizzle-orm` / `drizzle-kit` | `0.45.2` / `0.31.10` | [package.json](../../package.json) |
| Interfaz | Tailwind CSS y `@tailwindcss/postcss` | `4.3.3` | [package.json](../../package.json) |
| Interfaz | shadcn/ui (estilo `new-york`) | `@shadcn/react` `^0.3.1` (`0.3.1` en el lock) | [components.json](../../components.json), [package.json](../../package.json) |
| Interfaz | `radix-ui` / `@base-ui/react` | `^1.6.7` / `^1.8.0` | [package.json](../../package.json) |
| Documentos | unpdf | `^1.8.1` (`1.8.1` en el lock) | [package.json](../../package.json) |
| Herramientas | TypeScript / ESLint | `6.0.3` / `9.39.5` | [package.json](../../package.json) |
| Herramientas | Node.js | `>=22.13.0` (`engines`); la CI usa Node 26 | [package.json](../../package.json), [.github/workflows/ci.yml](../../.github/workflows/ci.yml) |
| Agentes | Java | `release` 25 | [agentes/pom.xml](../../agentes/pom.xml) |
| Agentes | JADE | `m4.5.3` (JitPack) | [agentes/pom.xml](../../agentes/pom.xml) |
| Agentes | Jackson (`jackson-databind`) | `2.18.2` | [agentes/pom.xml](../../agentes/pom.xml) |
| Agentes | JUnit Jupiter | `5.11.3` | [agentes/pom.xml](../../agentes/pom.xml) |
| Agentes | Plugins de Maven: compiler / surefire / exec | `3.13.0` / `3.5.4` / `3.5.0` | [agentes/pom.xml](../../agentes/pom.xml) |
| Operación | Docker Compose | sin versión fijada | [docker-compose.yml](../../docker-compose.yml), [docker-compose.ollama-gpu.yml](../../docker-compose.ollama-gpu.yml) |
| Operación | `comandos.fish` (shell fish) | — | [comandos.fish](../../comandos.fish) |
| Operación | cloudflared | sin versión fijada | [package.json](../../package.json) (`npm run tunnel`) |

## 1. Hardware y GPU

El perfil de [docker-compose.yml](../../docker-compose.yml) está ajustado a una **NVIDIA RTX 5060 Laptop** con 8 GB de VRAM (arquitectura Blackwell, `sm_120`).

- **vLLM usa la GPU:** `runtime: nvidia`, la reserva `deploy.resources.reservations.devices` y el dispositivo `/dev/nvidia-uvm`.
- **Ollama queda en CPU:** `OLLAMA_LLM_LIBRARY: "cpu_avx2"`, `OLLAMA_VULKAN: "false"` y `CUDA_VISIBLE_DEVICES: "-1"`. Así no compite por la VRAM de vLLM.
- **CPU acotada:** ambos contenedores usan `cpuset: "0-11"`.
- **Uso de VRAM:** `--gpu-memory-utilization 0.90` sobre ~7.7 GB libres deja ~0.8 GB para el contexto CUDA. Si vLLM no arranca por falta de memoria, baja `VLLM_GPU_MEMORY_UTILIZATION` a `0.85`.
- **Por qué:** es una decisión aceptada para el equipo de investigación; generalizar a otro hardware está diferido ([KNOWN_LIMITATIONS.md](../KNOWN_LIMITATIONS.md)).

## 2. Generación: vLLM y Qwen3.5-4B

vLLM sirve el modelo generativo con una API compatible con OpenAI (`/v1/chat/completions`). Lo usan el gestor ([lib/llm/openai-compatible.ts](../../lib/llm/openai-compatible.ts)) y los agentes `tutor` y `orientador`, mediante [LlmClient.java](../../agentes/src/main/java/Agentes/LlmClient.java). `modelo-estudiante` no llama al LLM: aplica la regla AHA! de forma determinista.

**Modelo:** `RedHatAI/Qwen3.5-4B-quantized.w4a16`. W4A16 significa pesos en 4 bits y activaciones en 16 bits. Ocupa ~3 GB y vLLM detecta el formato `compressed-tensors` desde `config.json`, por eso no se pasa `--quantization`.

| Parámetro | Valor por defecto | Variable para cambiarlo | Motivo registrado en `docker-compose.yml` |
|---|---|---|---|
| Imagen | `vllm/vllm-openai:v0.29.0` | `VLLM_IMAGE` | — |
| Modelo | `RedHatAI/Qwen3.5-4B-quantized.w4a16` | `VLLM_MODEL` | Ocupa ~3 GB. |
| `--dtype` | `bfloat16` | — | El checkpoint es bf16 nativo y Blackwell lo soporta sin conversión. |
| `--language-model-only` | activo | — | La interfaz solo usa texto; no se carga el encoder visual. |
| `--default-chat-template-kwargs` | `{"enable_thinking":false}` | — | Evita que el razonamiento oculto consuma el límite de salida. |
| `--gpu-memory-utilization` | `0.90` | `VLLM_GPU_MEMORY_UTILIZATION` | Ver [Hardware y GPU](#1-hardware-y-gpu). |
| `--max-model-len` | `8192` | `VLLM_MAX_MODEL_LEN` | Alcanza para el contexto documental del tutor más la respuesta. |
| `--kv-cache-dtype` | `fp8` | `VLLM_KV_CACHE_DTYPE` | Ocupa la mitad que bf16; con `auto` vuelve a bf16. |
| `--max-num-seqs` | `1` | `VLLM_MAX_NUM_SEQS` | Una sola solicitud a la vez evita agotar la VRAM. |
| `--max-num-batched-tokens` | `2048` | `VLLM_MAX_NUM_BATCHED_TOKENS` | No registrado. |
| `--compilation-config` | `{"cudagraph_mode":"FULL_DECODE_ONLY","cudagraph_capture_sizes":[1,2,4]}` | `VLLM_COMPILATION_CONFIG` | CUDA graphs solo en decodificación: acelera la generación con poca VRAM extra. Con `{"cudagraph_mode":"NONE"}` vuelve al modo eager. |
| `--enable-prefix-caching` | activo | — | Reutiliza el prefijo documental estable del modo CAG. |

**Operación:**

- **Puerto:** `127.0.0.1:8000`, con healthcheck en `/health`.
- **Arranque:** `./comandos.fish vllm [modelo]` inicia el contenedor y sincroniza `LLM_MODEL` en `.env.local` con el modelo que arrancó.
- **Caché de modelos:** el volumen `llm-bridge_hf-cache` se monta en `/root/.cache/huggingface`. `HF_TOKEN` es opcional para modelos públicos. `comandos.fish` lo pide por consola, salvo con `LLM_BRIDGE_NONINTERACTIVE=1`.
- **Sin conexión:** si el volumen ya tiene el modelo, vLLM puede arrancar con `HF_HUB_OFFLINE=1` cuando Hugging Face limita las peticiones anónimas. **El repositorio no conecta esa variable:** no aparece en `docker-compose.yml` ni en `comandos.fish`.

**Runtime en macOS (`vllm-metal`):**

- En Apple Silicon, Docker no expone la GPU, por lo que la generación corre de forma nativa mediante **`vllm-metal` v0.35.0** (backend MLX, instalado con Homebrew desde `vllm-project/vllm-metal`).
- Expone el mismo servidor OpenAI-compatible en `http://127.0.0.1:8000` y el lanzador lo inicia con `--default-chat-template-kwargs '{"enable_thinking":false}'` (igual que en Linux con `docker-compose.yml`); por eso el gestor (`LLM_PROVIDER=vllm`), que no envía `chat_template_kwargs` por petición, y los agentes Java no requieren cambios.
- Como el formato `compressed-tensors` no está documentado para `vllm-metal`, en macOS se sirven modelos en formato MLX (`mlx-community/Qwen3.5-9B-MLX-4bit` por defecto o `mlx-community/Qwen3.5-4B-MLX-4bit`), con `--gpu-memory-utilization 0.6` y `VLLM_METAL_MULTIMODAL_MODE=text-only` por defecto (SMAE es solo texto y el modo multimodal de Qwen3.5 en `vllm-metal` es experimental) para compartir memoria unificada con Ollama nativo (`qwen3-embedding:4b`). Ver [operacion.md](../operacion.md#10-operación-en-macos-apple-silicon-por-ssh).

**Por qué vLLM:**

- El flujo principal usa vLLM para generar (comentario de `.env.example`).
- El modo CAG depende de su caché de prefijos.
- Otros motores, como Ollama con `llama3.2:1b-instruct-fp16` vía `LLM_PROVIDER=ollama`, se mantienen pero no son prioridad ([KNOWN_LIMITATIONS.md](../KNOWN_LIMITATIONS.md)).

## 3. Embeddings: Ollama y qwen3-embedding:4b

Ollama calcula los vectores de los fragmentos de PDF y de cada pregunta RAG.

- **Contenedor:** `ollama/ollama:latest`, puerto `127.0.0.1:11434`, volumen `llm-bridge_ollama-data`. Corre en CPU (ver [Hardware y GPU](#1-hardware-y-gpu)).
- **Modelo:** `qwen3-embedding:4b`, sin prefijos de consulta ni de documento. Es el valor por defecto de `EMBEDDING_MODEL` ([lib/embeddings/config.ts](../../lib/embeddings/config.ts)) y de `default_embedding_model` en `comandos.fish`.
- **Llamada:** el gestor envía `POST /api/embed` en lotes de `EMBEDDING_BATCH_SIZE` (16). Cada lote tiene su propio tiempo límite `EMBEDDING_TIMEOUT_MS` (120 000 ms).
- **Proveedor alternativo:** `EMBEDDING_PROVIDER=vllm` usa `/v1/embeddings` con `intfloat/multilingual-e5-small` y los prefijos `query: ` y `passage: `.
- **Modo GPU:** [docker-compose.ollama-gpu.yml](../../docker-compose.ollama-gpu.yml) da acceso a la GPU a Ollama. Solo lo usa `./comandos.fish material --gpu`, con vLLM detenido. Ver [estrategias.md](estrategias.md#11-material-del-curso-por-unidad-y-modo-gpu).

**Por qué este modelo:**

- `RAG_MIN_SEMANTIC_SCORE=0.2` está calibrado para `qwen3-embedding:4b`. Si cambias el modelo, vuelve a validar ese umbral ([README](../../README.md)).
- En una comparación de 2026-12, `qwen3-embedding:4b` fue la mejor opción entre los modelos que corren localmente (puntaje MMTEB multilingüe publicado: 69.45), por eso se mantuvo. Esa comparación no está registrada en otro archivo del repositorio.
- Ollama queda en CPU para reservar la GPU a vLLM (comentario de `docker-compose.yml`).

## 4. Gestor web: Next.js, vinext, Vite y workerd

El gestor es una aplicación Next.js (App Router, carpeta `app/`) con React. **vinext** la ejecuta sobre **Vite**, y el plugin de Cloudflare la corre dentro de **workerd**, el runtime de Cloudflare Workers.

- **[vite.config.ts](../../vite.config.ts):** plugins `vinext()`, `sites()` y `cloudflare()`. El entorno `rsc` tiene `ssr` como entorno hijo. El binding D1 y el flag `nodejs_compat` se declaran en `localBindingConfig`.
- **[worker/index.ts](../../worker/index.ts):** punto de entrada del Worker.
- **[next.config.ts](../../next.config.ts):** `experimental.serverActions.bodySizeLimit: "12mb"`. vinext aplica ese límite a todo POST multipart sin id de acción, incluido `/api/admin/documents`, así que debe superar `RAG_MAX_PDF_BYTES` (10 MB) más el overhead.
- **Servidor de desarrollo:** `HOST` y `PORT` salen de `.env.local` ([build/dev-server-address.ts](../../build/dev-server-address.ts)), con `strictPort`. Los hostnames públicos del túnel van en `ALLOWED_HOSTS`.
- **Comandos:** `npm run dev` (Vite), `npm run build` (`vinext build` con tiempo límite, en [scripts/build-verified.sh](../../scripts/build-verified.sh)) y `npm start` (`vinext start`).
- **Estado local:** wrangler y Miniflare guardan logs y estado en `.wrangler/`, que git ignora.

**Por qué:**

- workerd no puede lanzar procesos hijos. Por eso `/admin` muestra el estado y los comandos de `comandos.fish` en lugar de botones de inicio y parada ([odd/tasks/smae-guis-rut-sessions.md](../../odd/tasks/smae-guis-rut-sessions.md)).
- El gestor proviene de un gestor de vLLM anterior ([odd/tasks/smae-student-support-agents.md](../../odd/tasks/smae-student-support-agents.md)). `worker/index.ts` se basa en la plantilla `vinext-starter`.
- **No registrado:** el motivo para elegir Next.js con vinext.

## 5. Persistencia: Cloudflare D1 y Drizzle

- **D1:** el binding `DB` se declara en [.openai/hosting.json](../../.openai/hosting.json) y en `vite.config.ts`. En local, Miniflare guarda la base en `.wrangler/state/`.
- **Drizzle ORM:** [db/index.ts](../../db/index.ts) usa `drizzle-orm/d1`. El esquema está en [db/schema.ts](../../db/schema.ts) y las migraciones en `drizzle/` ([drizzle.config.ts](../../drizzle.config.ts), dialecto `sqlite`). `npm run db:generate` las genera.
- **Tablas:** se crean en el primer uso con `CREATE TABLE IF NOT EXISTS` ([lib/storage/d1.ts](../../lib/storage/d1.ts)). Guardan estudiantes, sesiones, documentos (un fragmento con su vector por fila), ajustes (estrategia RAG/CAG) e historial del chat.
- **Arquitectura hexagonal:** [lib/storage](../../lib/storage/index.ts) define puertos con dos adaptadores, D1 y memoria. Sin el binding `DB`, el gestor usa memoria y registra una advertencia.
- **En memoria:** la caché del contexto CAG.
- **Agentes:** el modelo de cada estudiante se guarda aparte, en `modelos-estudiantes.json` dentro de `SMAE_DATA_DIR` (por defecto `agentes/data`).

**Por qué D1:** el gestor corre dentro de workerd y no tiene sistema de archivos. Esta razón figura como supuesto en [odd/tasks/smae-persistence-login-chat.md](../../odd/tasks/smae-persistence-login-chat.md).

## 6. Interfaz: Tailwind CSS y shadcn/ui

- **Tailwind CSS 4:** se integra por PostCSS ([postcss.config.mjs](../../postcss.config.mjs), `@tailwindcss/postcss`). [app/globals.css](../../app/globals.css) importa `tailwindcss` y `tw-animate-css`.
- **shadcn/ui:** [components.json](../../components.json) fija el estilo `new-york`, `rsc: true`, color base `neutral` y variables CSS. Los componentes viven en `components/ui/` y usan primitivas de `radix-ui` y `@base-ui/react`, con íconos de `lucide-react`.
- **Paleta y pantallas:** ver [interfaz.md](../interfaz.md).
- **No registrado:** el motivo para elegir Tailwind y shadcn/ui.

## 7. Documentos PDF: unpdf

- **Uso:** [lib/documents/pdf.ts](../../lib/documents/pdf.ts) llama a `getDocumentProxy` y a `extractText(pdf, { mergePages: false })` para obtener el texto página por página.
- **Sin OCR:** un PDF con menos de 20 caracteres de texto se rechaza con "No se encontró texto seleccionable. Los PDF escaneados requieren OCR."
- **Límites:** `RAG_MAX_PDF_BYTES` (10 MB) y `RAG_MAX_PDF_PAGES` (100), en [lib/documents/config.ts](../../lib/documents/config.ts).
- **No registrado:** el motivo para elegir unpdf.

## 8. Agentes: Java, JADE, Jackson y Maven

Los tres agentes viven en [agentes/](../../agentes/README.md), un proyecto Maven.

- **Java:** `maven.compiler.release` 25.
- **JADE `m4.5.3`:** se descarga de JitPack (`com.gitlab.jade-project:jade`), porque no se publica en Maven Central.
- **Jackson `2.18.2`:** JSON para el cliente vLLM, el cliente RAG, el contenido ACL y la pasarela HTTP (comentario del `pom.xml`). También escribe `modelos-estudiantes.json`.
- **HTTP del JDK:** la pasarela C1 usa `com.sun.net.httpserver.HttpServer` con hilos virtuales. Los clientes de vLLM y del gestor usan `java.net.http.HttpClient`.
- **Pruebas:** JUnit Jupiter `5.11.3`. Surefire `3.5.4` guarda la salida de consola en `target/surefire-reports`.
- **Ejecución:** `exec-maven-plugin` `3.5.0` inicia la clase `Entorno`. `./comandos.fish agentes` compila con `mvn -q -f agentes/pom.xml -DskipTests package` y luego lanza `mvn exec:java` en segundo plano (PID y log en `.smae/`).
- **No fijado:** la versión de Maven.

**Por qué JADE:** el requisito fue basar los agentes en la implementación de "Parte 5" (agentes JADE con BDIS + MAPE-K) y mantener su estructura ([odd/tasks/smae-student-support-agents.md](../../odd/tasks/smae-student-support-agents.md), S3).

## 9. Operación: Docker Compose, comandos.fish y cloudflared

- **Docker Compose:** [docker-compose.yml](../../docker-compose.yml) define `vllm` y `ollama`. `comandos.fish` lo ejecuta con el proyecto `smae` (`docker compose -p smae`). Los volúmenes conservan el nombre `llm-bridge_*` del proyecto anterior para reutilizar los modelos ya descargados.
- **Override de GPU:** [docker-compose.ollama-gpu.yml](../../docker-compose.ollama-gpu.yml) usa `!reset` para quitar `OLLAMA_LLM_LIBRARY` y deja que Ollama detecte CUDA.
- **[comandos.fish](../../comandos.fish):** acciones `vllm`, `ollama`, `embeddings`, `agentes`, `agentes-stop`, `agentes-status`, `material [--gpu]`, `status`, `stop`, `down` y `help`. En Linux usa Docker Compose y, según la acción, `fish`, `docker`, `curl`, `java`, `mvn`, `node` y `nvidia-smi` (para `--gpu`). En macOS (`Darwin`) opera en modo nativo con `vllm-metal`, `ollama serve` iniciado directamente por el script (con PID en `.smae/ollama.pid`, sin `brew services`, para funcionar dentro de `tmux` por SSH; si ya responde un Ollama iniciado fuera de `tmux` con `brew services start ollama`, lo reutiliza y `stop` lo deja activo), `lsof`, `pgrep` y `openjdk@25` de Homebrew. La referencia completa está en [operacion.md](../operacion.md).
- **cloudflared:**
  - `npm run tunnel` ejecuta `cloudflared tunnel --url http://127.0.0.1:3000`, un túnel temporal hacia el gestor.
  - `npm run tunnel:named` ejecuta `cloudflared tunnel run llm-bridge`, un túnel con nombre cuya configuración y credenciales viven fuera del repositorio.
  - **Por qué:** solo el gestor (puerto 3000) se expone, siempre con `APP_TOKEN`. vLLM, Ollama, la pasarela de agentes y JADE nunca se exponen ([README](../../README.md), sección "Seguridad y exposición pública").

## Cómo se comunican

```mermaid
flowchart LR
    Navegador["Navegador"] -->|"HTTP :3000"| Gestor["Gestor web<br/>Next.js + vinext en workerd"]
    Tunel["cloudflared (opcional)"] -->|"HTTP :3000"| Gestor
    Gestor -->|"binding DB"| D1[("Cloudflare D1 local")]
    Gestor -->|"/v1/chat/completions :8000"| VLLM["vLLM<br/>Qwen3.5-4B W4A16 (GPU)"]
    Gestor -->|"/api/embed :11434"| Ollama["Ollama<br/>qwen3-embedding:4b (CPU)"]
    Gestor -->|"C1 :8090"| Agentes["Agentes JADE<br/>Entorno"]
    Agentes -->|"/v1/chat/completions :8000"| VLLM
    Agentes -->|"C2 /api/rag/search"| Gestor
    Agentes -->|"JSON"| Modelos[("modelos-estudiantes.json")]
```

Los contratos C1, C2 y C3, los puertos y la secuencia completa de una consulta están en [sistema.md](sistema.md).

## Mediciones de referencia (2026-12-11)

Se tomaron en el equipo del proyecto con la configuración por defecto de este repositorio. Sirven como orientación, no como garantía.

| Medición | Resultado |
|---|---|
| GPU | NVIDIA RTX 5060 Laptop, 8151 MiB, `sm_120` |
| VRAM de vLLM (Qwen3.5-4B W4A16, bf16, 0.90, 8192 tokens, KV fp8, `FULL_DECODE_ONLY`) | Pico de 6288 de 8151 MiB |
| Arranque de vLLM | Listo ~100 s después de iniciar |
| Generación | 93 tokens en 1.68 s (~55 tokens/s) |
| Embeddings: 16 textos en español de ~1200 caracteres (un lote con los valores por defecto) | GPU: 16.5 s (~4.3 GB de VRAM). CPU: 96.9 s |

La diferencia de casi 6 veces en embeddings es la razón de `./comandos.fish material --gpu`.

## Pendiente / no verificado

- **Versiones sin fijar en el repositorio:**
  - la imagen `ollama/ollama:latest`, cuya versión depende de la fecha de descarga;
  - Maven, Docker y Docker Compose;
  - el driver de NVIDIA;
  - cloudflared.
- **Motivos no registrados:** Next.js con vinext, Tailwind, shadcn/ui, unpdf, la shell fish y `--max-num-batched-tokens 2048`.
- **`HF_HUB_OFFLINE`:** no está conectada en `docker-compose.yml` ni en `comandos.fish`.
