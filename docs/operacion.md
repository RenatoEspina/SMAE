# Manual de operación y ejecución de SMAE

Guía técnica para el despliegue, configuración, inspección y diagnóstico operativo del Sistema Multi-Agente de apoyo Estudiantil (SMAE). Describe el ciclo de vida coordinado entre vLLM, Ollama y los agentes JADE, la referencia completa de acciones del script operativo, el mapa de variables de entorno y puertos, la monitorización del estado de salud, la resolución sistemática de fallos y los procedimientos de prueba e integración continua.

## 1. Requisitos del sistema

Para ejecutar la plataforma completa en modo local se requieren los siguientes componentes:

- **GPU y Docker con aceleración:** Tarjeta gráfica NVIDIA con VRAM dimensionada para 8 GB. El perfil operativo en [docker-compose.yml](../docker-compose.yml) está dimensionado para una RTX 5060 Laptop de 8 GB con el escritorio en la iGPU: fija `VLLM_GPU_MEMORY_UTILIZATION=0.90` sobre ~7.7 GB libres. Si el escritorio vuelve a usar la GPU dedicada y vLLM no arranca por memoria, baja el valor a `0.85`. Requiere Docker Engine y NVIDIA Container Toolkit (`runtime: nvidia`).
- **Node.js:** Versión `>=22.13.0`, según la restricción establecida en el bloque `engines` de [package.json](../package.json).
- **Java y Maven:** JDK 25 o superior (`<maven.compiler.release>25</maven.compiler.release>` en [agentes/pom.xml](../agentes/pom.xml)) y Apache Maven (`mvn`) para construir y ejecutar los agentes JADE.
- **Shell e utilitarios:** Shell `fish` para ejecutar [comandos.fish](../comandos.fish), junto con utilitarios estándar GNU/Linux: `curl`, `ss` y `awk`. `npm run install:ci` requiere `flock` y `npm run build` requiere GNU `timeout`. `./comandos.fish material` requiere `node`, y su modo `--gpu` también `nvidia-smi`.

## 2. Ciclo de vida: arranque y parada

El arranque coordinado sigue un orden estricto de dependencias: primero los servicios de inferencia local (vLLM y Ollama), luego el gestor web de Next.js, y finalmente los agentes JADE.

```mermaid
flowchart TD
    A["1. ./comandos.fish vllm [modelo]"] --> B["Espera Ollama :11434/api/tags y vLLM :8000/health"]
    B --> C["Sincroniza LLM_MODEL en .env.local y verifica embeddings"]
    C --> D["2. npm run dev"]
    D --> E["Gestor web activo en :3000"]
    E --> F["3. ./comandos.fish agentes"]
    F --> G["Compila agentes/ con Maven y lanza JADE en segundo plano"]
    G --> H["Espera pasarela HTTP en :8090/health"]
    H --> I["Sistema SMAE completamente operativo"]
```

### Secuencia de arranque

1. **Inferencia local (vLLM y Ollama):** `./comandos.fish vllm`
   - Lanza en segundo plano el contenedor `ollama` y espera su disponibilidad en `http://127.0.0.1:11434/api/tags` (tiempo límite: 120 s). Descarga `qwen3-embedding:4b` si no se encuentra en el volumen local.
   - Inicia el contenedor `vllm` con el modelo configurado (por defecto `RedHatAI/Qwen3.5-4B-quantized.w4a16`) y espera que responda en `http://127.0.0.1:8000/health` (tiempo límite: 900 s para permitir la descarga inicial).
   - Reescribe la variable `LLM_MODEL` en `.env.local` con permisos seguros (`umask 077`), preservando el archivo si es un enlace simbólico.
   - Ejecuta la verificación de inferencia vectorial contra `http://127.0.0.1:11434/api/embed` (tiempo límite: 180 s).

2. **Gestor web y API:** `npm run dev` (o `npm run build && npm start`)
   - Inicia el servidor Vite/workerd en `http://127.0.0.1:3000` y lee `.env.local` al arrancar; tras cambiar ese archivo hay que reiniciarlo.
   - Persiste estudiantes, sesiones, documentos (con una fila por chunk y vector de embedding), estrategia RAG/CAG e historial de chat en Cloudflare D1 local (`.wrangler/state/v3/d1`) mediante el binding `DB` de `.openai/hosting.json`. Las tablas se crean de forma idempotente en el primer acceso (`CREATE TABLE IF NOT EXISTS` en [lib/storage/d1.ts](../lib/storage/d1.ts)) sin requerir comandos manuales adicionales.

3. **Agentes JADE:** `./comandos.fish agentes`
   - Compila el proyecto Java: `mvn -q -f agentes/pom.xml -DskipTests package`.
   - Exporta hacia el entorno del subproceso las variables `SMAE_*`, `LLM_BASE_URL` y `LLM_MODEL` leídas de `.env.local` (asignando `APP_TOKEN` a `SMAE_APP_TOKEN` si corresponde).
   - Inicia el proceso en segundo plano mediante `nohup mvn -q -f agentes/pom.xml exec:java > .smae/agentes.log 2>&1 &`.
   - Registra el identificador de proceso en `.smae/agentes.pid`.
   - Sondea la pasarela HTTP en `http://127.0.0.1:8090/health` (tiempo límite: 180 s) hasta comprobar el registro satisfactorio de los agentes.

4. **Material del curso (una vez, o al añadir PDF):** `./comandos.fish material`
   - Con el gestor y los agentes activos (el gestor valida la unidad de cada PDF contra `GET /dominio`), sube los PDF de `material-curso/<unidad>/` a su unidad; es idempotente y reindexa los que quedaron sin embeddings (sección 8).

### Secuencia de parada

Para detener el sistema sin dejar procesos huérfanos ni puertos bloqueados:

1. **Detener agentes JADE:** `./comandos.fish agentes-stop`  
   Envía una señal `SIGTERM` al PID registrado en `.smae/agentes.pid` tras validar en `/proc/$pid/cmdline` que corresponde efectivamente a `agentes/pom.xml`. Espera hasta 15 s; si el proceso persiste, fuerza su detención mediante `SIGKILL` y elimina el archivo `.smae/agentes.pid`.
2. **Detener el gestor web:** Interrumpir el proceso interactivo de `npm run dev` mediante `Ctrl + C`.
3. **Detener los servicios de inferencia:**
   - Para pausar los contenedores: `./comandos.fish stop` (ejecuta `docker compose -p smae stop vllm ollama`).
   - Para desmontar contenedores y red: `./comandos.fish down` (ejecuta `docker compose -p smae down --remove-orphans`). Los modelos descargados se conservan intactos en los volúmenes persistentes `llm-bridge_hf-cache` y `llm-bridge_ollama-data`.

