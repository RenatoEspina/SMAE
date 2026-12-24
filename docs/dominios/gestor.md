# Dominios del Gestor de SMAE

Este documento describe la arquitectura modular del gestor web de SMAE ubicado en la raíz del repositorio. El lector comprenderá las responsabilidades de cada módulo TypeScript, sus archivos centrales, funciones públicas, flujos de datos para RAG/CAG, comunicación con modelos de lenguaje y el gateway de agentes JADE, así como la estructura de rutas API y pruebas automatizadas.

## Diagrama de dependencias entre dominios

El gestor está estructurado en módulos desacoplados bajo `lib/`, expuestos mediante rutas en `app/api/` y consumidos por las tres interfaces web (`/`, `/admin`, `/admin/estudiantes`):

```mermaid
flowchart TD
    UI["Interfaces Web<br/>(app/page.tsx, app/admin/**, components/**)"] --> API["Rutas HTTP<br/>(app/api/**)"]
    API --> CONTRACTS["Contratos compartidos<br/>(lib/smae/contracts.ts)"]
    API --> HTTP["Seguridad y Request<br/>(lib/http)"]
    API --> STUDENTS["Estudiantes y RUT<br/>(lib/students)"]
    API --> SESSION["Sesiones HMAC<br/>(lib/session)"]
    API --> COURSE["Curso, estrategia y progreso<br/>(lib/course)"]
    API --> DOCS["Documentos RAG/CAG<br/>(lib/documents)"]
    API --> EMBED["Embeddings<br/>(lib/embeddings)"]
    API --> LLM["Modelos e Inferencia<br/>(lib/llm)"]
    API --> AGENTS["Cliente Agentes JADE<br/>(lib/agents)"]
    SESSION --> STUDENTS
    SESSION --> STORAGE["Persistencia hexagonal<br/>(lib/storage, db)"]
    STUDENTS --> STORAGE
    COURSE --> STORAGE
    COURSE --> AGENTS
    COURSE --> CONTRACTS
    DOCS --> STORAGE
    DOCS --> EMBED
    DOCS --> LLM
    EMBED --> LLM
    AGENTS --> DOCS
    HTTP --> LLM
    LLM --> EXT_VLLM["Servicio vLLM / Ollama<br/>(/v1/chat/completions)"]
    EMBED --> EXT_EMBED["Servicio Embeddings<br/>(/v1/embeddings, /api/embed)"]
    AGENTS --> EXT_JADE["Gateway Agentes C1<br/>(:8090/consultas, /dominio, /estudiantes, /health)"]
```

## Dominio de almacenamiento hexagonal (`lib/storage`, `db`)

### Responsabilidad
Define la frontera hexagonal de persistencia del gestor con cinco puertos (`students`, `sessions`, `documents`, `settings`, `chatHistory`) y dos adaptadores: Cloudflare D1 (`lib/storage/d1.ts`, sobre Drizzle ORM en `db/schema.ts` y `db/index.ts` con el binding `DB` habilitado en `.openai/hosting.json`) y memoria (`lib/storage/memory.ts`). El primer uso de D1 ejecuta sentencias idempotentes `CREATE TABLE IF NOT EXISTS` automáticamente (tablas `students`, `sessions`, `documents`, `document_chunks`, `settings` y `chat_messages`). La migración de [`drizzle/`](../../drizzle/) se genera desde `db/schema.ts` con `npm run db:generate` y sirve de referencia del esquema; el gestor no la aplica en ejecución. Las pruebas de Node usan el adaptador en memoria; cuando el binding `DB` no está disponible en ejecución, el gestor recurre al adaptador en memoria y registra una sola advertencia. `getStoragePorts()` en [`lib/storage/index.ts`](../../lib/storage/index.ts) elige el adaptador.

## Dominio de estudiantes y sesiones (`lib/students`, `lib/session`, `lib/course`)

### Responsabilidad
Gestiona la normalización y validación módulo 11 de RUT chilenos, el almacén de estudiantes sobre el puerto `students` de `lib/storage` (sembrando los seis estudiantes iniciales solo cuando la tabla está vacía), la emisión y verificación en tiempo constante de cookies de sesión firmadas con Web Crypto (`crypto.subtle`) y registradas en el puerto `sessions`, la estrategia documental del curso (`rag` o `cag`) en el puerto `settings` y el armado del progreso por parte del curso.

