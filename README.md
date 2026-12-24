# SMAE — Gestor de vLLM y agentes de apoyo estudiantil

SMAE (Sistema Multi-Agente de apoyo Estudiantil) ayuda a estudiantes a resolver dudas de un curso. Tres agentes JADE identifican el concepto de cada pregunta, revisan el progreso del estudiante y le recomiendan qué estudiar, siguiendo la arquitectura AHA! de De Bra y Calvi. Un gestor web local sirve el LLM con vLLM, indexa los PDF del curso (RAG) y ofrece la interfaz.

Todo corre en el computador del usuario: el navegador solo habla con el gestor, y el gestor mantiene las URLs y las claves de vLLM, Ollama y los agentes fuera del cliente.

| Pieza | Tecnología | Puerto (loopback) |
|-------|------------|-------------------|
| Gestor web y API | Next.js sobre vinext/Vite | `3000` |
| Generación | vLLM con `RedHatAI/Qwen3.5-4B-quantized.w4a16` | `8000` |
| Embeddings | Ollama en CPU con `qwen3-embedding:4b` | `11434` |
| Agentes | JADE + gateway HTTP del JDK (`agentes/`) | `8090` (JADE en `1099`) |

Las limitaciones aceptadas y las decisiones deliberadamente diferidas están en [`docs/KNOWN_LIMITATIONS.md`](docs/KNOWN_LIMITATIONS.md).

La documentación completa (arquitecturas AHA y BDIS + MAPE-K, dominios del código y operación) está en [`docs/README.md`](docs/README.md). La pila tecnológica se resume en [`docs/arquitectura/stack.md`](docs/arquitectura/stack.md) y las estrategias del sistema (RAG/CAG, identificación de conceptos, regla AHA!, tiempos límite) en [`docs/arquitectura/estrategias.md`](docs/arquitectura/estrategias.md).

## Inicio rápido