## 3. Referencia de comandos (comandos.fish)

Todas las operaciones locales se gestionan mediante [comandos.fish](../comandos.fish):

| Acción | Descripción y comportamiento | Efectos secundarios | Códigos de salida |
|--------|------------------------------|---------------------|-------------------|
| `help` | Imprime el resumen de uso y la lista de acciones aceptadas. | Ninguno. | `0` (o `1` si se invocó sin argumentos). |
| `vllm [modelo]` | Prepara Ollama para embeddings en CPU, descarga la imagen y pesos de vLLM, inicia la generación y espera sus health checks. | Inicia contenedores Docker `vllm` y `ollama`; descarga modelos si faltan; actualiza `LLM_MODEL` en `.env.local`. | `0` en éxito; `1` si Docker no responde, puerto 11434 está ocupado o vence el tiempo límite. |
| `ollama [modelo]` | Detiene vLLM e inicia Ollama como motor generativo alternativo (por defecto `llama3.2:1b-instruct-fp16`). | Detiene el servicio `vllm`; levanta el contenedor `ollama`; descarga el modelo si no existe. | `0` en éxito; `1` ante fallos o timeout. |
| `embeddings [modelo]` | Inicia únicamente el contenedor Ollama y comprueba la inferencia del modelo de embeddings (por defecto `qwen3-embedding:4b`). | Inicia el contenedor `ollama`; descarga el modelo si no existe. | `0` en éxito; `1` ante fallos o timeout. |
| `agentes` | Compila `agentes/pom.xml`, exporta variables desde `.env.local`, inicia los agentes en segundo plano y espera `GET :8090/health`. | Genera el directorio `.smae/`; crea `.smae/agentes.pid` y `.smae/agentes.log`; inicia proceso Java en segundo plano. | `0` cuando responde 200; `1` si ya están corriendo, falla la compilación o vence el timeout (180 s). |
| `agentes-stop` | Detiene el proceso Java de agentes registrado en el archivo de estado. | Envía `SIGTERM`, espera hasta 15 s, aplica `SIGKILL` si persiste y remueve `.smae/agentes.pid`. | `0` (incluso si no se encontraban en ejecución). |
| `material [--gpu]` | Carga en el gestor los PDF de `material-curso/<unidad>/` con su `partId` y reindexa los documentos sin embeddings (ver sección 8). Con `--gpu` calcula los embeddings temporalmente en la GPU. Requiere el gestor y los agentes en marcha. Cualquier otra opción termina con error de uso. | Envía `POST /api/admin/documents` por cada PDF pendiente y usa `APP_TOKEN` de `.env.local` (o del entorno) sin imprimirlo. Con `--gpu` pausa `vllm` (dejando el chat no disponible durante la carga), recrea `ollama` en GPU mediante [docker-compose.ollama-gpu.yml](../docker-compose.ollama-gpu.yml) y restaura `ollama` a CPU y `vllm` a su estado previo al finalizar o interrumpirse. | `0` si no hay fallos; `1` si el gestor no responde, falta VRAM libre (< 4096 MiB), Ollama no usa la GPU, la clave se rechaza o falla alguna carga; `130` ante `Ctrl + C`. |
| `agentes-status` | Comprueba si el PID de los agentes sigue activo e imprime la respuesta JSON de `GET :8090/health`. | Ninguno. | `0` si la pasarela responde; `1` si la pasarela no responde o está apagada. |
| `status` | Muestra el estado de los contenedores (`docker compose ps`), endpoints de inferencia y estado de los agentes. | Ninguno. | `0` (o `1` si Docker no está disponible). |
| `stop` | Detiene los contenedores de vLLM y Ollama. | Pasa los contenedores a estado detenido. | `0` (o `1` si falla Docker). |
| `down` | Elimina los contenedores y redes del proyecto Compose. | Destruye contenedores y redes asociadas; preserva volúmenes de modelos. | `0` (o `1` si falla Docker). |
| `*` (desconocida) | Informa que la acción no es reconocida y muestra la ayuda. | Ninguno. | `1`. |

## 4. Configuración y variables de entorno

La configuración del sistema se distribuye en cuatro niveles según el consumidor:

1. **Gestor web de desarrollo (`npm run dev`):** El entorno vinext/workerd lee variables exclusivamente desde el archivo `.env.local` y **no** desde la shell padre, y solo al iniciar: un cambio en `.env.local` exige reiniciar `npm run dev` (`./comandos.fish vllm` lo recuerda tras sincronizar `LLM_MODEL`). La resolución de interfaz y puerto (`HOST` y `PORT`) para Vite se ejecuta mediante `loadEnv` en [build/dev-server-address.ts](../build/dev-server-address.ts).
2. **Agentes Java (`agentes/`):** La función `export_from_env_file` de [comandos.fish](../comandos.fish) lee `.env.local` y exporta las variables hacia el entorno del proceso hijo antes de ejecutar `mvn exec:java`. Si una variable ya está fijada en la shell interactiva, prevalece sobre el archivo. La clase [Entorno.java](../agentes/src/main/java/Entorno.java) las consume mediante `System.getenv()`.
3. **Contenedores de inferencia:** Configurados en [docker-compose.yml](../docker-compose.yml), tomando valores del entorno de la shell o sus valores predeterminados.
4. **Cargador de material (`./comandos.fish material`):** toma `APP_TOKEN` del entorno o, si no está, de `.env.local`. `SMAE_MANAGER_URL` y `SMAE_MATERIAL_DIR` se leen solo del entorno de la shell.

Los valores por defecto de esta tabla son los del código (`getLlmConfig`, `getEmbeddingConfig`, `getAgentsConfig`, `Entorno.Configuracion.desdeEntorno`), de [docker-compose.yml](../docker-compose.yml) y de [comandos.fish](../comandos.fish). Los límites `RAG_*` y `CAG_*` están en [README.md](../README.md) (sección «PDF y límites») y en [dominios/gestor.md](dominios/gestor.md).