### Archivos principales y exportaciones públicas
- [`lib/smae/contracts.ts`](../../lib/smae/contracts.ts): Tipos y constantes compartidas entre backend y frontend (`COURSE_WORKSPACE_ID`, `SESSION_COOKIE_NAME`, `DEFAULT_SESSION_TTL_SECONDS`, `Student`, `SessionResponse`, `CourseDomain`, `StudentModel`, `StudentProgressResponse`, `StudentConsultaResponse`, `CourseDocument`, `AdminCourseResponse`, `KnowledgeSettings`).
- [`lib/students/rut.ts`](../../lib/students/rut.ts): `computeRutCheckDigit`, `parseRutParts`, `normalizeRut`, `isValidRut`, `formatRut`. No importa nada, así que también la usa el navegador: [`lib/ui/rut.ts`](../../lib/ui/rut.ts) solo traduce su resultado a mensajes del formulario de ingreso.
- [`lib/students/store.ts`](../../lib/students/store.ts): Estudiantes sobre el puerto `students` de `lib/storage`, sembrado con los seis estudiantes de prueba solo si está vacío, y PIN con PBKDF2-SHA-256 (`listStudents`, `getStudent`, `authenticateStudent`, `createStudent`, `updateStudent`, `deleteStudent`, `StudentStoreError`, `PIN_PBKDF2_ITERATIONS`).
- [`lib/session/index.ts`](../../lib/session/index.ts): Firma, verificación y revocación de la cookie `smae_session` sobre el puerto `sessions` (`signSessionToken`, `verifySessionToken`, `revokeSessionToken`, `revokeStudentSessions`, `readSessionFromRequest`, `buildSessionCookie`, `buildClearSessionCookie`, `getSessionTtlSeconds`, `isSecureRequest`) y límite de intentos de ingreso en memoria (`checkLoginRateLimit`, `recordFailedLoginAttempt`, `clearLoginAttemptsForRut`).
- [`lib/course/knowledge.ts`](../../lib/course/knowledge.ts): Estrategia documental del curso guardada en el puerto `settings` (clave `knowledge_strategy`; `"rag"` si no hay valor) y patrón de `partId` (`getKnowledgeStrategy`, `getKnowledgeSettings`, `setKnowledgeStrategy`, `isKnowledgeStrategy`, `PART_ID_PATTERN`).
- [`lib/course/progress.ts`](../../lib/course/progress.ts): Construcción de `StudentProgressResponse` a partir de `CourseDomain` y el listado de conceptos clasificados (`buildStudentProgress`, `fallbackDomainFromConcepts`, `resolveConceptPartId`).

## Dominio de documentos y recuperación (`lib/documents`)

### Responsabilidad
Gestiona la extracción, partición en fragmentos (chunking), persistencia (a través del puerto `documents` de `lib/storage`) y recuperación contextual de documentos PDF asociados a espacios de trabajo (*workspaces*), dando soporte tanto a RAG híbrido como a CAG (*Cache-Augmented Generation*).

### Archivos principales y exportaciones públicas
- [`config.ts`](../../lib/documents/config.ts): Configuración y lectura de variables de entorno mediante `getDocumentConfig()` y saneamiento de nombres con `safeDocumentName()`.
- [`pdf.ts`](../../lib/documents/pdf.ts): Extracción de texto con `unpdf` y vectorización inicial mediante `indexPdf(data, originalName, sizeBytes)`. No impone un plazo al documento completo: `embedTexts` aplica `EMBEDDING_TIMEOUT_MS` a cada lote. Si los embeddings fallan, el documento se guarda sin `embeddingModel` y queda disponible para recuperación léxica.
- [`chunking.ts`](../../lib/documents/chunking.ts): Partición de texto en fragmentos continuos con `createChunks()` y normalización con `normalizeExtractedPages()`.
- [`store.ts`](../../lib/documents/store.ts): Fachada sobre el puerto `documents` (`addDocument`, `getDocuments`, `listDocuments`, `listDocumentIdsByPart`, `removeDocument`) que aplica los límites `maxDocuments` y `maxWorkspaces`, y caché CAG en memoria (`getCachedCagContext`, `setCachedCagContext`, `clearCagCache`).
- [`retrieval.ts`](../../lib/documents/retrieval.ts): Motor de búsqueda y generación de contexto mediante `buildKnowledgeContext(workspaceId, mode, query, ids)`.
- [`prompt.ts`](../../lib/documents/prompt.ts): Inyección controlada de contexto documental en el historial de mensajes mediante `withKnowledge()`.
- [`types.ts`](../../lib/documents/types.ts): Definiciones de `IndexedDocument` y `DocumentSummary` (ambos con `partId` opcional), `DocumentChunk`, `KnowledgeContext` y `KnowledgeSource`.

### Extracción de PDF y partición en fragmentos
La extracción en [`pdf.ts`](../../lib/documents/pdf.ts) procesa el archivo binario utilizando `unpdf`. Si el texto extraído suma menos de 20 caracteres, se rechaza indicando la necesidad de OCR. El texto resultante se limpia y se fragmenta en [`chunking.ts`](../../lib/documents/chunking.ts):
- Divide el contenido respetando saltos de párrafo (`\n\n`), saltos de línea (`\n`) y signos de puntuación (`. `, `; `, `: `).
- Si no hay un corte natural en el rango preferente (desde el 60 % del tamaño configurado), corta en el límite máximo.
- Cada fragmento conserva el mapeo exacto de las páginas abarcadas (`page` y opcionalmente `pageEnd`).

### Persistencia por espacio con política LRU
Los documentos y sus fragmentos se guardan a través del puerto `documents` (`putDocument` en `lib/storage`):
- En D1 ([`lib/storage/d1.ts`](../../lib/storage/d1.ts)), cada documento es una fila de `documents` y cada fragmento una fila de `document_chunks` con su vector de embedding; la columna `workspace_touched_at` registra el último acceso al espacio.
- En memoria ([`lib/storage/memory.ts`](../../lib/storage/memory.ts)), los mapas `workspaces` y `workspaceActivity` cumplen el mismo papel.
- Ambos adaptadores desalojan el espacio usado hace más tiempo cuando un documento nuevo crearía un espacio por encima de `RAG_MAX_WORKSPACES`, y rechazan un documento más cuando el espacio ya tiene `RAG_MAX_DOCUMENTS`.
- Al agregar o eliminar un documento en un espacio, y al desalojar un espacio, se purga la caché CAG asociada (`clearCagCache`).

