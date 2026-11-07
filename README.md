# SMAE — Gestor de vLLM y agentes de apoyo estudiantil

SMAE (Sistema Multi-Agente de apoyo Estudiantil) ayuda a estudiantes a resolver dudas de un curso. Tres agentes JADE identifican el concepto de cada pregunta, revisan el progreso del estudiante y le recomiendan qué estudiar, siguiendo la arquitectura AHA! de De Bra y Calvi. Un gestor web local sirve el LLM con vLLM, indexa los PDF del curso (RAG) y ofrece la interfaz.

Todo corre en el computador del usuario: el navegador solo habla con el gestor, y el gestor mantiene las URLs y las claves de vLLM, Ollama y los agentes fuera del cliente.

| Pieza | Tecnología | Puerto (loopback) |
|-------|------------|-------------------|
| Gestor web y API | Next.js sobre vinext/Vite | `3000` |
| Generación | vLLM con `Qwen/Qwen3.5-0.8B` | `8000` |
| Embeddings | Ollama en CPU con `qwen3-embedding:4b` | `11434` |
| Agentes | JADE + gateway HTTP del JDK (`agentes/`) | `8090` (JADE en `1099`) |

Esta versión incluye solo el módulo documental (RAG/CAG) del gestor. Las decisiones deliberadamente diferidas están en [`docs/KNOWN_LIMITATIONS.md`](docs/KNOWN_LIMITATIONS.md).

La documentación completa (arquitecturas AHA y BDIS + MAPE-K, dominios del código y operación) está en [`docs/README.md`](docs/README.md).

## Inicio rápido

Requisitos: Linux, Node.js `>=22.13.0`, Docker con NVIDIA Container Toolkit, un JDK y Maven (`java`, `mvn`) para los agentes, `fish`, `curl`, `flock` y GNU `timeout`.

```bash
cp .env.example .env.local
npm ci
./comandos.fish vllm       # Ollama (embeddings) + vLLM; sincroniza LLM_MODEL en .env.local
npm run dev                # gestor en http://127.0.0.1:3000
./comandos.fish agentes    # compila e inicia los agentes; espera GET /health
```

> [!NOTE]
> **Conflicto de puerto en Ollama (puerto 11434):**
> Si el sistema host ya ejecuta un servicio Ollama (por ejemplo, el servicio systemd `ollama.service`), este mantiene ocupado `127.0.0.1:11434`, impidiendo que el contenedor Ollama de Docker compose pueda enlazar el puerto. `./comandos.fish` (`vllm`, `ollama` y `embeddings`) detecta esta colisión y se detiene con error. La solución consiste en detener el servicio host con `sudo systemctl stop ollama` o liberar el puerto 11434 de otra manera antes de ejecutar `./comandos.fish`.

Abre `http://127.0.0.1:3000`. El modo **Agentes SMAE** viene seleccionado: agrega un PDF del curso, selecciónalo y escribe una pregunta.

Para comprobar que todo responde:

```fish
./comandos.fish status          # contenedores, endpoints y agentes
./comandos.fish agentes-status  # PID de los agentes y cuerpo de GET /health
```

## Arquitectura

```text
Navegador
   │
   ▼
Gestor web :3000
   ├── /api/chat ──────────────────────────────► vLLM :8000      (chat directo)
   ├── /api/documents ── embeddings ───────────► Ollama :11434
   ├── /api/rag/search  ◄─────────────┐                          (C2)
   └── /api/agents/consulta ──► Gateway de agentes :8090         (C3 → C1)
                                      │ O2A, una consulta a la vez
                                      ▼
                                orientador ◄──► modelo-estudiante
                                      ▲
                                      └──► tutor ──► vLLM :8000
                                             └─────► /api/rag/search
```

Cada agente corresponde a un modelo de AHA! y conserva la estructura de creencias BDIS y el ciclo MAPE-K (monitorear, analizar, planificar, ejecutar):