| Variable | Consumidor | Valor por defecto | Efecto operativo |
|----------|------------|-------------------|------------------|
| `LLM_PROVIDER` | Gestor | `vllm` | Motor generativo seleccionado. Solo acepta `vllm` u `ollama`; otro valor es un error de configuración. |
| `LLM_BASE_URL` | Gestor y agentes | `http://127.0.0.1:8000` | URL base del servicio de inferencia OpenAI-compatible. |
| `LLM_MODEL` | Gestor y agentes | `RedHatAI/Qwen3.5-4B-quantized.w4a16` | Nombre del modelo servido por vLLM y consumido por el gestor y por los agentes `tutor` y `orientador`. |
| `LLM_API_KEY` | Gestor | vacío | Clave de autenticación para el servidor vLLM si está protegido. |
| `EMBEDDING_ENABLED` | Gestor | `true` | Habilita el cálculo de vectores semánticos en la indexación RAG. |
| `EMBEDDING_PROVIDER` | Gestor | `ollama` | Proveedor del cálculo de embeddings (`ollama` o `vllm`). |
| `EMBEDDING_BASE_URL` | Gestor | `http://127.0.0.1:11434` | Endpoint del servicio Ollama para embeddings. |
| `EMBEDDING_MODEL` | Gestor, `comandos.fish material --gpu` | `qwen3-embedding:4b` | Modelo para calcular representaciones vectoriales de chunks. `material --gpu` lo toma del entorno o de `.env.local` para verificarlo en la GPU; `vllm` y `embeddings` usan `qwen3-embedding:4b` salvo que `embeddings` reciba otro modelo como argumento. |
| `EMBEDDING_BATCH_SIZE` | Gestor | `16` (rango 1–64) | Fragmentos por petición de embeddings al indexar un PDF. |
| `EMBEDDING_TIMEOUT_MS` | Gestor | `120000` (rango 5000–600000) | Tiempo límite en ms de **cada lote** de embeddings, no del PDF completo. |
| `APP_TOKEN` | Gestor | vacío | Clave Bearer de administración del gestor (`/api/admin/**`, `/api/chat`, `/api/agents/consulta`, `/api/health` y `/api/rag/search`; las páginas `/admin*` se sirven como HTML y solo sus llamadas a la API exigen la clave). Vacía, esas rutas solo aceptan peticiones locales; por el túnel responden `401`. |
| `SMAE_SESSION_SECRET` | Gestor | aleatorio por proceso (con aviso en consola) | Secreto HMAC-SHA-256 usado para firmar la cookie `smae_session` de sesión estudiantil. |
| `SMAE_SESSION_TTL_SECONDS` | Gestor | `28800` | Duración en segundos de la sesión estudiantil por RUT (8 horas por defecto). |
| `SMAE_AGENTS_URL` | Gestor | `http://127.0.0.1:8090` | Dirección de la pasarela de agentes para consultas, dominio, modelos y salud. |
| `SMAE_AGENTS_TIMEOUT_MS` | Gestor | `130000` | Tiempo máximo de espera en el gestor antes de emitir error 504. |
| `SMAE_AGENTS_HOST` | Agentes, `comandos.fish` | `127.0.0.1` | Dirección IP donde escucha la pasarela HTTP del JDK. |
| `SMAE_AGENTS_PORT` | Agentes, `comandos.fish` | `8090` | Puerto TCP de la pasarela HTTP de agentes (contrato C1; C3 es `POST /api/agents/consulta` en el gestor, puerto 3000). |
| `SMAE_JADE_PORT` | Agentes | `1099` | Puerto de escucha de la plataforma de agentes JADE. |
| `SMAE_MANAGER_URL` | Agentes, `comandos.fish material` | `http://127.0.0.1:3000` | URL del gestor utilizada por el tutor para el contrato C2 (`/api/rag/search`) y por el cargador de material. |
| `SMAE_MATERIAL_DIR` | `comandos.fish material` | `material-curso` | Carpeta con una subcarpeta por unidad (`unidad-N`) de la que el cargador sube los PDF. |
| `SMAE_APP_TOKEN` | Agentes | `APP_TOKEN` en `.env.local` | Clave Bearer que el agente tutor envía al gestor en consultas RAG. |
| `SMAE_DOMINIO` | Agentes | `dominio/programacion-avanzada-ici2241.json` | Ruta al archivo JSON con el modelo conceptual del curso. |
| `SMAE_DATA_DIR` | Agentes, `comandos.fish` | `agentes/data` | Directorio ignorado por git donde `modelo-estudiante` escribe de forma atómica y carga al iniciar el archivo `modelos-estudiantes.json`. |
| `SMAE_TUTOR_IDENTIFICACION` | Agentes, `comandos.fish` | `lexica-primero` | Modo de identificación de concepto del agente `tutor` (`lexica-primero` evita `analyze` y `plan` con el LLM cuando hay coincidencia léxica en el dominio; `llm` invoca siempre al LLM). |
| `SMAE_DECISION_AHA` | Agentes, `comandos.fish` | `reglas-primero` | Modo de decisión de `orientador` y `modelo-estudiante` (`reglas-primero` evita `analyze` y `plan` con el LLM cuando la regla AHA ya decide; `llm` invoca siempre al LLM). |
| `SMAE_CONSULTA_TIMEOUT_MS` | Agentes | `120000` | Tiempo máximo en ms para resolver una consulta en JADE antes de 504. |
| `SMAE_MAX_HISTORIAL` | Agentes | `8` | Límite acotado de interacciones retenidas en las creencias BDIS. |
| `SMAE_LLM_MAX_TOKENS_RESPUESTA` | Agentes | `512` | Cantidad máxima de tokens en la respuesta generada por el tutor. |
| `VLLM_IMAGE` | Compose | `vllm/vllm-openai:v0.29.0` | Imagen de contenedor utilizada para vLLM. |
| `VLLM_MODEL` | Compose, `comandos.fish` | `RedHatAI/Qwen3.5-4B-quantized.w4a16` (Linux); `mlx-community/Qwen3.5-9B-MLX-4bit` (macOS) | Modelo que arranca vLLM (W4A16 `compressed-tensors`; vLLM lo detecta sin `--quantization`). `./comandos.fish vllm [modelo]` lo fija y lo sincroniza en `LLM_MODEL`. |
| `VLLM_GPU_MEMORY_UTILIZATION` | Compose, `comandos.fish` | `0.90` (Linux) / `0.6` (macOS) | Fracción de memoria reservada para el proceso vLLM (en macOS deja margen en memoria unificada para Ollama nativo). |
| `VLLM_MAX_MODEL_LEN` | Compose, `comandos.fish` | `8192` | Límite de contexto en tokens admitido por vLLM. |
| `VLLM_KV_CACHE_DTYPE` | Compose | `fp8` | Tipo de dato del KV cache. `fp8` ocupa la mitad que `auto` (bf16); usa `auto` para desactivar la cuantización del cache. |
| `VLLM_COMPILATION_CONFIG` | Compose | `{"cudagraph_mode":"FULL_DECODE_ONLY","cudagraph_capture_sizes":[1,2,4]}` | JSON de `--compilation-config`. Con `{"cudagraph_mode":"NONE"}` vLLM se comporta como con el antiguo `--enforce-eager` y libera la VRAM de los CUDA graphs cuando falta memoria. |
| `VLLM_MAX_NUM_SEQS` | Compose | `1` | Concurrencia de secuencias en vLLM (ejecución en serie estricta). |
| `VLLM_MAX_NUM_BATCHED_TOKENS` | Compose | `2048` | Límite de tokens procesados por lote en vLLM. |
| `VLLM_ENFORCE_EAGER_FLAG` | Compose | `--enforce-eager` | `--enforce-eager` (sin torch.compile ni CUDA graphs) o `--no-enforce-eager` (CUDA graphs; perfil sugerido para 8 GB en el README). |
| `HF_TOKEN` | Compose, `comandos.fish` | vacío | Token de Hugging Face para descargar modelos protegidos. |
| `LLM_BRIDGE_NONINTERACTIVE` | `comandos.fish` | vacío | Si vale `1`, omite la solicitud interactiva de `HF_TOKEN`. |
| `HOST` / `PORT` | Gestor | `127.0.0.1` / `3000` | Interfaz y puerto del servidor de desarrollo web. |
| `ALLOWED_HOSTS` | Gestor | vacío | Hostnames extra aceptados por el servidor de desarrollo, separados por coma (por ejemplo, el dominio del túnel Cloudflare). Se leen con `loadEnv` en [build/dev-server-address.ts](../build/dev-server-address.ts) y se suman a `terminal.local` en [vite.config.ts](../vite.config.ts). Defínelo en `.env.local`. |