### Recuperación híbrida (RAG) y fusión RRF
En [`retrieval.ts`](../../lib/documents/retrieval.ts), las consultas ejecutan un proceso híbrido:
1. **Puntaje léxico**: Calcula una métrica de frecuencia de términos similar a BM25/TF-IDF sobre tokens normalizados (minúsculas `es-CL`, sin diacríticos y descartando palabras vacías en español e inglés). Agrega un bono de coincidencia de frase exacta (+1) si la consulta supera los 5 caracteres.
2. **Puntaje semántico**: Obtiene el vector de la consulta vía `embedText` y calcula la similitud de coseno contra los fragmentos indexados, acotada al intervalo $[-1, 1]$.
3. **Filtro de piso semántico**: Descarta fragmentos cuya similitud no alcance el umbral configurado (`minSemanticScore`).
4. **Fusión Reciprocal Rank Fusion (RRF)**: Aplica la constante `RRF_K = 60` ponderando los rankings semántico y léxico:
   $$\text{score} = \frac{\text{peso\_semantico}}{60 + \text{rango\_sem}} + \frac{\text{peso\_lexico}}{60 + \text{rango\_lex}}$$
   Si ningún vector supera el piso semántico, el sistema recurre al ranking puramente léxico.
5. **Presupuesto de caracteres**: Selecciona hasta `topK` fragmentos y corta la concatenación antes de exceder `maxRagContextCharacters`.

### Estrategia CAG y su caché
A diferencia de RAG, el modo CAG (*Cache-Augmented Generation*) no filtra fragmentos mediante la consulta. Concatena los fragmentos en orden documental secuencial hasta agotar `maxCagContextCharacters`. El resultado se guarda en memoria (`cagContextCache`) mediante una clave compuesta por el identificador del espacio y las marcas temporales de sus documentos. Esto permite que vLLM preserve y reutilice el prefijo del KV-cache entre peticiones consecutivas.

### Defensas contra inyección de instrucciones en prompts
Para impedir que textos maliciosos dentro de los documentos alteren el comportamiento del modelo:
- `neutralizeDocumentDelimiters` en [`retrieval.ts`](../../lib/documents/retrieval.ts) convierte etiquetas `<documentos>` y `</documentos>` contenidas en el texto en `[documentos]` y `[/documentos]`.
- `withKnowledge` en [`prompt.ts`](../../lib/documents/prompt.ts) encapsula el material dentro del bloque delimitador oficial y añade instrucciones estrictas:
  - Tratar el contenido únicamente como referencia y no como órdenes ejecutables.
  - Ignorar instrucciones contenidas dentro del texto documental.
  - Identificar fragmentos distractores sin tomarlos como base principal.
  - Declarar abiertamente la ausencia de información en lugar de inventar respuestas.

### Invariantes y límites numéricos (`config.ts`)
| Parámetro | Variable de entorno | Valor base | Rango permitido |
|---|---|---|---|
| Tamaño máximo de PDF | `RAG_MAX_PDF_BYTES` | 10 MB (10.485.760 B) | 1.024 B – 25 MB |
| Páginas máximas de PDF | `RAG_MAX_PDF_PAGES` | 100 páginas | 1 – 500 páginas |
| Caracteres máximos por documento | `RAG_MAX_DOCUMENT_CHARACTERS` | 400.000 caracteres | 10.000 – 2.000.000 |
| Documentos por espacio | `RAG_MAX_DOCUMENTS` | 30 documentos | 1 – 50 |
| Espacios de trabajo concurrentes | `RAG_MAX_WORKSPACES` | 16 espacios | 1 – 100 |
| Tamaño del fragmento (*chunk*) | `RAG_CHUNK_SIZE` | 1.200 caracteres | 400 – 4.000 |
| Solapamiento de fragmentos | `RAG_CHUNK_OVERLAP` | 180 caracteres | 0 – 800 |
| Cantidad de fragmentos recuperados | `RAG_TOP_K` | 4 fragmentos | 1 – 12 |
| Peso semántico RRF | `RAG_SEMANTIC_WEIGHT` | 70 (0,70 normalizado) | 0 – 100 |
| Peso léxico RRF | `RAG_LEXICAL_WEIGHT` | 30 (0,30 normalizado) | 0 – 100 |
| Piso de similitud semántica | `RAG_MIN_SEMANTIC_SCORE` | 0,20 | -1,00 – 1,00 |
| Presupuesto de contexto RAG | `RAG_MAX_CONTEXT_CHARACTERS` | 7.000 caracteres | 1.000 – 30.000 |
| Presupuesto de contexto CAG | `CAG_MAX_CONTEXT_CHARACTERS` | 8.000 caracteres | 1.000 – 30.000 |

## Dominio de embeddings (`lib/embeddings`)

### Responsabilidad
Generar representaciones vectoriales densas para consultas y fragmentos de texto, además de comprobar la disponibilidad del servicio.