| Agente | Modelo AHA! | Qué hace |
|--------|-------------|----------|
| `orientador` | Motor de adaptación | Recibe la consulta, coordina a los otros dos, clasifica cada concepto (`bueno`, `neutral`, `malo`) y decide la recomendación. |
| `modelo-estudiante` | Modelo de usuario | Guarda por estudiante qué conceptos conoce y cuáles estudió, y registra cada estudio o duda. |
| `tutor` | Modelo de dominio + RAG | Identifica el concepto, recupera fragmentos de los PDF con `/api/rag/search` y redacta la respuesta adaptada. |

El detalle del mapeo AHA!, del dominio del curso y de las creencias BDIS está en [`agentes/README.md`](agentes/README.md).

## Modos de la interfaz

| Modo | Qué envía | Qué muestra |
|------|-----------|-------------|
| **Agentes SMAE** (por defecto) | La pregunta, el identificador de estudiante y los PDF seleccionados a `/api/agents/consulta` | La respuesta, la acción y la recomendación, el mapa de conceptos con los colores AHA! (azul: recomendado; morado: ya estudiado; negro: aún no recomendado, con sus prerrequisitos), las fuentes y la traza MAPE-K por agente |
| **Chat directo** | La conversación a `/api/chat`, sin agentes, con RAG, CAG o sin documentos | La respuesta del modelo, las fuentes y las métricas de inferencia |

El identificador de estudiante se guarda en el navegador (`localStorage`) y se genera uno por defecto. Los agentes guardan el modelo de usuario con ese identificador. La cabecera muestra el estado de los agentes junto al estado de la conexión.

## Endpoints de integración

| Contrato | Endpoint | Resumen |
|----------|----------|---------|
| C1 | `GET :8090/health` (agentes) | `200` con los tres agentes y el dominio; `503` mientras alguno no está registrado. |
| C1 | `POST :8090/consultas` (agentes) | `{studentId, question, workspaceId, documentIds}` → respuesta, concepto, acción, recomendación, mapa de conceptos, fuentes, `ragUsed`, traza y número de consulta. `400` si el cuerpo no es válido, `503` sin agentes, `504` si no responde dentro de `SMAE_CONSULTA_TIMEOUT_MS`. |
| C2 | `POST /api/rag/search` (gestor) | Requiere `x-workspace-id` y, con `APP_TOKEN`, `Authorization: Bearer`. `{query, documentIds?}` → `{context, sources, embeddingUsed, truncated}` con la misma recuperación que el chat. `401` sin clave, `400` con workspace o cuerpo inválido. |
| C3 | `POST /api/agents/consulta` (gestor) | Misma autenticación que el chat; `x-workspace-id` opcional (sin él no hay RAG). Reenvía a `POST /consultas` y devuelve el `200` tal cual. Gateway apagado: `503` "Los agentes no están disponibles. Inícialos con ./comandos.fish agentes."; tiempo agotado: `504`; un `4xx` del gateway conserva su estado y su error. |
| — | `GET /api/health` (gestor) | Agrega el campo `agents` (`{ok: true, agents, domain}` o `{ok: false, error}`) sin cambiar el código de estado, igual que `embedding`. |

En `/api/rag/search`, `documentIds` omitido o `null` usa todos los documentos del workspace, `[]` no usa ninguno y una lista usa solo esos.

## Variables de entorno

Bajo Vite y Cloudflare workerd (`npm run dev`), el servidor de desarrollo del gestor lee `SMAE_AGENTS_URL`, `SMAE_AGENTS_TIMEOUT_MS`, `APP_TOKEN` y `LLM_*` exclusivamente desde `.env.local`, y **no** desde la shell padre. Los agentes leen las del proceso que inicia `./comandos.fish agentes`; ese comando exporta las variables `SMAE_*`, `LLM_BASE_URL` y `LLM_MODEL` desde `.env.local` cuando no vienen ya definidas en el entorno, y usa `APP_TOKEN` como `SMAE_APP_TOKEN`. `.env.example` no lista las variables `SMAE_*`: esta tabla es la referencia.