## 5. Puertos, procesos y archivos de estado

### Asignación de puertos de red

Por seguridad, ningún puerto debe exponerse públicamente de forma directa. El acceso externo debe canalizarse únicamente hacia el gestor web (puerto 3000) mediante Cloudflare Tunnel (`npm run tunnel`) y protegiendo la sesión con `APP_TOKEN`.

| Puerto | Protocolo | Proceso / Servicio | Variable de reemplazo | Propósito |
|--------|-----------|--------------------|-----------------------|-----------|
| `3000` | HTTP | Gestor web Next.js (Vite/workerd) | `PORT` | Interfaces (`/`, `/admin`, `/admin/estudiantes`) y endpoints `/api/session`, `/api/student/*`, `/api/admin/*`, `/api/chat`, `/api/rag/search`, `/api/agents/consulta`. |
| `8000` | HTTP | Inferencia generativa vLLM | Mapeo en [docker-compose.yml](../docker-compose.yml) | Servicio de generación OpenAI-compatible para el chat de prueba y los agentes. |
| `11434`| HTTP | Ollama en CPU (en GPU solo durante `material --gpu`) | Mapeo en [docker-compose.yml](../docker-compose.yml) | Generación de vectores para el módulo documental RAG (`/api/embed`). |
| `8090` | HTTP | Pasarela de agentes (JDK HttpServer) | `SMAE_AGENTS_PORT` | Contrato C1: `GET /health`, `GET /dominio`, `GET/DELETE /estudiantes/{id}/modelo` y `POST /consultas`. |
| `1099` | RMI / JADE| Contenedor principal de JADE | `SMAE_JADE_PORT` | Coordinación interna y paso de mensajes ACL entre agentes. |

### Archivos de estado y procesos

El estado local de los agentes se administra en el directorio `.smae/` (ignorado por git):

- `.smae/agentes.pid`: Contiene el PID del subproceso `mvn exec:java`. Antes de enviar cualquier señal de parada, el script inspecciona `/proc/$pid/cmdline` para verificar que la cadena coincida con `agentes/pom.xml`, impidiendo afectar a procesos ajenos si el sistema operativo recicló el identificador.
- `.smae/agentes.log`: Almacena la salida estándar y de error del proceso Java ejecutado mediante `nohup`.
- `${java.io.tmpdir}/smae-jade/`: Directorio temporal del sistema donde JADE escribe el archivo `APDescription.txt`, manteniéndolo fuera del árbol de trabajo del repositorio.

## 6. Monitorización y salud

### Endpoint `/api/health` del gestor

El gestor web expone `GET /api/health` en el puerto 3000 ([app/api/health/route.ts](../app/api/health/route.ts)). Su código HTTP principal refleja exclusivamente la disponibilidad del motor generativo (200 si vLLM responde, o 503 si falla). Los servicios auxiliares se reportan en campos independientes para permitir degradación graciosa:

```json
{
  "ok": true,
  "provider": "vllm",
  "model": "RedHatAI/Qwen3.5-4B-quantized.w4a16",
  "embedding": { "enabled": true, "available": true },
  "agents": {
    "ok": true,
    "agents": [
      { "name": "orientador", "role": "adaptacion", "ready": true },
      { "name": "modelo-estudiante", "role": "modelo-usuario", "ready": true },
      { "name": "tutor", "role": "dominio", "ready": true }
    ],
    "domain": { "course": "ICI 2241 Programación Avanzada", "concepts": 22 }
  }
}
```

- Si los embeddings fallan (`available: false`), el gestor continúa operando con búsqueda léxica BM25/TF-IDF.
- Si los agentes no responden (`ok: false`), la prueba del modelo de `/admin` (`POST /api/chat`) sigue funcionando, pero el chat del estudiante responde «El asistente no está disponible en este momento.» y el panel «Tu progreso» muestra un aviso.

### Pasarela de agentes: `GET :8090/health`

Implementado en [Entorno.java](../agentes/src/main/java/Entorno.java) (método `salud`) bajo el contrato C1. Devuelve código `200` cuando los tres agentes (`orientador`, `modelo-estudiante` y `tutor`) están registrados y activos en el contenedor JADE. Si alguno aún no completa su inicialización, responde `503` con el mismo cuerpo (`agents` con `ready` por agente y `domain`) y `"ok": false`.

### Diagnóstico y ubicación de registros

- Comandos de comprobación: `./comandos.fish status` (resumen general) y `./comandos.fish agentes-status` (proceso y JSON de salud).
- **Gestor web:** Consola de ejecución de `npm run dev`. `package.json` fija `WRANGLER_LOG_PATH=.wrangler/wrangler.log`, pero [vite.config.ts](../vite.config.ts) define `WRANGLER_WRITE_LOGS=false` cuando no viene en el entorno, así que en desarrollo la consola es la fuente principal.
- **Agentes JADE:** Archivo `.smae/agentes.log` (salida continua) y reportes JUnit en `agentes/target/surefire-reports/`.
- **Inferencia:** `docker compose -p smae logs -f vllm` y `docker compose -p smae logs -f ollama`.

## 7. Resolución de problemas

### 1. El servicio Ollama del host retiene el puerto 11434
- **Síntoma:** Al ejecutar `./comandos.fish vllm`, `ollama` o `embeddings`, la ejecución se interrumpe de inmediato:  
  `Error: otro Ollama (por ejemplo, el servicio del sistema ollama.service) ocupa el puerto 11434.`  
  `Para continuar, detenlo con 'sudo systemctl stop ollama' o libera el puerto 11434 de otra manera.`