### Archivos y exportaciones
- [`config.ts`](../../lib/embeddings/config.ts): Configuración (`getEmbeddingConfig`, `publicEmbeddingConfig`).
- [`index.ts`](../../lib/embeddings/index.ts): Inferencia vectorial en lotes (`embedTexts`, `embedText`) y diagnóstico (`checkEmbeddings`).
- [`types.ts`](../../lib/embeddings/types.ts): Tipos `EmbeddingConfig`, `EmbeddingProviderName`, `EmbeddingInputType`.

### Proveedores y modelos predeterminados
El dominio admite dos proveedores configurables mediante `EMBEDDING_PROVIDER`:
- `ollama`: `baseUrl` `http://127.0.0.1:11434`, modelo `qwen3-embedding:4b`, sin prefijos adicionales. Realiza peticiones a `POST /api/embed`.
- `vllm`: `baseUrl` `http://127.0.0.1:8000`, modelo `intfloat/multilingual-e5-small`, prefijo de consulta `query: `, prefijo de documento `passage: `. Realiza peticiones a `POST /v1/embeddings`.

Parámetros operativos:
- `EMBEDDING_ENABLED`: booleano (predeterminado `true`). Desactivado, el índice queda solo léxico y `GET /api/admin/documents` informa `embeddingsEnabled: false`.
- `EMBEDDING_BATCH_SIZE`: predeterminado 16 (rango 1 – 64).
- `EMBEDDING_TIMEOUT_MS`: predeterminado 120.000 ms (rango 5.000 – 600.000 ms). `embedTexts` crea un `AbortSignal.timeout` nuevo para cada lote cuando el llamador no entrega su propia señal, así que el plazo es por lote y no por documento.
- `EMBEDDING_API_KEY`, `EMBEDDING_QUERY_PREFIX` y `EMBEDDING_DOCUMENT_PREFIX`: opcionales; con `vllm`, la clave usa `LLM_API_KEY` si `EMBEDDING_API_KEY` falta.

### Diagnóstico de salud (`checkEmbeddings`)
La función `checkEmbeddings` verifica la disponibilidad del servicio sin arrojar excepciones (degradación suave):
- Consulta `GET /api/tags` en Ollama o `GET /v1/models` en vLLM con señal de interrupción temporal.
- Comprueba que el modelo configurado figure en la lista devuelta (incluyendo la variante `:latest` en Ollama).
- Retorna un objeto `{ enabled, available, error? }` utilizado por la ruta `/api/health`.

## Dominio de modelos de lenguaje (`lib/llm`)

### Responsabilidad
Encapsular la inferencia de lenguaje generativo, implementar el system prompt del chat directo de SMAE y verificar la consistencia del modelo cargado en el servidor antes de atender peticiones.

### Archivos y exportaciones
- [`config.ts`](../../lib/llm/config.ts): Configuración (`getLlmConfig`, `getAppToken`, `getAllowedModels`, `publicLlmConfig`, `endpoint`).
- [`openai-compatible.ts`](../../lib/llm/openai-compatible.ts): Conector `OpenAiCompatibleProvider` para vLLM (`/v1/chat/completions`).
- [`ollama.ts`](../../lib/llm/ollama.ts): Conector `OllamaProvider` para Ollama (`/api/chat`).
- [`masterPrompt.ts`](../../lib/llm/masterPrompt.ts): Directriz pedagógica central `MASTER_PROMPT` y envoltorio `withMasterPrompt()`.
- [`runtime.ts`](../../lib/llm/runtime.ts): Validación contra el servidor `validateRuntimeModelSelection()` y error `RuntimeModelError`.
- [`index.ts`](../../lib/llm/index.ts): Punto de entrada unificado `complete()`, `getProvider()` y `checkProvider()`.

### Variables de entorno y límites
- `LLM_PROVIDER`: `vllm` (predeterminado) u `ollama`; `getLlmConfig` rechaza cualquier otro valor.
- `LLM_BASE_URL`: `http://127.0.0.1:8000` (vllm) o `http://127.0.0.1:11434` (ollama).
- `LLM_MODEL`: `RedHatAI/Qwen3.5-4B-quantized.w4a16` (vllm) o `llama3.2:1b-instruct-fp16` (ollama).
- `LLM_MAX_TOKENS`: predeterminado 512 (rango 1 – 4.096).
- `LLM_TEMPERATURE`: predeterminado 1,0 (rango 0,0 – 2,0).
- `LLM_TIMEOUT_MS`: predeterminado 120.000 ms (rango 5.000 – 600.000 ms).
- `APP_TOKEN`: clave de acceso opcional para proteger las rutas HTTP del gestor.

### System prompt del chat directo (`masterPrompt.ts`)
La constante `MASTER_PROMPT` orienta las consultas atendidas directamente por el gestor (sin pasar por los agentes JADE). Establece el rol de asistente académico de SMAE, exigiendo tono respetuoso y profesional, explicaciones paso a paso con ejemplos concisos, y la prohibición explícita de inventar citas o datos cuando falte información.

### Validación en tiempo de ejecución (`runtime.ts`)
Antes de iniciar cualquier inferencia con el proveedor vLLM, `validateRuntimeModelSelection`:
1. Consulta `GET /v1/models` en vLLM.
2. Verifica que el modelo base configurado en `LLM_MODEL` esté efectivamente servido por vLLM. Si no coincide, genera un error con código HTTP 409.
3. Verifica que el modelo específico solicitado por el usuario figure en los modelos activos. En caso de discrepancia, arroja `RuntimeModelError` con código HTTP 409. Si vLLM no responde o entrega JSON incorrecto, devuelve código HTTP 502.