| Variable | La usa | Valor por defecto | Para qué sirve |
|----------|--------|-------------------|----------------|
| `SMAE_AGENTS_URL` | Gestor | `http://127.0.0.1:8090` | URL del gateway de agentes para `/api/agents/consulta` y `/api/health`. |
| `SMAE_AGENTS_TIMEOUT_MS` | Gestor | `130000` | Tiempo máximo de una consulta antes de responder `504`. Es mayor que `SMAE_CONSULTA_TIMEOUT_MS` para que llegue el `504` propio de los agentes. |
| `SMAE_AGENTS_HOST` | Agentes, `comandos.fish` | `127.0.0.1` | Interfaz donde escucha el gateway de agentes. |
| `SMAE_AGENTS_PORT` | Agentes, `comandos.fish` | `8090` | Puerto del gateway de agentes. |
| `SMAE_JADE_PORT` | Agentes | `1099` | Puerto de la plataforma JADE. |
| `SMAE_MANAGER_URL` | Agentes | `http://127.0.0.1:3000` | URL del gestor para `/api/rag/search`. Cámbiala si el gestor usa otro `PORT`. |
| `SMAE_APP_TOKEN` | Agentes | `APP_TOKEN` de `.env.local` | Clave que el tutor envía al gestor cuando `APP_TOKEN` está configurado. |
| `SMAE_DOMINIO` | Agentes | `dominio/fundamentos-programacion.json` | Archivo JSON del curso (dominio AHA!). |
| `SMAE_CONSULTA_TIMEOUT_MS` | Agentes | `120000` | Tiempo máximo de una consulta dentro de los agentes antes de responder `504`. |
| `SMAE_MAX_HISTORIAL` | Agentes | `8` | Entradas del historial de interacciones que conserva cada agente en sus creencias. |
| `SMAE_LLM_MAX_TOKENS_RESPUESTA` | Agentes | `512` | Tokens máximos de la respuesta del tutor. |
| `LLM_BASE_URL`, `LLM_MODEL` | Gestor y agentes | `http://127.0.0.1:8000`, `Qwen/Qwen3.5-0.8B` | vLLM y modelo compartidos por el chat y los agentes. |
| `APP_TOKEN` | Gestor | vacío | Clave del gestor; vacía solo si la aplicación queda estrictamente local. |
| `ALLOWED_HOSTS` | Gestor (servidor de desarrollo) | vacío | Hostnames extra que acepta `npm run dev`, separados por coma (por ejemplo, el dominio de un túnel Cloudflare). Defínelo en `.env.local`; se suman a `terminal.local`. |

La configuración principal del gestor es:

```dotenv
LLM_PROVIDER=vllm
LLM_BASE_URL=http://127.0.0.1:8000
LLM_MODEL=Qwen/Qwen3.5-0.8B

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
| `status` | Muestra los contenedores, sus endpoints y el estado de los agentes. |
| `stop` / `down` | Detienen o eliminan los contenedores de vLLM y Ollama; `down` conserva los modelos descargados. |

El soporte para Ollama como engine generativo (`./comandos.fish ollama`) se conserva como alternativa, pero el flujo probado y prioritario utiliza vLLM para generación y Ollama para embeddings.

Los contenedores pertenecen al proyecto Compose `smae`. Los volúmenes de modelos conservan sus nombres anteriores (`llm-bridge_hf-cache` y `llm-bridge_ollama-data`), así que los modelos ya descargados se reutilizan. Si siguen en ejecución contenedores del proyecto anterior `llm-bridge`, `vllm`, `ollama`, `embeddings` y `status` lo advierten e indican cómo detenerlos (`docker compose -p llm-bridge down`); el script no los detiene por su cuenta.

## RAG

Al cargar un PDF:

```text
PDF
 ↓
extracción de texto
 ↓
normalización estructural
 ↓
chunks que pueden cruzar páginas
 ↓
embeddings por lote
 ↓