- **Causa:** Un servicio de Ollama instalado en el host (`ollama.service` en systemd) retiene el socket `127.0.0.1:11434`.
- **Solución:** Detener el servicio del sistema mediante `sudo systemctl stop ollama` antes de ejecutar `./comandos.fish`.

### 2. Contenedores residuales del proyecto previo `llm-bridge`
- **Síntoma:** La consola imprime la siguiente advertencia durante el arranque:  
  `Aviso: hay contenedores del proyecto anterior 'llm-bridge' en ejecución.`  
  `Ocupan los puertos de vLLM y Ollama, y este script no los administra.`  
  `Detenlos con: docker compose -p llm-bridge down`
- **Causa:** Contenedores activos pertenecientes a la versión anterior del repositorio ocupan los puertos 8000 o 11434.
- **Solución:** Ejecutar `docker compose -p llm-bridge down` para desmontar dichos contenedores.

### 3. Agentes no disponibles (código 503)
- **Síntoma:** Peticiones a `/api/agents/consulta` (y a las rutas de administración que consultan el gateway, como `/api/admin/course`) devuelven HTTP 503 con:  
  `{"error": "Los agentes no están disponibles. Inícialos con ./comandos.fish agentes."}`  
  O en `/api/health`, el campo `agents` reporta `"El gateway de agentes no responde."` o `"Los agentes aún no están listos."`.  
  Otras formas del mismo problema: el chat del estudiante responde «El asistente no está disponible en este momento.», y subir un PDF (desde `/admin/estudiantes` o con `./comandos.fish material`) falla con `503` «No fue posible validar la parte del curso: los agentes no están disponibles.».
- **Causa:** Los agentes no se iniciaron (`npm run dev` no los inicia), el subproceso de Java terminó de forma inesperada o la pasarela HTTP no puede enlazar el puerto 8090.
- **Solución:** Ejecutar `./comandos.fish agentes` y confirmar con `./comandos.fish agentes-status`. Si el fallo persiste, inspeccionar las últimas líneas de `.smae/agentes.log`.

### 4. Tiempo de consulta agotado (código 504)
- **Síntoma:** Una consulta estudiantil tarda demasiado y responde con HTTP 504:  
  `{"error": "Los agentes tardaron demasiado en responder."}` (emitido por el gestor)  
  o `{"error": "Los agentes no respondieron dentro de 120000 ms."}` (emitido por la pasarela Java).
- **Causa:** vLLM experimentó demoras por saturación de VRAM, el cálculo de inferencia fue prolongado, o una consulta previa en la cola FIFO secuencial no ha terminado.
- **Solución:** Comprobar la carga de la GPU con `nvidia-smi` y revisar `docker compose -p smae logs --tail=50 vllm`. Incrementar `SMAE_CONSULTA_TIMEOUT_MS` y `SMAE_AGENTS_TIMEOUT_MS` en `.env.local` si se requiere mayor margen.

### 5. RAG no devuelve contexto o clave incorrecta (`ragUsed: false`)
- **Síntoma:** La respuesta de tutoría indica `ragUsed: false`, `sources` está vacía ("sin RAG"), y la traza interna reporta:  
  `Sin RAG: el gestor respondió HTTP 401 (...)`  
  o `Sin RAG: la búsqueda no devolvió contexto (espacio de trabajo sin documentos o sin coincidencias).`
- **Causa:** El gestor tiene configurado `APP_TOKEN`, pero los agentes no recibieron el valor en `SMAE_APP_TOKEN`; o el curso no tiene PDF cargados (o la consulta de prueba envió `documentIds: []`), o no hubo coincidencias léxicas ni candidatos semánticos sobre el umbral `RAG_MIN_SEMANTIC_SCORE=0.2`.
- **Solución:** Reiniciar los agentes (`./comandos.fish agentes-stop && ./comandos.fish agentes`) para que lean el `APP_TOKEN` actualizado desde `.env.local`. Verificar en `/admin/estudiantes` («Contenidos del curso») que la unidad tenga PDF cargados, o cargarlos con `./comandos.fish material`.

### 6. vLLM lento en arrancar o modelo base no servido
- **Síntoma:**  
  - En el arranque: `./comandos.fish vllm` finaliza con `Timeout esperando vllm (900 segundos).` o `vllm terminó antes de responder en http://127.0.0.1:8000/health`.  
  - En peticiones: HTTP 409 con `El gateway espera el modelo base '...', pero vLLM sirve: ... Reinicia o sincroniza el modelo antes de continuar.` o `El modelo '...' está permitido por el gateway pero no está cargado actualmente en vLLM.`, o HTTP 502 con `No fue posible consultar los modelos cargados en vLLM.`.
- **Causa:** La descarga de pesos desde Hugging Face tardó más de 15 minutos, la VRAM configurada fue insuficiente, o el modelo especificado en `LLM_MODEL` dentro de `.env.local` difiere del modelo con el que arrancó el contenedor.
- **Solución:** Revisar el registro con `docker compose -p smae logs -f vllm`. Ejecutar `./comandos.fish vllm <modelo>` para sincronizar automáticamente `LLM_MODEL` en `.env.local` y reiniciar el gestor web (`npm run dev`).

### 7. PDF sin texto seleccionable
- **Síntoma:** Al subir un archivo PDF a la biblioteca, la API rechaza el documento con el error:  
  `No se encontró texto seleccionable. Los PDF escaneados requieren OCR.`  
  O si excede los límites: `El PDF supera el límite de 10 MB.` o `El PDF supera el límite de 100 páginas.`.
- **Causa:** El archivo cargado corresponde a imágenes escaneadas sin capa de texto incrustada (menos de 20 caracteres extraíbles según [lib/documents/pdf.ts](../lib/documents/pdf.ts)).
- **Solución:** Procesar el documento mediante software OCR externo antes de cargarlo, o emplear documentos PDF con texto digital seleccionable.

### 8. Conflicto en el puerto de JADE (1099)
- **Síntoma:** `./comandos.fish agentes` termina con error y en `.smae/agentes.log` se registra:  
  `[Entorno] No se pudo iniciar SMAE: No se pudo crear el contenedor principal de JADE en el puerto 1099`
- **Causa:** El puerto 1099 está ocupado por una instancia previa de JADE que no finalizó limpiamente o por otro servicio RMI en ejecución.
- **Solución:** Localizar el proceso con `ss -tulpn | grep 1099` o `lsof -i :1099` y terminarlo con `kill -9 <PID>`. Alternativamente, definir `SMAE_JADE_PORT=1199` en `.env.local` y reiniciar con `./comandos.fish agentes`.