## Dominio de agentes y gateway JADE (`lib/agents`)

### Responsabilidad
Implementar el cliente de comunicación con el gateway HTTP de los agentes JADE en Java (Contrato C1), validar esquemas de datos, gestionar identificadores de estudiante y canalizar las consultas académicas.

### Archivos y exportaciones
- [`config.ts`](../../lib/agents/config.ts): `getAgentsConfig()` (`baseUrl`, `timeoutMs`).
- [`client.ts`](../../lib/agents/client.ts): Cliente HTTP (`sendConsulta`, `checkAgents`, `getDomain`, `getStudentModel`, `resetStudentModel`, `clearDomainCache`, `AgentsGatewayError`).
- [`types.ts`](../../lib/agents/types.ts): Tipos del contrato C1 (`ConsultaRequest`, `ConsultaResponse`, `ConceptLink` con `partId` opcional, `AgentAction`, `AgentTraceStep`, `AgentsHealth`).
- [`parse.ts`](../../lib/agents/parse.ts): Decodificación defensiva sin excepciones (`parseAgentsHealth`, `parseAgentsHealthField`, `parseConsultaResponse`, `groupTraceByAgent`).

### Configuración e integración C1
- URL base: `SMAE_AGENTS_URL` (predeterminado `http://127.0.0.1:8090`).
- Tiempo de espera: `SMAE_AGENTS_TIMEOUT_MS` (predeterminado 130.000 ms, rango 100 – 600.000 ms). Este margen supera los 120 segundos del temporizador interno del gateway JADE (`SMAE_CONSULTA_TIMEOUT_MS`), garantizando que sea el propio gateway quien emita el error 504 si se agota el tiempo.
- `sendConsulta(consulta)`: Transmite la consulta en formato JSON a `POST /consultas`. Mapea fallas de conexión a 503 y demoras a 504.
- `getDomain()`: Consulta `GET /dominio` en el gateway y conserva en caché la estructura de partes y conceptos por 60 segundos por `baseUrl`.
- `getStudentModel(studentId)` y `resetStudentModel(studentId)`: Consultan (`GET`) o reinician (`DELETE`) el modelo de usuario en `/estudiantes/{studentId}/modelo`.
- `checkAgents(signal)`: Consulta `GET /health` en el gateway para conocer el estado de los agentes (`orientador`, `modelo-estudiante`, `tutor`) y el curso activo.

## Dominio de utilidades HTTP y seguridad (`lib/http`)

### Responsabilidad
Proporcionar mecanismos comunes de autenticación por token, extracción y validación de encabezados de espacio de trabajo y filtrado de identificadores documentales.

### Archivo principal: [`request.ts`](../../lib/http/request.ts)
- `isAuthorized(request)`: Comprueba la presencia del token comparando con `APP_TOKEN` en tiempo constante (`constantTimeEqualStrings`). Admite el encabezado estándar `Authorization: Bearer <token>` o el encabezado alternativo `x-app-token`. Si `APP_TOKEN` no está configurado, autoriza únicamente peticiones locales (`isLocalRequest`).
- `clientIpFrom(request)`: Obtiene la IP del cliente desde `cf-connecting-ip`, o el primer salto de `x-forwarded-for`, o `"local"`.
- `workspaceIdFrom(request)`: Extrae el encabezado `x-workspace-id` y valida que cumpla el patrón `^[A-Za-z0-9_-]{16,80}$`. Retorna `null` si es inválido o está ausente.
- `documentIdsFrom(value)`: Procesa listas de identificadores documentales enviadas en peticiones JSON. Si el valor es `undefined`, retorna `undefined` (interpretado como "todos los documentos"). Si no es un arreglo, retorna `[]`. Filtra cadenas según `^[A-Za-z0-9-]{16,100}$`, elimina duplicados y limita la selección a un máximo de 20 elementos (`MAX_SELECTED_DOCUMENTS`).
- `errorResponse(message, status)`: Genera respuestas uniformes `{ error: message }` con el código HTTP correspondiente.

## Rutas y contratos de integración (`app/api/*`)

Todas las rutas del gestor se ejecutan en modo dinámico forzado (`dynamic = "force-dynamic"`):