índice temporal en memoria
```

La normalización conserva saltos de línea y párrafos útiles para listas/tablas simples. Solo recompone palabras partidas por salto de línea en casos acotados, evitando borrar rangos o guiones con significado.

Durante una pregunta RAG se calculan dos rankings:

- señal léxica tipo TF-IDF;
- similitud coseno sobre embeddings.

Los candidatos léxicos positivos y los candidatos semánticos que superan `RAG_MIN_SEMANTIC_SCORE` se acotan antes de combinarse mediante **Reciprocal Rank Fusion (RRF)**. Esto evita mezclar directamente escalas incompatibles y reduce la posibilidad de que similitudes semánticas débiles entren al `topK` únicamente por tener una posición relativa.

Después de la fusión se toman los `topK` configurados y se construye el contexto respetando el presupuesto máximo. La API devuelve únicamente fuentes cuyos chunks realmente entraron al contexto enviado al LLM. Si ningún candidato semántico supera el umbral, el ranking vuelve a ser exclusivamente léxico y `embeddingUsed` se reporta como `false`.

Si el servicio de embeddings falla al subir un PDF, el documento no se rechaza: queda indexado para recuperación léxica y el fallo semántico se registra en logs.

El contenido documental se trata como datos. Si un PDF contiene literalmente las etiquetas `<documentos>` o `</documentos>`, el gateway las neutraliza antes de insertar el texto en el `system` prompt para impedir que el documento cierre los delimitadores usados por la aplicación.

### Selección de documentos

La selección es explícita:

- `documentIds` omitido: compatibilidad con clientes antiguos, usa los documentos disponibles;
- `documentIds: []`: no usa ningún documento;
- `documentIds: [id...]`: usa solo los seleccionados.

Las consultas a workspaces inexistentes no crean espacios vacíos. Solo una escritura documental crea un workspace, evitando que lecturas arbitrarias consuman el límite LRU o expulsen bibliotecas activas.

## CAG

CAG mantiene un contexto documental estable en orden de documento y lo reutiliza entre preguntas del chat directo.

Con vLLM el Compose habilita:

```text
--enable-prefix-caching
```

por lo que el prefijo documental estable puede reutilizarse en inferencias posteriores.

Si el contexto excede `CAG_MAX_CONTEXT_CHARACTERS`, se trunca y la respuesta lo reporta mediante `contextTruncated`. CAG no cambia silenciosamente a RAG.

## PDF y límites

Solo se soportan PDF con texto seleccionable. Los documentos escaneados requieren OCR, que queda como evolución posterior.

Los defaults se encuentran en `.env.example`:

```dotenv
RAG_MAX_PDF_BYTES=10485760
RAG_MAX_PDF_PAGES=100
RAG_MAX_DOCUMENT_CHARACTERS=400000
RAG_MAX_DOCUMENTS=10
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

El índice es temporal y vive en memoria. Reiniciar el gestor elimina documentos, chunks, embeddings y caché CAG.

## Docker

El perfil actual de vLLM está orientado al entorno de investigación y usa, por defecto:

```text
vllm/vllm-openai:v0.29.0
GPU memory utilization: 0.70
max model len: 4096
max num seqs: 1
max num batched tokens: 2048
enforce eager: activo
prefix caching: activo
```

Ollama se fuerza a CPU en Compose para reservar la GPU al engine generativo. vLLM atiende una secuencia a la vez, por eso los agentes procesan las consultas en orden, una por una.

## Seguridad y exposición pública

No expongas directamente los puertos `8000`, `11434`, `8090` ni `1099`. El gateway de agentes no exige clave: el navegador llega a él solo a través de `/api/agents/consulta`, que aplica `APP_TOKEN`.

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

GitHub Actions ejecuta `npm run verify` en los pull requests. Las pruebas de `comandos.fish` se omiten si `fish` no está instalado. Las comprobaciones que requieren GPU/CUDA siguen siendo locales: `./comandos.fish vllm` espera los health checks de vLLM y Ollama.

## Estado y limitaciones

[`docs/KNOWN_LIMITATIONS.md`](docs/KNOWN_LIMITATIONS.md) es el registro central de limitaciones aceptadas, errores conocidos pendientes y correcciones recientes del gestor. Entre las limitaciones deliberadas están:

- cambio del modelo de embeddings con un índice ya creado;
- engines alternativos a vLLM;
- configuración ajustada al hardware de investigación;
- persistencia documental;
- presupuesto de contexto basado todavía en caracteres.