### 9. El panel de administración rechaza la clave recién cambiada
- **Síntoma:** Después de cambiar `APP_TOKEN` en `.env.local`, `/admin` o `/admin/estudiantes` vuelven a pedir la clave e ignoran la nueva; las rutas responden `401` con `{"error": "Se requiere una clave de acceso."}`.
- **Causa:** El servidor de desarrollo lee `.env.local` solo al iniciar, así que sigue comparando con la clave anterior. Además, el navegador guarda la clave que se ingresó en el diálogo (`llm-bridge.app-token` en el almacenamiento local, ver [hooks/use-admin-token.ts](../hooks/use-admin-token.ts)).
- **Solución:** Reiniciar `npm run dev` e ingresar la clave nueva en el diálogo. Reiniciar también los agentes (`./comandos.fish agentes-stop && ./comandos.fish agentes`), porque reciben la clave como `SMAE_APP_TOKEN` al iniciar y sin ella el tutor responde sin RAG (problema 5).

### 10. `413` al subir un PDF del curso
- **Síntoma:** La carga de un PDF responde HTTP 413.
- **Causa:** Hay dos límites. El de la ruta responde «El PDF supera el límite de 10 MB.» cuando el archivo excede `RAG_MAX_PDF_BYTES`. El de vinext rechaza cualquier POST multipart sin id de acción que supere `experimental.serverActions.bodySizeLimit`; con su valor por defecto de 1 MB fallaban los PDF de más de 1 MB.
- **Solución:** [next.config.ts](../next.config.ts) ya fija `bodySizeLimit: "12mb"`. Si el error reaparece, confirmar que ese valor siga presente y que supere `RAG_MAX_PDF_BYTES` más el encabezado multipart; si se sube `RAG_MAX_PDF_BYTES` por encima de unos 12 MB, subir también `bodySizeLimit` y reiniciar el gestor.

## 8. Cargar el material del curso

El dominio por defecto corresponde a **ICI 2241 Programación Avanzada** (`dominio/programacion-avanzada-ici2241.json`). El material oficial se guarda ordenado por unidad en `material-curso/<unidad>/`, donde el nombre de cada carpeta es el `partId` de la unidad. Esa carpeta está en `.gitignore` porque los PDF son material con derechos de autor y el repositorio es público: nunca se versionan.

Con el gestor (`npm run dev`) y los agentes (`./comandos.fish agentes`) en marcha, carga todo el material con:

```bash
./comandos.fish material         # indexa con Ollama en CPU
./comandos.fish material --gpu   # pausa vLLM, indexa con Ollama en GPU y restaura al terminar
```

`./comandos.fish material` ejecuta `node scripts/load-course-material.mjs` después de exportar `APP_TOKEN` desde `.env.local`. `npm run material:load` ejecuta el mismo script, pero no lee `.env.local`: si el gestor tiene clave, `APP_TOKEN` debe venir en el entorno.

### Modo acelerado en GPU (`--gpu`)

En el perfil estándar, `ollama` se ejecuta en CPU para reservar los 8 GB de VRAM a `vllm`, por lo que indexar los 16 PDF del curso es lento. Con `./comandos.fish material --gpu` el script (`load_material_gpu` en [comandos.fish](../comandos.fish)) acelera esa carga inicial ejecutando en orden:

1. Comprueba que el gestor responda (`GET /api/config`) antes de tocar ningún contenedor; si no está accesible, termina de inmediato indicando que se inicie con `npm run dev`.
2. Registra si el contenedor `vllm` está en ejecución y, de estarlo, lo pausa con `docker compose stop vllm` (nunca lo recrea ni ejecuta `down`, conservando intacto su entorno original). Después comprueba con `nvidia-smi` que haya al menos ~4 GB (`4096 MiB`) de VRAM libre; si otro proceso ocupa la GPU, cancela la operación, restaura el estado previo e informa el motivo.
3. Recrea `ollama` con acceso a la GPU añadiendo [docker-compose.ollama-gpu.yml](../docker-compose.ollama-gpu.yml), espera su estado saludable, verifica el modelo de embeddings y confirma con `ollama ps` que realmente se ejecute en la GPU (si quedara en CPU, falla de forma explícita en lugar de continuar en CPU).
4. Ejecuta el mismo cargador idempotente que `./comandos.fish material`.
5. **Restauración garantizada:** incluso si falla una subida o se interrumpe con `Ctrl + C`, vuelve a recrear `ollama` solo con [docker-compose.yml](../docker-compose.yml) (en CPU) esperando su healthcheck, vuelve a iniciar con `start` el contenedor `vllm` si estaba activo antes esperando `/health`, e imprime la duración de la carga.

- **Disponibilidad del chat:** mientras `./comandos.fish material --gpu` está en curso, el chat estudiantil y las pruebas generativas de `/admin` no están disponibles porque `vllm` permanece detenido para ceder la VRAM a `ollama`.
- **Compatibilidad de vectores:** los embeddings calculados en GPU son compatibles con las consultas posteriores en CPU, ya que ambos modos ejecutan exactamente el mismo modelo (`qwen3-embedding:4b`).

El comando envía cada PDF a `POST /api/admin/documents` con el `partId` de su carpeta, de modo que el tutor solo recupera de la unidad que corresponde al concepto consultado. Funciona así:

- **Idempotente:** antes de subir consulta `GET /api/admin/documents` y omite los archivos ya almacenados con el mismo nombre y `partId`. Se puede ejecutar de nuevo sin duplicar nada.
- **Reindexado:** si un documento quedó almacenado sin embeddings (por ejemplo, porque el proveedor tardó más que `EMBEDDING_TIMEOUT_MS` en un lote), el comando lo elimina con `DELETE /api/admin/documents/<id>` y lo sube de nuevo, e informa `reindexado: <unidad>/<archivo>`. Los documentos que ya tienen embeddings se siguen omitiendo. Si el gestor tiene `EMBEDDING_ENABLED=false`, los documentos sin embeddings se informan y se omiten, para no reindexar en vano. `GET /api/admin/documents` expone `embeddingModel` (nulo si no hay embeddings) y `embeddingsEnabled`.
- **Tiempo límite por lote:** `EMBEDDING_TIMEOUT_MS` se aplica a cada lote de `EMBEDDING_BATCH_SIZE` fragmentos y no al PDF completo, de modo que un PDF largo puede tardar más que ese valor en total sin perder los embeddings.
- **Informe por archivo:** muestra `cargado`, `omitido` o `fallido` (con el mensaje del servidor) y un resumen final. Termina con código distinto de cero si alguna carga falla.
- **Solo unidades:** únicamente se cargan las carpetas que son partes del curso (se consultan en `/api/admin/course`; si no están disponibles, se acepta el patrón `unidad-N` y el servidor valida). Las demás carpetas se informan como omitidas.
- **Autenticación:** `comandos.fish` toma `APP_TOKEN` de `.env.local` (o del entorno) y lo envía como `Authorization: Bearer`; nunca lo imprime. Si el gestor responde 401 o 403, revisa `APP_TOKEN` en `.env.local`.
- **Gestor inaccesible:** si no hay respuesta, el comando indica «No se pudo conectar con el gestor» y termina con error; inicia el gestor con `npm run dev`.
- **Agentes detenidos:** el gestor valida el `partId` de cada PDF contra `GET /dominio`; sin agentes cada carga falla con `503` (problema 3 de la sección 7).
- **Variables opcionales:** `SMAE_MANAGER_URL` (por defecto `http://127.0.0.1:3000`) y `SMAE_MATERIAL_DIR` (por defecto `material-curso`), leídas del entorno de la shell.