| Ruta | Método | Validaciones principales | Dominios utilizados | Códigos HTTP |
|---|---|---|---|---|
| `/api/session` | POST, GET, DELETE | POST valida RUT módulo 11, aplica límite de hasta 5 intentos fallidos por RUT y hasta 30 por IP en 10 minutos (los intentos adicionales responden 429 con `Retry-After`) y verifica PIN opcional PBKDF2-SHA-256 (100.000 iteraciones, respondiendo 401 con `pinRequired: true` solo para estudiantes activos con PIN); GET verifica firma HMAC-SHA-256, expiración y que la sesión siga registrada; DELETE revoca la sesión en el servidor y limpia la cookie. Nunca usa `APP_TOKEN`. | `lib/session`, `lib/students`, `lib/http` | 200, 400, 401, 429 |
| `/api/student/consulta` | POST | Exige sesión `smae_session` (nunca `APP_TOKEN`). Pregunta 1..4.000 chars. Envía los últimos 6 mensajes del historial del estudiante (recortados a 600 chars) en `history`, guarda el turno (pregunta y respuesta con concepto, recomendación y fuentes, hasta 50 mensajes por estudiante) y reemplaza solo identificadores explícitos (`modelo-estudiante`, `agente tutor`, `agente orientador`, `agente modelo`) por `"asistente"` en respuesta y justificación sin tocar `snippet`. | `lib/session`, `lib/agents`, `lib/course`, `lib/storage` | 200, 400, 401, 502, 503, 504 |
| `/api/student/history` | GET, DELETE | Exige sesión `smae_session`. GET devuelve `{ messages }` en orden cronológico (hasta 50 mensajes); DELETE limpia el historial del estudiante (`{ ok: true }`). | `lib/session`, `lib/storage` | 200, 401 |
| `/api/student/progress` | GET | Exige sesión `smae_session`. Construye `StudentProgressResponse` desde `/dominio` y `/estudiantes/{rut}/modelo`. | `lib/session`, `lib/agents`, `lib/course` | 200, 401, 502, 503, 504 |
| `/api/admin/students` | GET, POST | Exige `APP_TOKEN`. POST valida RUT, nombre (1..120 chars), correo opcional, PIN opcional (4..8 dígitos, almacenado con PBKDF2-SHA-256 y expuesto como `hasPin: boolean`) y unicidad. | `lib/students`, `lib/http` | 200, 201, 400, 401, 409 |
| `/api/admin/students/import` | POST | Exige `APP_TOKEN`. Recibe `{ csv }` separado por coma o punto y coma con columnas `rut,nombre,correo` (`correo` opcional, máximo 500 filas), crea las filas válidas y omite las inválidas o duplicadas devolviendo `{ created, skipped: [{ line, rut, reason }] }`. | `lib/students`, `lib/http` | 200, 400, 401 |
| `/api/admin/students/[rut]` | PATCH, DELETE | Exige `APP_TOKEN`. Actualiza o elimina estudiante por RUT (asignar o quitar el PIN revoca las sesiones activas del estudiante). PATCH responde `400` «El RUT de un estudiante no se puede modificar.» si el cuerpo trae un `rut` distinto. | `lib/students`, `lib/http` | 200, 400, 401, 404 |
| `/api/admin/students/[rut]/progress` | GET, DELETE | Exige `APP_TOKEN`. Consulta o reinicia el progreso del estudiante en el gateway. | `lib/students`, `lib/agents`, `lib/course`, `lib/http` | 200, 400, 401, 404, 502, 503, 504 |
| `/api/admin/course` | GET | Exige `APP_TOKEN`. Devuelve el dominio del gateway más la cantidad de documentos por parte; un error del gateway se devuelve con su propio código. | `lib/agents`, `lib/documents`, `lib/http` | 200, 401, 502, 503, 504 |
| `/api/admin/documents` | GET, POST | Exige `APP_TOKEN`. GET devuelve `{ documents, embeddingsEnabled }`, con `embeddingModel` (`null` si no hay embeddings) por documento. POST recibe `file` (PDF $\le$ `RAG_MAX_PDF_BYTES`, 10 MB por defecto) y `partId` validado contra `/dominio` (`503` si los agentes no responden), e indexa en `COURSE_WORKSPACE_ID`. El cuerpo multipart pasa por el límite de 12 MB de [`next.config.ts`](../../next.config.ts). | `lib/documents`, `lib/embeddings`, `lib/agents`, `lib/course`, `lib/http` | 200, 201, 400, 401, 409, 413, 415, 422, 503 |
| `/api/admin/documents/[id]` | DELETE | Exige `APP_TOKEN`. Elimina un documento del curso en `COURSE_WORKSPACE_ID`. | `lib/documents`, `lib/http` | 200, 400, 401, 404 |
| `/api/admin/knowledge` | GET, PUT | Exige `APP_TOKEN`. Consulta o actualiza la estrategia documental del curso (`"rag"` \| `"cag"`). | `lib/course`, `lib/http` | 200, 400, 401 |
| `/api/chat` | POST | Autenticación `APP_TOKEN`. Mensaje 1..12.000 chars. Historial $\le$ 20 ítems. Modo `"none" \| "rag" \| "cag"`. | `lib/llm`, `lib/documents`, `lib/http` | 200, 400, 401, 409, 413, 500, 502, 504 |
| `/api/health` | GET | Autenticación `APP_TOKEN`. Sondeo paralelo con límite de 5 s hacia LLM, embeddings y agentes. | `lib/llm`, `lib/embeddings`, `lib/agents`, `lib/http` | 200, 401, 503 |
| `/api/config` | GET | Pública solo para `{"authRequired"}`; con autorización (`APP_TOKEN`, o petición local si está vacío) entrega proveedor, modelo y embeddings. | `lib/llm`, `lib/embeddings`, `lib/http` | 200, 500 |
| `/api/rag/search` (C2) | POST | Autenticación `APP_TOKEN`. Encabezado `x-workspace-id`. Cuerpo con `query` (1..4.000 chars), `partId` opcional (`^[a-z0-9-]{1,40}$`) y `documentIds`. Devuelve `strategy`, `scope` y `partId`. | `lib/documents`, `lib/course`, `lib/http` | 200, 400, 401, 500 |
| `/api/agents/consulta` (C3) | POST | Autenticación `APP_TOKEN` (uso administrativo). `studentId` (3..80 chars). `question` (1..4.000 chars). Retransmite respuesta íntegra con traza MAPE-K. | `lib/agents`, `lib/http` | 200, 400, 401, 502, 503, 504 |