Requisitos en Linux: Node.js `>=22.13.0`, Docker con NVIDIA Container Toolkit, un JDK y Maven (`java`, `mvn`) para los agentes, `fish`, `curl`, `flock` y GNU `timeout`. Para ejecutar el mismo stack de forma nativa en macOS (Apple Silicon con `vllm-metal` y Ollama nativo por SSH), sigue la guía dedicada en [`docs/operacion.md`](docs/operacion.md#10-operación-en-macos-apple-silicon-por-ssh).

```bash
cp .env.example .env.local
npm ci
./comandos.fish vllm       # Ollama (embeddings) + vLLM; sincroniza LLM_MODEL en .env.local
npm run dev                # gestor en http://127.0.0.1:3000
./comandos.fish agentes    # compila e inicia los agentes; espera GET /health
./comandos.fish material   # carga los PDF de material-curso/<unidad>/ (carpeta ignorada por git); idempotente
```

`./comandos.fish material` necesita el gestor y los agentes en marcha: el gestor valida la unidad de cada PDF contra `GET /dominio` de los agentes. Para acelerar la carga inicial calculando los embeddings en la GPU, usa `./comandos.fish material --gpu`: detiene vLLM temporalmente, exige al menos 4096 MiB de VRAM libre (`nvidia-smi`) y al terminar, o ante un error o `Ctrl + C`, devuelve Ollama a CPU y vuelve a iniciar vLLM si estaba activo. El detalle está en [`docs/operacion.md`](docs/operacion.md) (sección 8).

> [!NOTE]
> **Conflicto de puerto en Ollama (puerto 11434):**
> En Linux, si el sistema host ya ejecuta un servicio Ollama (por ejemplo, el servicio systemd `ollama.service`), este mantiene ocupado `127.0.0.1:11434`, impidiendo que el contenedor Ollama de Docker Compose pueda enlazar el puerto. `./comandos.fish` (`vllm`, `ollama` y `embeddings`) detecta esta colisión y se detiene con error; detén el servicio host con `sudo systemctl stop ollama` o libera el puerto 11434 antes de ejecutar `./comandos.fish`. En macOS, en cambio, el script lanza `ollama serve` directamente en segundo plano (por lo que funciona dentro de `tmux` por SSH sin depender de `brew services`), y si ya responde una instancia externa en `127.0.0.1:11434` (por ejemplo, iniciada fuera de `tmux` con `brew services start ollama`), la reutiliza y la deja en ejecución al ejecutar `./comandos.fish stop`.

Abre `http://127.0.0.1:3000` para ingresar al chat estudiantil iniciando sesión con un RUT de prueba (por ejemplo `11.111.111-1`), o abre `http://127.0.0.1:3000/admin` y `http://127.0.0.1:3000/admin/estudiantes` para administrar el modelo, los agentes, los estudiantes y los PDF de cada parte del curso.

Para comprobar que todo responde:

```fish
./comandos.fish status          # contenedores, endpoints y agentes
./comandos.fish agentes-status  # PID de los agentes y cuerpo de GET /health
```

## Arquitectura

```text
Navegador
   │
   ├── / (estudiante, cookie smae_session)
   │     ├── /api/session
   │     ├── /api/student/consulta ───────────► Gateway de agentes :8090 (C1)
   │     └── /api/student/progress ───────────► GET /dominio + /estudiantes/{rut}/modelo
   │
   └── /admin y /admin/estudiantes (administración, Bearer APP_TOKEN)
         ├── /api/chat ───────────────────────► vLLM :8000
         ├── /api/agents/consulta ────────────► POST :8090/consultas (C3 → C1)
         ├── /api/admin/students, /course, /knowledge
         └── /api/admin/documents ────────────► Ollama :11434 (embeddings)
                                                  ▲
   tutor (JADE) ──► POST /api/rag/search (C2) ────┘
```

Cada agente corresponde a un modelo de AHA! y conserva la estructura de creencias BDIS y el ciclo MAPE-K (monitorear, analizar, planificar, ejecutar):

| Agente | Modelo AHA! | Qué hace |
|--------|-------------|----------|
| `orientador` | Motor de adaptación | Recibe la consulta, coordina a los otros dos, clasifica cada concepto (`bueno`, `neutral`, `malo`) y decide la recomendación. |
| `modelo-estudiante` | Modelo de usuario | Guarda por estudiante qué conceptos conoce y cuáles estudió, y registra cada estudio o duda. |
| `tutor` | Modelo de dominio + RAG | Identifica el concepto y su parte del curso, recupera fragmentos de los PDF con `/api/rag/search` y redacta la respuesta adaptada. |

El detalle del mapeo AHA!, del dominio del curso y de las creencias BDIS está en [`agentes/README.md`](agentes/README.md).

## Interfaces web (GUIs)

La aplicación se divide en tres interfaces con paleta blanca y azul. El detalle de pantallas, componentes y navegación se documenta en [`docs/interfaz.md`](docs/interfaz.md):

| Ruta | Audiencia | Autenticación | Qué ofrece |
|------|-----------|---------------|------------|
| `/` | Estudiante | Sesión por RUT (cookie `HttpOnly` `smae_session`) y PIN opcional | Chat de estudio con historial persistente, memoria conversacional, formato Markdown, respuesta adaptada, fuentes documentales desplegables, siguiente tema recomendado y panel «Tu progreso» por parte del curso (`Recomendado`, `Estudiado`, `Bloqueado`). No incluye chat libre ni expone nombres de agentes, acciones internas ni trazas MAPE-K. |
| `/admin` | Administración técnica | `APP_TOKEN` (`Authorization: Bearer`) | Estado de vLLM, embeddings, gateway de agentes y estructura del curso; comandos operativos (`./comandos.fish …`); cuadro para probar el modelo (`/api/chat`) y cuadro para probar consultas a los agentes (`/api/agents/consulta`) con su traza MAPE-K completa. |
| `/admin/estudiantes` | Administración académica | `APP_TOKEN` (`Authorization: Bearer`) | Gestión de estudiantes (listar, crear, importar CSV, editar, asignar o quitar PIN, activar/desactivar y eliminar), consulta y reinicio del progreso por parte, carga y eliminación de PDF asignados a partes del curso (`smae-curso-principal`) y selector de estrategia documental (`rag` o `cag`). |

Estudiantes de prueba precargados cuando la tabla `students` está vacía:
- `11.111.111-1` — Estudiante Demo (activo)
- `20.456.789-1` — Camila Rojas Soto (activo)
- `19.876.543-0` — Matías González Pérez (activo)
- `21.345.678-4` — Valentina Muñoz Díaz (activo)
- `18.765.432-7` — Benjamín Silva Torres (activo)
- `22.333.444-K` — Inactivo Prueba (`active: false`)

> [!WARNING]
> **El RUT por sí solo es una credencial débil:**
> Los números de RUT no son secretos. Este esquema de inicio de sesión solo con RUT está diseñado para pruebas y entornos controlados de laboratorio. Antes de exponer el sistema a una red abierta o entorno productivo, debe complementarse con una contraseña, código temporal (OTP) o proveedor de identidad institucional.

## Endpoints de integración

| Contrato / Grupo | Endpoint | Resumen |
|------------------|----------|---------|
| C1 | `GET :8090/health` (agentes) | `200` con los tres agentes y el dominio; `503` mientras alguno no está registrado. |
| C1 | `GET :8090/dominio` (agentes) | `200` con `{course, parts: [{id, name, concepts: [{id, name}]}]}`. |
| C1 | `GET :8090/estudiantes/{studentId}/modelo` (agentes) | `200` con el modelo AHA del estudiante (`concepts` con `partId`, `known`, `visited`, `log`); `400` si el id no es válido, `503` si los agentes no están listos. |
| C1 | `DELETE :8090/estudiantes/{studentId}/modelo` (agentes) | `200` con `{studentId, reset: true}` tras reiniciar el modelo del estudiante de forma serializada en el agente. |
| C1 | `POST :8090/consultas` (agentes) | `{studentId, question, workspaceId, documentIds, history?}` → respuesta, concepto (con `partId`), acción, recomendación, mapa de conceptos (con `partId`), fuentes, `ragUsed`, traza y número de consulta. |
| C2 | `POST /api/rag/search` (gestor) | Requiere `x-workspace-id` y, con `APP_TOKEN`, `Authorization: Bearer`. `{query, partId?, documentIds?}` → `{context, sources, embeddingUsed, truncated, strategy, scope, partId}`. Si `partId` tiene documentos en esa parte, consulta solo esos documentos con la estrategia configurada (`rag` o `cag`, `scope: "part"`); si la parte no tiene documentos o no se envía `partId`, hace fallback a todo el curso con `rag` (`scope: "course"`, o `"none"` si no hay documentos indexados). Un `documentIds` explícito restringe ambas búsquedas. |
| C3 | `POST /api/agents/consulta` (gestor, admin) | Protegido con `APP_TOKEN`. Reenvía a `POST /consultas` y devuelve el `200` íntegro con la traza MAPE-K para pruebas en `/admin`. |
| Sesión | `POST / GET / DELETE /api/session` | Inicio, verificación y cierre de sesión estudiantil mediante cookie `smae_session` firmada con HMAC-SHA-256. Nunca exige `APP_TOKEN`. |
| Estudiante | `POST /api/student/consulta` | Exige sesión estudiantil (y nunca `APP_TOKEN`). Consulta a los agentes con el RUT canónico y el espacio `smae-curso-principal`, y devuelve `{answer, concept, recommendation, sources, progress}` omitiendo trazas, acciones y nombres de agentes. |
| Estudiante | `GET /api/student/progress` | Exige sesión estudiantil. Combina `GET /dominio` y `GET /estudiantes/{rut}/modelo` en `{course, parts, known, total}`. |
| Estudiante | `GET / DELETE /api/student/history` | Exige sesión estudiantil. Devuelve el historial de chat del estudiante (hasta 50 mensajes) o lo limpia (`Nueva conversación`). |
| Admin | `/api/admin/students`, `/api/admin/students/import`, `/api/admin/students/{rut}`, `/api/admin/students/{rut}/progress` | CRUD e importación masiva CSV de estudiantes persistidos en D1 (`lib/storage`) y consulta/reinicio de su progreso en los agentes. Exigen `APP_TOKEN` (una sesión estudiantil no autoriza). |
| Admin | `GET /api/admin/course` | Dominio del curso desde el gateway más el conteo de documentos indexados por parte. |
| Admin | `GET / POST /api/admin/documents`, `DELETE /api/admin/documents/{id}` | Gestión de PDF del curso por parte (`partId` validado contra el dominio del gateway; `503` si los agentes no responden) en `smae-curso-principal`. `GET` devuelve `{documents, embeddingsEnabled}`; cada documento trae `embeddingModel` (`null` si se guardó sin embeddings). |
| Admin | `GET / PUT /api/admin/knowledge` | Lee o cambia la estrategia de conocimiento del curso (`rag` por defecto, o `cag`). |
| Admin | `GET /api/health`, `GET /api/config`, `POST /api/chat` | Salud del sistema, configuración y prueba directa del modelo generativo. Sin autorización, `GET /api/config` solo responde `{"authRequired":true}`. |

## Variables de entorno

Bajo Vite y Cloudflare workerd (`npm run dev`), el servidor de desarrollo del gestor lee `SMAE_AGENTS_URL`, `SMAE_AGENTS_TIMEOUT_MS`, `APP_TOKEN` y `LLM_*` exclusivamente desde `.env.local`, y **no** desde la shell padre. Las lee al iniciar: después de cambiar `.env.local`, reinicia `npm run dev`. Los agentes leen las del proceso que inicia `./comandos.fish agentes`; ese comando exporta desde `.env.local` las variables `SMAE_*` de los agentes, `LLM_BASE_URL` y `LLM_MODEL` cuando no vienen ya definidas en el entorno, y usa `APP_TOKEN` como `SMAE_APP_TOKEN`. Los valores por defecto de esta tabla son los del código; la referencia completa (embeddings, límites RAG, vLLM y el cargador de material) está en [`docs/operacion.md`](docs/operacion.md) (sección 4).

| Variable | La usa | Valor por defecto | Para qué sirve |
|----------|--------|-------------------|----------------|
| `SMAE_AGENTS_URL` | Gestor | `http://127.0.0.1:8090` | URL del gateway de agentes para `/api/agents/consulta` y `/api/health`. |
| `SMAE_AGENTS_TIMEOUT_MS` | Gestor | `130000` | Tiempo máximo de una consulta antes de responder `504`. Es mayor que `SMAE_CONSULTA_TIMEOUT_MS` para que llegue el `504` propio de los agentes. |
| `SMAE_AGENTS_HOST` | Agentes, `comandos.fish` | `127.0.0.1` | Interfaz donde escucha el gateway de agentes. |
| `SMAE_AGENTS_PORT` | Agentes, `comandos.fish` | `8090` | Puerto del gateway de agentes. |
| `SMAE_JADE_PORT` | Agentes | `1099` | Puerto de la plataforma JADE. |
| `SMAE_MANAGER_URL` | Agentes, `./comandos.fish material` | `http://127.0.0.1:3000` | URL del gestor para `/api/rag/search` y para el cargador de material. Cámbiala si el gestor usa otro `PORT`. |
| `SMAE_APP_TOKEN` | Agentes | `APP_TOKEN` de `.env.local` | Clave que el tutor envía al gestor cuando `APP_TOKEN` está configurado. |
| `SMAE_DOMINIO` | Agentes | `dominio/programacion-avanzada-ici2241.json` | Archivo JSON del curso (dominio AHA!). |
| `SMAE_CONSULTA_TIMEOUT_MS` | Agentes | `120000` | Tiempo máximo de una consulta dentro de los agentes antes de responder `504`. |
| `SMAE_MAX_HISTORIAL` | Agentes | `8` | Entradas del historial de interacciones que conserva cada agente en sus creencias. |
| `SMAE_LLM_MAX_TOKENS_RESPUESTA` | Agentes | `512` | Tokens máximos de la respuesta del tutor. |
| `LLM_BASE_URL`, `LLM_MODEL` | Gestor y agentes | `http://127.0.0.1:8000`, `RedHatAI/Qwen3.5-4B-quantized.w4a16` | vLLM y modelo compartidos por el chat y los agentes. |
| `APP_TOKEN` | Gestor | vacío | Clave de administración del gestor (`/api/admin/**`, `/api/chat`, `/api/agents/consulta`, `/api/health`, `/api/rag/search`; las páginas `/admin*` se sirven como HTML y solo sus llamadas a la API exigen la clave). **Vacía, esas rutas solo responden a peticiones locales** (host `127.0.0.1`, `localhost` o `::1`, y `cf-connecting-ip` o `x-forwarded-for`, si vienen, con una dirección de loopback; ver `isLocalRequest` en `lib/http/request.ts`); por el túnel de Cloudflare responden `401`. Defínela igual antes de exponer el gestor. |
| `SMAE_SESSION_SECRET` | Gestor | secreto efímero por proceso (con aviso en consola) | Secreto HMAC-SHA-256 para firmar la cookie `smae_session` de los estudiantes. Define un valor largo y aleatorio en `.env.local`. |
| `SMAE_SESSION_TTL_SECONDS` | Gestor | `28800` (8 h) | Tiempo de vida en segundos de la sesión estudiantil (`Max-Age` y expiración firmada). |
| `ALLOWED_HOSTS` | Gestor (servidor de desarrollo) | vacío | Hostnames extra que acepta `npm run dev`, separados por coma (por ejemplo, el dominio de un túnel Cloudflare). Defínelo en `.env.local`; se suman a `terminal.local`. |

La configuración principal del gestor es:

```dotenv
LLM_PROVIDER=vllm
LLM_BASE_URL=http://127.0.0.1:8000
LLM_MODEL=RedHatAI/Qwen3.5-4B-quantized.w4a16

EMBEDDING_ENABLED=true
EMBEDDING_PROVIDER=ollama
EMBEDDING_BASE_URL=http://127.0.0.1:11434
EMBEDDING_MODEL=qwen3-embedding:4b
```

## Comandos operativos

```fish
./comandos.fish vllm [modelo]
./comandos.fish embeddings [modelo]
./comandos.fish ollama [modelo]
./comandos.fish agentes
./comandos.fish agentes-stop
./comandos.fish agentes-status
./comandos.fish material [--gpu]
./comandos.fish status
./comandos.fish stop
./comandos.fish down
./comandos.fish help
```

| Comando | Comportamiento |
|---------|----------------|
| `vllm` | Inicia Ollama para embeddings, descarga o verifica `qwen3-embedding:4b`, inicia vLLM y espera sus health checks. |
| `agentes` | Compila `agentes/` (`mvn -q -f agentes/pom.xml -DskipTests package`), inicia los agentes en segundo plano con log en `.smae/agentes.log` y PID en `.smae/agentes.pid`, y espera hasta 180 s a `GET /health`. Se niega a iniciar una segunda vez si el PID sigue vivo. |
| `agentes-stop` | Envía `TERM` a los agentes, espera 15 s, fuerza `KILL` si siguen vivos y borra el PID. Nunca detiene un PID reutilizado por otro programa. |
| `agentes-status` | Muestra el PID y el cuerpo de `GET /health`; sale con código 1 si el gateway no responde. |
| `material [--gpu]` | Sube a `POST /api/admin/documents` los PDF de `material-curso/<unidad>/` con su `partId`, omite los ya cargados con el mismo nombre y unidad, y reindexa los que quedaron sin embeddings. Usa `APP_TOKEN` del entorno o de `.env.local` sin imprimirlo. Con `--gpu`, calcula los embeddings con Ollama en la GPU mientras vLLM está detenido. |
| `status` | Muestra los contenedores, sus endpoints y el estado de los agentes. |
| `stop` / `down` | En Linux detienen o eliminan los contenedores de vLLM y Ollama; en macOS detienen los agentes, `vllm-metal` y el `ollama serve` iniciado por SMAE (dejando en ejecución cualquier Ollama externo). `down` conserva los modelos descargados. |

La referencia completa de acciones, efectos y códigos de salida (incluidos `ollama` y `embeddings`) está en [`docs/operacion.md`](docs/operacion.md) (sección 3).

El soporte para Ollama como engine generativo (`./comandos.fish ollama`) se conserva como alternativa, pero el flujo probado y prioritario utiliza vLLM para generación y Ollama para embeddings.

Los contenedores pertenecen al proyecto Compose `smae`. Los volúmenes de modelos conservan sus nombres anteriores (`llm-bridge_hf-cache` y `llm-bridge_ollama-data`), así que los modelos ya descargados se reutilizan. Si siguen en ejecución contenedores del proyecto anterior `llm-bridge`, `vllm`, `ollama`, `embeddings` y `status` lo advierten e indican cómo detenerlos (`docker compose -p llm-bridge down`); el script no los detiene por su cuenta.

## RAG

Al cargar un PDF:

```text
PDF
 ↓
extracción de texto (unpdf)
 ↓
normalización estructural
 ↓
chunks que pueden cruzar páginas
 ↓
embeddings por lote (EMBEDDING_BATCH_SIZE, 16 por defecto)
 ↓
persistencia en D1 (tablas documents y document_chunks)
```

`EMBEDDING_TIMEOUT_MS` (120000 por defecto en `lib/embeddings/config.ts`) se aplica a cada lote y no al PDF completo (`embedTexts` en `lib/embeddings/index.ts`), así que un PDF largo puede tardar más que ese valor en total sin perder sus embeddings.

La normalización conserva saltos de línea y párrafos útiles para listas/tablas simples. Solo recompone palabras partidas por salto de línea en casos acotados, evitando borrar rangos o guiones con significado.

Durante una pregunta RAG se calculan dos rankings:

- señal léxica tipo TF-IDF;
- similitud coseno sobre embeddings.

Los candidatos léxicos positivos y los candidatos semánticos que superan `RAG_MIN_SEMANTIC_SCORE` se acotan antes de combinarse mediante **Reciprocal Rank Fusion (RRF)**. Esto evita mezclar directamente escalas incompatibles y reduce la posibilidad de que similitudes semánticas débiles entren al `topK` únicamente por tener una posición relativa.

Después de la fusión se toman los `topK` configurados y se construye el contexto respetando el presupuesto máximo. La API devuelve únicamente fuentes cuyos chunks realmente entraron al contexto enviado al LLM. Si ningún candidato semántico supera el umbral, el ranking vuelve a ser exclusivamente léxico y `embeddingUsed` se reporta como `false`.

Si el servicio de embeddings falla al subir un PDF, el documento no se rechaza: queda indexado para recuperación léxica, con `embeddingModel: null`, y el fallo semántico se registra en logs. `./comandos.fish material` detecta esos documentos y los vuelve a subir.

El contenido documental se trata como datos. Si un PDF contiene literalmente las etiquetas `<documentos>` o `</documentos>`, el gestor las neutraliza antes de insertar el texto en el `system` prompt para impedir que el documento cierre los delimitadores usados por la aplicación.

### Selección de documentos

La selección es explícita:

- `documentIds` omitido: compatibilidad con clientes antiguos, usa los documentos disponibles;
- `documentIds: []`: no usa ningún documento;
- `documentIds: [id...]`: usa solo los seleccionados.

Las consultas a workspaces inexistentes no crean espacios vacíos. Solo una escritura documental crea un workspace, evitando que lecturas arbitrarias consuman el límite LRU o expulsen bibliotecas activas.

## CAG

CAG mantiene un contexto documental estable en orden de documento y lo reutiliza entre preguntas. Para el curso, la estrategia (`rag` o `cag`) se elige en `/admin/estudiantes` y se aplica a la búsqueda por parte de `/api/rag/search`.

Con vLLM el Compose habilita:

```text
--enable-prefix-caching
```

por lo que el prefijo documental estable puede reutilizarse en inferencias posteriores.

Si el contexto excede `CAG_MAX_CONTEXT_CHARACTERS`, se trunca y la respuesta lo reporta mediante `contextTruncated`. CAG no cambia silenciosamente a RAG.

## PDF y límites

Solo se soportan PDF con texto seleccionable. Los documentos escaneados requieren OCR, que queda como evolución posterior.

Los valores por defecto están en `getDocumentConfig` (`lib/documents/config.ts`) y se pueden cambiar en `.env.local`:

```dotenv
RAG_MAX_PDF_BYTES=10485760
RAG_MAX_PDF_PAGES=100
RAG_MAX_DOCUMENT_CHARACTERS=400000
RAG_MAX_DOCUMENTS=30
RAG_MAX_WORKSPACES=16
RAG_CHUNK_SIZE=1200
RAG_CHUNK_OVERLAP=180
RAG_TOP_K=4
RAG_SEMANTIC_WEIGHT=70
RAG_LEXICAL_WEIGHT=30
RAG_MIN_SEMANTIC_SCORE=0.2
RAG_MAX_CONTEXT_CHARACTERS=7000
CAG_MAX_CONTEXT_CHARACTERS=8000
```

`RAG_MIN_SEMANTIC_SCORE=0.2` corresponde al perfil actual con `qwen3-embedding:4b`. Si se cambia el modelo de embeddings, este umbral debe volver a validarse junto con el resto del índice.

`next.config.ts` fija `experimental.serverActions.bodySizeLimit: "12mb"`. vinext aplica ese límite a todo POST multipart sin id de acción, incluido `POST /api/admin/documents`, y su valor por defecto de 1 MB rechazaba con `413` los PDF del curso de más de 1 MB. Si subes `RAG_MAX_PDF_BYTES` por encima de unos 12 MB, sube también ese límite.

Los documentos, fragmentos (`document_chunks`, una fila por chunk con sus vectores de embedding), estudiantes, sesiones, estrategia RAG/CAG e historial de chat persisten en Cloudflare D1 (binding `DB` en `.openai/hosting.json`, esquema Drizzle en `db/schema.ts` y adaptadores en `lib/storage/`), mientras que la caché de contexto CAG permanece en memoria. Las tablas se crean automáticamente en el primer uso sin pasos manuales; si el binding `DB` no está disponible, el gestor usa el adaptador en memoria y emite una única advertencia.

## Docker

El perfil actual de vLLM está dimensionado para una RTX 5060 Laptop (8 GB de VRAM) con el escritorio en la iGPU y usa, por defecto:

```text
vllm/vllm-openai:v0.29.0
dtype: bfloat16 (W4A16, compressed-tensors)
solo texto: --language-model-only
razonamiento desactivado: --default-chat-template-kwargs '{"enable_thinking":false}'
GPU memory utilization: 0.90
max model len: 8192
kv cache dtype: fp8
max num seqs: 1
max num batched tokens: 2048
cuda graphs: FULL_DECODE_ONLY (tamaños 1, 2 y 4)
prefix caching: activo
```

Ollama se fuerza a CPU en Compose para reservar la GPU al engine generativo. Solo `./comandos.fish material --gpu` lo recrea temporalmente en la GPU con [`docker-compose.ollama-gpu.yml`](docker-compose.ollama-gpu.yml), mientras vLLM está detenido. vLLM atiende una secuencia a la vez, por eso los agentes procesan las consultas en orden, una por una.

### Perfil sugerido para GPUs de 8 GB

Los valores por defecto siguen pensados para la GPU de 6 GB del equipo de investigación. En una GPU de 8 GB (por ejemplo, una RTX 5060 Laptop) se pueden sobrescribir sin tocar el Compose, con un archivo `.env` en la raíz del repositorio (Docker Compose lo lee solo; está ignorado por git):

```dotenv
# Activa torch.compile y CUDA graphs en vez del modo eager.
VLLM_ENFORCE_EAGER_FLAG=--no-enforce-eager
# Prefill de un prompt de hasta max-model-len en un solo paso.
VLLM_MAX_NUM_BATCHED_TOKENS=4096
```

Luego se reinicia vLLM con `./comandos.fish vllm` (el contenedor se recrea con la nueva configuración).

- **CUDA graphs (`--no-enforce-eager`):** con un modelo de 0.8B la generación token a token está limitada por el lanzamiento de kernels más que por el cómputo, y los CUDA graphs eliminan ese costo. Es el ajuste que más debería bajar la latencia por consulta. A cambio, el primer arranque tarda más porque compila y captura los grafos; la caché queda en el volumen `smae_vllm-cache`, así que los arranques siguientes son más rápidos. Los grafos usan algo de VRAM extra (pequeña con `max-num-seqs 1`).
- **`VLLM_MAX_NUM_BATCHED_TOKENS=4096`:** con 2048, un prompt largo (por ejemplo, el contexto CAG completo) se procesa en dos pasos de prefill. Con 4096 entra en uno.
- **`VLLM_MAX_NUM_SEQS`:** subirlo a 2 o 4 no acelera las consultas a los agentes, porque los agentes atienden una consulta a la vez y cada consulta llama al LLM en serie. Solo ayuda si hay solicitudes simultáneas a vLLM, como el chat de prueba de `/admin` mientras los agentes trabajan. Por eso el perfil lo deja en 1.
- **`VLLM_GPU_MEMORY_UTILIZATION`:** 0.70 de 8 GB deja unos 5.3 GiB para vLLM, de sobra para un 0.8B. Solo conviene subirlo si se cambia a un modelo más grande y el escritorio deja VRAM libre.

Para volver al perfil por defecto basta con borrar esas líneas de `.env`.

## Seguridad y exposición pública

No expongas directamente los puertos `8000`, `11434`, `8090` ni `1099`. El gateway de agentes no tiene clave propia y escucha en loopback: el navegador nunca habla con él directamente, solo se llega a él por rutas del gestor que exigen la sesión del estudiante (`/api/student/consulta`, `/api/student/progress`) o `APP_TOKEN` (rutas de administración, `/api/health` y `/api/agents/consulta`).

Para usar Cloudflare Tunnel:

1. configura una clave larga en `.env.local`:

   ```dotenv
   APP_TOKEN=una-clave-larga-y-aleatoria
   ```

2. inicia la aplicación y los agentes (los agentes reciben la misma clave como `SMAE_APP_TOKEN`):

   ```bash
   npm run dev
   ./comandos.fish agentes
   ```

3. abre el túnel hacia el gestor:

   ```bash
   npm run tunnel
   ```

El destino debe ser siempre:

```text
http://127.0.0.1:3000
```

## Verificación

```bash
npm run verify                 # lint, typecheck, build y tests Node del gestor
mvn -q -f agentes/pom.xml test # tests JUnit de los agentes
```

GitHub Actions ejecuta `npm run verify` en cada pull request y en cada push a `main`; no ejecuta las pruebas Maven de los agentes. Las pruebas de `comandos.fish` se omiten si `fish` no está instalado. Las comprobaciones que requieren GPU/CUDA siguen siendo locales: `./comandos.fish vllm` espera los health checks de vLLM y Ollama.

## Estado y limitaciones

[`docs/KNOWN_LIMITATIONS.md`](docs/KNOWN_LIMITATIONS.md) es el registro central de limitaciones aceptadas, errores conocidos pendientes y correcciones recientes del gestor. Entre las limitaciones deliberadas están:

- cambio del modelo de embeddings con un índice ya creado;
- proveedores generativos limitados a vLLM y Ollama;
- configuración ajustada al hardware de investigación;
- persistencia local de un solo proceso;
- presupuesto de contexto basado todavía en caracteres;
- progresión pedagógica: un tema pasa a «conocido» al preguntar por él.