También es posible subir un PDF suelto desde la vista de administración `/admin/estudiantes` («Contenidos del curso»).

| Carpeta (`partId`) | Archivos PDF |
|---|---|
| `unidad-1` — Unidad 1: Introducción | `01 Java-Intro y Aplicacion Simple (40).pptx.pdf` |
| `unidad-2` — Unidad 2: Clases | `02 Java-Arreglos y Lector (47).pptx.pdf`<br/>`03 Java-Clases (42).pptx.pdf`<br/>`04 Java-SobrecragaYColecciones (25).ppt.pptx.pdf` |
| `unidad-3` — Unidad 3: Relaciones | `05 UML - Clases (32).pptx.pdf`<br/>`06 Java-Herencia (48).pptx.pdf`<br/>`07 UML - Herencia (7).pptx.pdf`<br/>`08 Java-Excepciones (27).pptx.pdf`<br/>`09 Java-Clases Abstractas e Interfaces (20).pdf` |
| `unidad-4` — Unidad 4: Interfaces gráficas | `Ventanas en swing y MVC.pdf` |
| `unidad-5` — Unidad 5: Principios de diseño OO | `10 POO-Encapsulación(16).pptx (1).pdf`<br/>`11 POO-Principios (38).pptx.pdf` |
| `unidad-6` — Unidad 6: Patrones de diseño | `GRASP V_FINAL.pdf`<br/>`Ventanas en swing y MVC.pdf`<br/>`12 POO DesignPatterns I .pdf`<br/>`12_POO_DesignPatterns_2026.pdf` |
| `informacion-curso` | Programa, planificación, bases de proyectos e introducción del curso. **No se carga**. |

- **Capacidad del espacio del curso:** todas las cargas entran al único espacio `smae-curso-principal` y el conjunto completo requiere **16 ranuras** (15 PDF distintos, con `Ventanas en swing y MVC.pdf` cargado dos veces). Por eso `RAG_MAX_DOCUMENTS` tiene valor por defecto **30** (máximo **50**); si lo defines en `.env.local`, asegúrate de que sea al menos `16`.
- **Archivo compartido entre unidades:** `Ventanas en swing y MVC.pdf` cubre ventanas y eventos en Swing (pp. 1–15, 19–20, 22–23) y el patrón MVC (pp. 16–24), por lo que existe una copia en `unidad-4` y otra en `unidad-6`. El cargador la sube en ambas unidades porque la idempotencia distingue por nombre y `partId`.
- **Archivos administrativos:** `informacion-curso/` no corresponde a ninguna unidad teórica, por lo que el cargador la omite.
- **Temas dejados fuera por ahora:** los siguientes temas del programa o planificación no cuentan con PDF y quedaron excluidos del dominio hasta contar con material: Ley de Demeter, LibGDX, persistencia (`SIA-11`), Git/GitHub, patrones estructurales GoF y los capítulos 2 y 18 de Joyanes.

## 9. Pruebas e integración continua

### Verificación local

El proyecto cuenta con dos suites de pruebas independientes para el gestor y los agentes:

```bash
# Verificación del gestor web (TypeScript y Node.js)
npm run lint         # Inspección de estilo con ESLint
npm run typecheck    # Verificación de tipos estáticos con tsc
npm run build        # Compilación de producción con verificación de artefactos
npm run test:node    # Suite de pruebas unitarias e integración en Node.js
npm run verify       # Ejecuta en secuencia: lint, typecheck y test (build + test:node)

# Verificación de los agentes JADE (Java)
mvn -f agentes/pom.xml test  # Pruebas unitarias y end-to-end con JUnit 5
```

### Alcance de la integración continua (CI)

Definido en [.github/workflows/ci.yml](../.github/workflows/ci.yml): se ejecuta en cada `push` hacia `main` y en todos los `pull_request` sobre `ubuntu-latest` con Node.js 26 (`actions/setup-node@v7`), ejecutando `npm ci` y `npm run verify`.

> [!IMPORTANT]
> **Ejecución de pruebas de Maven en CI:**
> El flujo de trabajo en [.github/workflows/ci.yml](../.github/workflows/ci.yml) ejecuta **únicamente** la verificación del gestor en Node.js (`npm run verify`). Actualmente **no** instala un JDK ni ejecuta `mvn -f agentes/pom.xml test`. Por consiguiente, la verificación de los agentes JADE debe ejecutarse y comprobarse obligatoriamente en el entorno local antes de proponer cambios al repositorio.

## 10. Operación en macOS (Apple Silicon por SSH)

En equipos macOS con Apple Silicon, [comandos.fish](../comandos.fish) activa automáticamente el modo Darwin cuando `uname` devuelve `Darwin`. Mantiene exactamente la misma arquitectura que en Linux (`LLM_PROVIDER=vllm` en `http://127.0.0.1:8000` para generación y Ollama en `http://127.0.0.1:11434` para embeddings), pero ejecuta ambos servicios de forma nativa con Metal en lugar de Docker Compose, sin invocar `docker`, `nvidia-smi`, `systemctl`, `ss` ni leer `/proc`.

### Instalación de dependencias con Homebrew

```bash
brew install node openjdk@25 maven ollama fish tmux
brew tap vllm-project/vllm-metal https://github.com/vllm-project/vllm-metal
brew install vllm-project/vllm-metal/vllm-metal
```

`openjdk@25` es *keg-only* en Homebrew: si `JAVA_HOME` no está definida, `./comandos.fish agentes` la exporta automáticamente desde `brew --prefix openjdk@25` y antepone su directorio `bin` al `PATH`.

### Conexión por SSH y ejecución dentro de `tmux`