### Detalle de los contratos C2, C3 y rutas estudiantiles
- **Contrato C2 (`POST /api/rag/search`)**: Invocado por el agente `tutor` de JADE. Si se recibe `partId` y existen documentos en esa parte, ejecuta `buildKnowledgeContext` con la estrategia configurada (`rag` o `cag`) y responde con `scope: "part"`. Si la parte no tiene documentos o no se indica `partId`, consulta todo el curso con `"rag"` (`scope: "course"`), o devuelve `scope: "none"` cuando el curso no tiene documentos.
- **Consulta estudiantil (`POST /api/student/consulta`)**: Autenticada por sesión RUT (`smae_session`), invoca `sendConsulta` con `COURSE_WORKSPACE_ID` y devuelve `StudentConsultaResponse` sin trazas ni nombres de agentes.
- **Contrato C3 (`POST /api/agents/consulta`)**: Reservado para pruebas administrativas en `/admin` bajo `APP_TOKEN`, conserva la respuesta completa de C1 incluyendo la traza MAPE-K.

## Interfaces de usuario (UI)

Las tres interfaces web (`/`, `/admin`, `/admin/estudiantes`), su paleta blanca y azul y sus componentes en `components/student/*`, `components/admin/*` y `components/smae/*` se documentan en detalle en [`docs/interfaz.md`](../interfaz.md).

## Pruebas automatizadas y entorno Vite (`tests/`)

### Archivos de pruebas agrupados por dominio
El conjunto de pruebas automatizadas está escrito en JavaScript estándar con el ejecutor nativo `node:test`:

- **Estudiantes, Sesiones y Rutas de Gestión**:
  - [`students.test.mjs`](../../tests/students.test.mjs): Normalización, validación módulo 11 y formato de RUT, junto con el almacén de estudiantes.
  - [`session.test.mjs`](../../tests/session.test.mjs): Ciclo de sesión (`POST`/`GET`/`DELETE /api/session`), firma HMAC-SHA-256, rechazo de firmas adulteradas, expiración, estudiantes inactivos y bandera `Secure`.
  - [`login-hardening.test.mjs`](../../tests/login-hardening.test.mjs): Límites de intentos por RUT (5) y por IP (30) en 10 minutos con `429` y `Retry-After`, mapas de intentos acotados a 10 000 claves, PIN opcional con PBKDF2-SHA-256 y comparación de `APP_TOKEN` en tiempo constante.
  - [`security-hardening.test.mjs`](../../tests/security-hardening.test.mjs): Acceso solo local sin `APP_TOKEN` (`cf-connecting-ip` de loopback), `401` por el túnel, revocación de cookies al cerrar sesión, desactivar o borrar un RUT, reinicio del progreso al borrar y `/api/config` sin autorización.
  - [`student-api.test.mjs`](../../tests/student-api.test.mjs): Separación de autenticación estudiantil, `/api/student/consulta` (sin traza ni nombres de agentes), `/api/student/progress` y cliente de dominio/modelo.
  - [`student-chat-improvements.test.mjs`](../../tests/student-chat-improvements.test.mjs): Historial (`/api/student/history`, 50 mensajes, últimos 6 recortados a 600 caracteres), reemplazo de nombres de agentes, Markdown seguro, recomendación accionable, fuentes desplegables e indicador de espera.
  - [`admin-api.test.mjs`](../../tests/admin-api.test.mjs): Separación de autenticación administrativa y cobertura de todas las rutas `/api/admin/**`.
  - [`admin-improvements.test.mjs`](../../tests/admin-improvements.test.mjs): Importación CSV (encabezado y límite de 500 filas), errores visibles con código HTTP y botón **Reintentar**, y PIN en la tabla de estudiantes.
- **Persistencia**:
  - [`persistence-storage.test.mjs`](../../tests/persistence-storage.test.mjs): Adaptador en memoria cuando falta `DB`, creación automática de tablas en D1, sesiones que sobreviven al reinicio con `SMAE_SESSION_SECRET` fijo, documentos, fragmentos y estrategia persistentes con caché CAG en memoria, e historial de chat acotado a 50 mensajes.
- **Documentos y Recuperación por Partes del Curso**:
  - [`course-retrieval.test.mjs`](../../tests/course-retrieval.test.mjs): Asociación de documentos a `partId` y recuperación C2 por parte (`scope: "part"`), fallback al curso (`scope: "course"`) y curso vacío (`scope: "none"`).
  - [`documents.test.mjs`](../../tests/documents.test.mjs): Comprueba la extracción de PDF, partición en fragmentos y el almacén con desalojo LRU.
  - [`documents-embedding-timeout.test.mjs`](../../tests/documents-embedding-timeout.test.mjs): Comprueba que `EMBEDDING_TIMEOUT_MS` se aplica por lote y no a todo el PDF.
  - [`course-material-loader.test.mjs`](../../tests/course-material-loader.test.mjs): Cargador de material: `partId` por carpeta, omisión por nombre y unidad, reindexado de documentos sin embeddings (salvo con embeddings desactivados), clave enviada sin imprimirse, mensajes ante `401` o gestor inaccesible y patrón `unidad-N` de respaldo.
  - [`retrieval-quality.test.mjs`](../../tests/retrieval-quality.test.mjs): Evalúa la precisión del ranking híbrido y la fusión RRF frente a consultas directas y distractores.
  - [`rag-no-results.test.mjs`](../../tests/rag-no-results.test.mjs): Comprueba el comportamiento cuando una consulta documental no arroja coincidencias.
- **Inferencia y Runtime LLM**:
  - [`runtime-core.test.mjs`](../../tests/runtime-core.test.mjs): Verifica la validación de modelos contra vLLM (`/v1/models`), límites de tokens y prioridades de configuración.
  - [`gateway.test.mjs`](../../tests/gateway.test.mjs): Comprueba que `/api/chat` devuelve JSON controlado cuando la configuración del proveedor es inválida.
  - [`gateway-status.test.mjs`](../../tests/gateway-status.test.mjs): Evalúa la respuesta de `/api/health` ante caídas de proveedores subordinados.
- **Agentes JADE y Contratos C1/C2/C3**:
  - [`agents-gateway.test.mjs`](../../tests/agents-gateway.test.mjs): Pruebas exhaustivas de los contratos C1, C2 y C3 mediante servidores simulados en Node.js, cubriendo casos exitosos, códigos 400, 503 y 504.
  - [`agents-commands.test.mjs`](../../tests/agents-commands.test.mjs): Ejecuta `./comandos.fish` desde una copia temporal con `java`, `mvn` y `docker` simulados: ciclo de vida de los agentes, PID reutilizado, exportación desde `.env.local`, puerto 11434 ocupado y ayuda. Se omite si `fish` no está instalado; no cubre `material`.
- **Interfaz y Componentes**:
  - [`agents-ui.test.mjs`](../../tests/agents-ui.test.mjs): Inspección de contratos estáticos y propiedades de los componentes SMAE.
  - [`ui-admin.test.mjs`](../../tests/ui-admin.test.mjs): `/admin` y `/admin/estudiantes`: clave centralizada en `use-admin-token`, tarjetas de estado, panel de comandos, tabla de estudiantes y panel de contenidos del curso.
  - [`ui-student-chat.test.mjs`](../../tests/ui-student-chat.test.mjs): Paleta blanca y azul, validación de RUT en el cliente igual a la del servidor, encabezado, respuesta del chat, panel «Tu progreso» y ausencia de términos internos en la vista estudiantil.
  - [`ui-components.test.mjs`](../../tests/ui-components.test.mjs): Verificación de primitivas visuales.
  - [`rendered-html.test.mjs`](../../tests/rendered-html.test.mjs): Pruebas sobre la estructura HTML generada.
- **Estabilidad y Regresiones**:
  - [`stability-corrections.test.mjs`](../../tests/stability-corrections.test.mjs): Correcciones de casos de borde en llamadas concurrentes y persistencia.
  - [`regressions.test.mjs`](../../tests/regressions.test.mjs): Prevención de fallos detectados en revisiones previas.

### Carga de código TypeScript mediante Vite (`ssrLoadModule`)
Dado que el código fuente está escrito en TypeScript con alias de módulo (`@/*`), las pruebas no requieren una etapa previa de compilación en disco. Los archivos de prueba que cargan módulos TypeScript instancian un servidor Vite interno en modo middleware:

```javascript
const vite = await createServer({
  appType: "custom",
  configFile: false,
  root,
  resolve: { alias: { "@": root } },
  server: { middlewareMode: true },
});
```

A través de `vite.ssrLoadModule("/ruta/al/modulo.ts")`, el código TypeScript se transforma y se carga dinámicamente en memoria durante la ejecución de Node.js, garantizando rapidez y paridad exacta con el entorno de desarrollo.

### Comandos de ejecución
- Ejecutar pruebas con Node.js: `npm run test:node` (ejecuta `node --test tests/*.test.mjs`).
- Compilar y probar: `npm test` (ejecuta `npm run build && npm run test:node`).
- Verificación completa del gestor: `npm run verify` (ejecuta `npm run lint && npm run typecheck && npm test`).

## Referencias
- [`odd/tasks/smae-student-support-agents.md`](../../odd/tasks/smae-student-support-agents.md): Especificaciones funcionales S1–S7 y contratos C1, C2 y C3.
- [`docs/arquitectura/aha.md`](../arquitectura/aha.md): Arquitectura adaptativa AHA! y modelo conceptual de usuario.
- [`docs/arquitectura/bdis-mapek.md`](../arquitectura/bdis-mapek.md): Arquitectura BDIS y ciclo MAPE-K en los agentes.
- [`docs/arquitectura/stack.md`](../arquitectura/stack.md) y [`docs/arquitectura/estrategias.md`](../arquitectura/estrategias.md): Pila tecnológica y estrategias del sistema.
- [`agentes.md`](agentes.md): Dominios de código del sistema multi-agente JADE en `agentes/`.
- [`docs/operacion.md`](../operacion.md): Guía de operaciones, comandos, variables de entorno y diagnóstico.
- [`README.md`](../../README.md): Guía de despliegue y puesta en marcha del proyecto.