- **Desde el terminal kitty:** conéctate con `kitten ssh <usuario>@<ip>` o con `TERM=xterm-256color ssh <usuario>@<ip>`, ya que macOS no incluye por defecto la entrada `terminfo` de kitty.
- **Sesión persistente:** ejecuta los servicios dentro de `tmux` (`tmux new -s smae`, desconectar con `Ctrl-b d`, reconectar con `tmux attach -t smae`) para que el gestor web y las sesiones operativas no se detengan al cerrar la conexión SSH.

### Modelos MLX y parámetros de memoria

El formato `compressed-tensors` (`RedHatAI/Qwen3.5-4B-quantized.w4a16`) usado en Linux no está documentado para `vllm-metal`, por lo que en macOS se utilizan conversiones en formato MLX:

- **`mlx-community/Qwen3.5-9B-MLX-4bit`:** modelo por defecto en macOS.
- **`mlx-community/Qwen3.5-4B-MLX-4bit`:** alternativa más liviana para comparar latencia o reducir consumo de memoria (`./comandos.fish vllm mlx-community/Qwen3.5-4B-MLX-4bit`, o mediante `VLLM_MODEL` / `LLM_MODEL`).

Variables específicas de ajuste para `vllm-metal`:

- `LLM_MODEL`: en macOS es la variable de entorno al momento de ejecutar `./comandos.fish vllm`. El valor que ya esté en `.env.local` no se lee en ese comando y se sobrescribe con el modelo que realmente se inició.
- Servidor: `./comandos.fish vllm` inicia `vllm serve` con `--default-chat-template-kwargs '{"enable_thinking":false}'` (igual que Linux), de modo que Qwen3.5 no emite razonamiento oculto.
- `VLLM_GPU_MEMORY_UTILIZATION`: valor por defecto `0.6` en macOS. `vllm-metal` dimensiona pesos y KV cache sobre el *working set* de Metal asumiendo uso exclusivo, mientras que Ollama nativo comparte la misma memoria unificada para los embeddings; `0.6` reserva margen operativo para ambos servicios y el sistema.
- `VLLM_MAX_MODEL_LEN`: valor por defecto `8192`. Las banderas exclusivas de CUDA (`--kv-cache-dtype fp8` y `--compilation-config`) se omiten en macOS.
- `VLLM_METAL_MULTIMODAL_MODE`: `./comandos.fish vllm` exporta `text-only` por defecto si no viene definida en el entorno, ya que SMAE es solo texto y el soporte multimodal de Qwen3.5 en `vllm-metal` es experimental.

### Secuencia de arranque, carga de material y parada

Dentro de `tmux`, desde la raíz del repositorio (con `.env.local` creado desde `.env.example` y `npm ci` ejecutado):

```bash
./comandos.fish vllm       # inicia o reutiliza Ollama nativo (ollama serve) + vllm-metal en segundo plano y sincroniza LLM_MODEL
./comandos.fish agentes    # compila e inicia los agentes JADE en segundo plano
npm run dev                # inicia el gestor web en http://127.0.0.1:3000
./comandos.fish material   # sube los PDF de material-curso/<unidad>/ (copiados aparte por scp/rsync, nunca por git)
```

- `comandos.fish` (`vllm` y `embeddings`) inicia `ollama serve` directamente en segundo plano (PID en `.smae/ollama.pid` y registro en `.smae/ollama.log`) sin invocar `brew services`, por lo que todo el flujo funciona dentro de `tmux` por SSH (donde `brew services` rechaza ejecutarse).
- Si Ollama ya responde en `http://127.0.0.1:11434/api/tags` (por ejemplo, porque se inició fuera de `tmux` con `brew services start ollama`), el script reutiliza esa instancia sin escribir `.smae/ollama.pid`, y `./comandos.fish stop` (o `down`) la deja en ejecución indicando cómo detenerla fuera de `tmux`.
- El proceso nativo de `vllm-metal` registra su PID en `.smae/vllm.pid` y su salida en `.smae/vllm.log`. Si `npm run dev` ya estaba en ejecución antes de cambiar `LLM_MODEL`, reinícialo para que relea `.env.local`.
- `./comandos.fish material --gpu` informa que el modo `--gpu` no aplica en macOS (Ollama nativo ya acelera con Metal) y ejecuta la carga normal.
- `./comandos.fish ollama` finaliza con error indicando que en macOS la generación usa `./comandos.fish vllm`.
- `./comandos.fish status` comprueba la salud de `vllm-metal`, de Ollama nativo (distinguiendo si es administrado por SMAE con su PID o externo) y de los agentes.
- `./comandos.fish stop` y `./comandos.fish down` detienen los agentes, terminan `vllm-metal` usando `.smae/vllm.pid` y detienen únicamente el `ollama serve` iniciado por SMAE mediante `.smae/ollama.pid` (conservando los modelos descargados y dejando activo cualquier Ollama externo).

### Ver la interfaz web desde el portátil

No expongas el puerto `3000` directamente. Abre un túnel SSH local desde tu portátil hacia el equipo macOS:

```bash
ssh -L 3000:127.0.0.1:3000 <usuario>@<ip>
```

Con el túnel activo, abre `http://127.0.0.1:3000` (interfaz estudiantil) o `http://127.0.0.1:3000/admin` en tu navegador local.

## 11. Referencias

- **Control y ejecución:** [comandos.fish](../comandos.fish), [docker-compose.yml](../docker-compose.yml), [build/dev-server-address.ts](../build/dev-server-address.ts), [package.json](../package.json) y [.github/workflows/ci.yml](../.github/workflows/ci.yml).
- **Módulo de agentes Java:** [agentes/pom.xml](../agentes/pom.xml), [Entorno.java](../agentes/src/main/java/Entorno.java), [RagClient.java](../agentes/src/main/java/Agentes/RagClient.java), [TutoriaServer.java](../agentes/src/main/java/Comportamientos/TutoriaServer.java) y [agentes/README.md](../agentes/README.md).
- **Gestor web y APIs:** [app/api/health/route.ts](../app/api/health/route.ts), [app/api/admin/documents/route.ts](../app/api/admin/documents/route.ts), [lib/agents/client.ts](../lib/agents/client.ts), [lib/llm/runtime.ts](../lib/llm/runtime.ts), [lib/documents/pdf.ts](../lib/documents/pdf.ts), [lib/embeddings/index.ts](../lib/embeddings/index.ts), [next.config.ts](../next.config.ts), [docs/KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md) y [README.md](../README.md).
- **Carga de material:** [scripts/load-course-material.mjs](../scripts/load-course-material.mjs) y [docker-compose.ollama-gpu.yml](../docker-compose.ollama-gpu.yml).
- **Pila y estrategias:** [arquitectura/stack.md](arquitectura/stack.md) y [arquitectura/estrategias.md](arquitectura/estrategias.md).
