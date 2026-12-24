# Arquitectura del sistema SMAE

Este documento describe la arquitectura técnica del Sistema Multi-Agente de apoyo Estudiantil (SMAE): componentes, despliegue en contenedores y procesos, contratos de integración HTTP (C1, C2 y C3), la secuencia completa de atención de consultas entre agentes JADE, el control de concurrencia y tiempos de espera, el comportamiento ante fallos y los límites de seguridad del sistema.

Para la correspondencia con el modelo AHA!, consúltese [aha.md](aha.md); para la estructura interna de creencias BDIS y ciclo MAPE-K, véase [bdis-mapek.md](bdis-mapek.md). Para la guía operativa de comandos, puertos y pruebas, véase [operacion.md](../operacion.md). El índice general se encuentra en [README.md](../README.md).

## 1. Contexto del sistema y puertos

SMAE articula la interacción entre el estudiante, la interfaz web del gestor, los modelos de inferencia y la plataforma multiagente JADE.

Los actores y componentes principales son:
- **Estudiante (Navegador en `/`)**: inicia sesión con su RUT (`smae_session`) y realiza consultas de estudio sin ver detalles internos de los agentes.
- **Administrador (Navegador en `/admin` y `/admin/estudiantes`)**: autenticado mediante `APP_TOKEN`, supervisa el estado técnico, prueba el LLM y los agentes con traza MAPE-K completa, administra el padrón de estudiantes y gestiona los documentos PDF por parte del curso.
- **Gestor web (`manager`)**: aplicación Next.js App Router ejecutada mediante vite/vinext. Proporciona las tres interfaces, administra las sesiones estudiantiles por RUT, gestiona documentos del curso (`smae-curso-principal`) y actúa de proxy hacia los agentes y vLLM.
- **vLLM**: motor de inferencia local para generación de lenguaje, compatible con la API de OpenAI.
- **Ollama**: servicio de inferencia ejecutado en CPU dedicado al cálculo de embeddings vectoriales para RAG. Solo durante `./comandos.fish material --gpu` se ejecuta temporalmente en la GPU, con vLLM detenido.
- **Pasarela HTTP de agentes (JADE Gateway)**: servidor HTTP incrustado en Java ([Entorno.java](../../agentes/src/main/java/Entorno.java)) que expone el contrato C1 (`/health`, `/dominio`, `/estudiantes/{id}/modelo`, `/consultas`) y despacha consultas a los agentes.
- **Agentes JADE**:
  - `orientador`: motor de adaptación AHA!, coordina la consulta, clasifica los enlaces del curso y decide las recomendaciones.
  - `modelo-estudiante`: modelo de usuario AHA!, mantiene el estado cognoscitivo del estudiante (conceptos conocidos, visitados y registro de accesos).
  - `tutor`: modelo de dominio AHA! y RAG, identifica conceptos curriculares y su parte del curso, resuelve guías adaptativas, consulta contexto documental al gestor y redacta la respuesta al estudiante.

```mermaid
flowchart TD
    Estudiante["Estudiante (Navegador /)<br/>Sesión RUT (smae_session)"]
    Admin["Administrador (/admin, /admin/estudiantes)<br/>Bearer APP_TOKEN"]
    Gestor["Gestor Web (Next.js / vinext)<br/>127.0.0.1:3000"]
    Pasarela["Pasarela HTTP Agentes (C1)<br/>Entorno.java<br/>127.0.0.1:8090"]
    vLLM["vLLM (GPU)<br/>127.0.0.1:8000"]
    Ollama["Ollama Embeddings (CPU)<br/>127.0.0.1:11434"]

    subgraph PlataformaJADE["Plataforma JADE (127.0.0.1:1099)"]
        Orientador["Agente orientador<br/>(Adaptación AHA!)"]
        ModeloEst["Agente modelo-estudiante<br/>(Modelo Usuario AHA!)"]
        Tutor["Agente tutor<br/>(Dominio AHA! + RAG)"]
    end

    Estudiante -->|"/api/session, /api/student/*"| Gestor
    Admin -->|"/api/admin/*, /api/agents/consulta, /api/chat"| Gestor
    Gestor -->|"C1: /consultas, /dominio, /estudiantes/{id}/modelo"| Pasarela
    Gestor -->|"Embeddings"| Ollama
    Pasarela -->|"O2A (FIFO)"| Orientador
    Orientador <-->|"ACL: QUERY_REF / INFORM"| ModeloEst
    Orientador <-->|"ACL: REQUEST / INFORM"| Tutor
    Tutor -->|"C2: POST /api/rag/search (partId)"| Gestor
    Tutor -->|"v1/chat/completions"| vLLM
    Orientador -->|"v1/chat/completions"| vLLM
```

### Puertos y variables de entorno

| Servicio / Componente | Puerto por defecto | Variable de entorno (override) | Ubicación en código / configuración |
|---|---|---|---|
| Gestor web Next.js | `3000` | `PORT` / `SMAE_MANAGER_URL` | [`lib/agents/config.ts`](../../lib/agents/config.ts), [`RagClient.java`](../../agentes/src/main/java/Agentes/RagClient.java) |
| vLLM (OpenAI API) | `8000` | `LLM_BASE_URL`, `VLLM_MODEL` | [`docker-compose.yml`](../../docker-compose.yml), [`LlmClient.java`](../../agentes/src/main/java/Agentes/LlmClient.java) |
| Ollama Embeddings | `11434` | `EMBEDDING_BASE_URL` | [`docker-compose.yml`](../../docker-compose.yml), [`comandos.fish`](../../comandos.fish) |
| Pasarela HTTP Agentes (C1) | `8090` | `SMAE_AGENTS_PORT`, `SMAE_AGENTS_HOST`, `SMAE_AGENTS_URL` | [`Entorno.java`](../../agentes/src/main/java/Entorno.java), [`lib/agents/config.ts`](../../lib/agents/config.ts) |
| Plataforma JADE | `1099` | `SMAE_JADE_PORT` | [`Entorno.java`](../../agentes/src/main/java/Entorno.java) |

## 2. Despliegue y procesos

El despliegue de SMAE combina contenedores Docker para los modelos pesados y procesos locales para la plataforma multiagente.

### Servicios Docker Compose

Definidos en [`docker-compose.yml`](../../docker-compose.yml) bajo el nombre de proyecto `smae` (`docker compose -p smae`):
- `vllm`: contenedor de inferencia GPU basado en `${VLLM_IMAGE:-vllm/vllm-openai:v0.29.0}` (`runtime: nvidia`, `ipc: host`). Ejecuta el modelo base (por defecto `RedHatAI/Qwen3.5-4B-quantized.w4a16`), configurado con `--dtype bfloat16`, `--language-model-only`, `--default-chat-template-kwargs '{"enable_thinking":false}'` (sin razonamiento oculto), `--gpu-memory-utilization 0.90`, `--max-model-len 8192`, `--kv-cache-dtype fp8`, `--max-num-seqs 1`, `--max-num-batched-tokens 2048`, `--compilation-config` (CUDA graphs solo en decodificación, tamaños 1, 2 y 4) y `--enable-prefix-caching`. El modelo, la memoria de GPU, el contexto, el KV cache, las secuencias, el lote y la compilación se sobrescriben con sus variables `VLLM_*` (ver [operacion.md](../operacion.md), sección 4). Enlaza el puerto `127.0.0.1:8000:8000`.
- `ollama`: contenedor de embeddings basado en `ollama/ollama:latest` forzado a CPU (`CUDA_VISIBLE_DEVICES: "-1"`, `OLLAMA_LLM_LIBRARY: "cpu_avx2"`, `OLLAMA_VULKAN: "false"`). Sirve el modelo `qwen3-embedding:4b` en `127.0.0.1:11434:11434`. El archivo [`docker-compose.ollama-gpu.yml`](../../docker-compose.ollama-gpu.yml) es un override temporal que solo usa `./comandos.fish material --gpu`: da a Ollama acceso a la GPU (`runtime: nvidia`, `CUDA_VISIBLE_DEVICES: "0"`) y anula `OLLAMA_LLM_LIBRARY`.
- **Volúmenes persistentes fijados**:
  - `llm-bridge_hf-cache`: volumen persistente para la caché de modelos de Hugging Face.
  - `llm-bridge_ollama-data`: volumen persistente para los modelos descargados por Ollama.
  Ambos conservan explícitamente sus nombres anteriores para reutilizar descargas locales previas sin duplicar almacenamiento.

### Procesos administrados por `comandos.fish`

El script [`comandos.fish`](../../comandos.fish) gestiona el ciclo de vida de los servicios:
- `./comandos.fish vllm [modelo]`: verifica que el puerto 11434 no esté retenido por un servicio local del sistema (ej. `ollama.service`), inicia Ollama y vLLM vía compose, espera sus endpoints de salud y sincroniza `LLM_MODEL` en `.env.local`.
- `./comandos.fish agentes`: compila el módulo `agentes/` (`mvn -q -f agentes/pom.xml -DskipTests package`) e inicia la JVM en segundo plano:
  ```fish
  nohup mvn -q -f agentes/pom.xml exec:java > .smae/agentes.log 2>&1 &
  ```
- `./comandos.fish agentes-stop`: localiza el proceso mediante `.smae/agentes.pid`, comprueba que la línea de comandos contenga `agentes/pom.xml`, envía señal `SIGTERM` y, tras un período de gracia de 15 segundos, escala a `SIGKILL` si no ha terminado.
- `./comandos.fish material [--gpu]`: sube los PDF de `material-curso/<unidad>/` al gestor con [`scripts/load-course-material.mjs`](../../scripts/load-course-material.mjs). Con `--gpu`, detiene vLLM, recrea Ollama con el override de GPU y al terminar restaura ambos (detalle en [operacion.md](../operacion.md), sección 8).
- **Archivos en `.smae/`**:
  - `.smae/agentes.pid`: almacena el identificador numérico de proceso activo de la JVM de agentes.
  - `.smae/agentes.log`: captura la salida estándar y errores del proceso Java.

## 3. Contratos de integración (C1, C2, C3)

La integración entre capas está formalizada en tres contratos HTTP desacoplados.

### C1: Pasarela de agentes (`Entorno.java`)

Implementada mediante `com.sun.net.httpserver.HttpServer`. Escucha en `SMAE_AGENTS_HOST:SMAE_AGENTS_PORT` (por defecto `127.0.0.1:8090`).

| Ruta | Método | Cuerpo / Parámetros | Respuesta `200` | Códigos de estado |
|---|---|---|---|---|
| `/health` | `GET` | Ninguno | `{ok: true, agents: [{name, role, ready}], domain: {course, concepts}}` | `200`, `503` |
| `/dominio` | `GET` | Ninguno | `CourseDomain`: `{course, parts: [{id, name, concepts: [{id, name}]}]}` | `200`, `405` |
| `/estudiantes/{studentId}/modelo` | `GET` | `studentId` en ruta (`^[A-Za-z0-9_-]{3,80}$`) | `StudentModel`: `{studentId, concepts: [{id, name, partId, linkClass, known, missing}], known, visited, log}` | `200`, `400`, `405`, `503` |
| `/estudiantes/{studentId}/modelo` | `DELETE` | `studentId` en ruta (`^[A-Za-z0-9_-]{3,80}$`) | `{studentId, reset: true}` ejecutado de forma serializada en el agente | `200`, `400`, `405`, `503`, `504` |
| `/consultas` | `POST` | `{studentId, question (1..4000), workspaceId, documentIds, history?}` (`history`: hasta 50 mensajes previos o `null`) | `{answer, concept: {id, name, partId} \| null, action, recommendation, concepts (con partId), sources, ragUsed, trace, consultation}` | `200`, `400`, `404`, `405`, `503`, `504`, `500` |

### C2: Búsqueda RAG/CAG por parte del curso en el Gestor (`app/api/rag/search/route.ts`)

Invocado por el agente `tutor` mediante [`RagClient.java`](../../agentes/src/main/java/Agentes/RagClient.java) sobre el espacio único del curso (`smae-curso-principal`).

| Aspecto | Detalle |
|---|---|
| **Método y ruta** | `POST /api/rag/search` |
| **Autenticación y cabeceras** | `Authorization: Bearer <APP_TOKEN>` (obligatoria si `APP_TOKEN` está configurado en el gestor; enviada por Java mediante `SMAE_APP_TOKEN`). Cabecera obligatoria `x-workspace-id`. |
| **Campos de petición** | `query` (string no vacío, 1..4000 caracteres), `partId` (string opcional que cumple `^[a-z0-9-]{1,40}$`), `documentIds` (string[] opcional). Un `documentIds` explícito restringe la búsqueda: dentro de la parte solo se usan los documentos seleccionados que pertenecen a ella, y si ninguno pertenece se aplica el fallback al curso sobre esa misma selección. |
| **Orden de recuperación** | 1. Si llega `partId` y esa parte tiene documentos en el espacio, ejecuta `buildKnowledgeContext(workspace, strategy, query, partIds)` usando la estrategia configurada en `/api/admin/knowledge` (`rag` o `cag`), con `scope: "part"`.<br/>2. Si la parte no tiene documentos o no se envía `partId`, ejecuta `buildKnowledgeContext(workspace, "rag", query, explicitIds)` sobre los documentos del curso con `scope: "course"`; `explicitIds` es `undefined` (todo el curso) solo si `documentIds` es `null` o falta, y un `documentIds` explícito sigue acotando el fallback.<br/>3. Si no hay documentos indexados en el curso, devuelve el cuerpo vacío con `scope: "none"`. |
| **Campos de respuesta (200)** | `context` (string), `sources` (array de `KnowledgeSource`), `embeddingUsed` (bool), `truncated` (bool), `strategy` (`"rag"` \| `"cag"`), `scope` (`"part"` \| `"course"` \| `"none"`), `partId` (string \| null). |
| **Códigos de estado** | `200` (éxito), `400` (espacio no válido, consulta inválida o `partId` mal formado), `401` (clave ausente o incorrecta), `500` (fallo interno en la recuperación). |

### C3 y rutas estudiantiles: Consultas en el Gestor

El gestor separa el acceso estudiantil del acceso administrativo:
- **Estudiante (`POST /api/student/consulta` y `GET /api/student/progress`)**: exige exclusivamente una sesión estudiantil activa mediante la cookie firmada `smae_session` (nunca `APP_TOKEN`). Envía `studentId` igual al RUT canónico (`12345678-5`) y `workspaceId: "smae-curso-principal"`. Transforma la respuesta de C1 en `StudentConsultaResponse` eliminando `trace`, `action` y cualquier nombre de agente, y construye `progress` por parte del curso. Los fallos 503 y 504 se traducen a mensajes neutros para el estudiante («El asistente no está disponible en este momento.» y «El asistente tardó demasiado en responder.»); cualquier otro fallo del gateway, incluidos sus 4xx, llega como `502` «El asistente no pudo procesar tu consulta en este momento.», sin reenviar el mensaje del gateway.
- **Administración (`POST /api/agents/consulta`, C3)**: exige `APP_TOKEN` (una sesión estudiantil no otorga acceso) y retransmite íntegramente el cuerpo JSON `200` de C1 (incluyendo la traza MAPE-K) para pruebas técnicas desde `/admin`.

## 4. Secuencia de una consulta de extremo a extremo

El diagrama muestra la ruta del estudiante (`app/page.tsx` llama a `POST /api/student/consulta`). La ruta C3 (`POST /api/agents/consulta`) es solo de administración (`APP_TOKEN`) y la usa `/admin` para probar los agentes; devuelve la respuesta de C1 completa, con la traza MAPE-K.

La coordinación de una consulta sigue el patrón `RequestPerformer` en [`AtenderConsultaPerformer.java`](../../agentes/src/main/java/Comportamientos/AtenderConsultaPerformer.java) del agente orientador.

```mermaid
sequenceDiagram
    autonumber
    actor Estudiante as Estudiante (Navegador)
    participant Gestor as Gestor (/api/student/consulta)
    participant Pasarela as Pasarela (/consultas)
    participant Despachador as Despachador FIFO (Entorno)
    participant Orientador as Agente orientador
    participant Modelo as Agente modelo-estudiante
    participant Tutor as Agente tutor
    participant RAG as Gestor RAG (/api/rag/search)
    participant vLLM as Motor vLLM

    Estudiante->>Gestor: POST /api/student/consulta (cookie smae_session)
    Gestor->>Pasarela: POST /consultas (C1)
    Pasarela->>Despachador: Encolar consulta (límite timeout)
    Despachador->>Orientador: O2A putO2AObject (ASYNC)

    Note over Orientador: Paso 0: AtenderConsultaPerformer inicia
    Orientador->>Modelo: ACL QUERY_REF (solicita modelo de usuario)
    Note over Modelo: Paso 1: InformarModeloServer (determinista)
    Modelo-->>Orientador: ACL INFORM (modeloPrevio + traza)

    Note over Orientador: Paso 2: Solicitar tutoría
    Orientador->>Tutor: ACL REQUEST (pregunta, modelo, espacio, docs)
    Note over Tutor: Paso 3: TutoriaServer (MAPE-K)
    alt Sin coincidencia léxica o modo llm
        Tutor->>vLLM: Inferencias analyze y plan (IDENTIFICAR_CONCEPTO)
        vLLM-->>Tutor: Concepto propuesto
    else Coincidencia léxica (lexica-primero, por defecto)
        Note over Tutor: Concepto identificado sin LLM
    end
    Tutor->>RAG: C2: POST /api/rag/search (si hay espacio documental)
    RAG-->>Tutor: Fragmentos documentales y fuentes
    Note over Tutor: Resuelve guía condicional contra modelo
    Tutor->>vLLM: Inferencia respuesta adaptada (answerLlm)
    vLLM-->>Tutor: Texto de respuesta pedagógica
    Tutor-->>Orientador: ACL INFORM (respuesta, conceptoId, fuentes, ragUsed, traza)

    Note over Orientador: Paso 4: Informar estudio de concepto
    Orientador->>Modelo: ACL INFORM (conceptoId, clase de enlace previa)
    Note over Modelo: Paso 5: RegistrarEstudioServer (MAPE-K)
    Note over Modelo: Regla AHA! determinista (sin LLM), bueno o neutral = REGISTRAR_ESTUDIO, malo = REGISTRAR_DUDA
    Note over Modelo: Mutación del modelo de usuario
    Modelo-->>Orientador: ACL INFORM (modeloActual + traza)

    Note over Orientador: Paso 6: Decidir recomendación (MAPE-K)
    Note over Orientador: Clasifica conceptos con motor AHA
    Orientador->>vLLM: Inferencias analyze y plan (RECOMENDAR_CONCEPTO / SUGERIR_PRERREQUISITO)
    vLLM-->>Orientador: Propuesta de recomendación
    Note over Orientador: Validación Alineación BDIS y mutación creencias
    Orientador->>Despachador: Completa el Future de la consulta
    Despachador-->>Pasarela: Entrega resultado JSON C1
    Pasarela-->>Gestor: HTTP 200 OK (cuerpo JSON C1)
    Note over Gestor: Elimina trace, action y nombres de agente (StudentConsultaResponse)
    Gestor-->>Estudiante: HTTP 200 OK (respuesta para el estudiante)
```

### Detalle de los pasos internos

1. **Paso 0 (`solicitarModelo`)**: `orientador` percibe la consulta, actualiza sus creencias e intenciones, descubre agentes en el DF y envía `QUERY_REF` a `modelo-estudiante`.
2. **Paso 1 (`recibirModelo`)**: `modelo-estudiante` procesa la petición de forma determinista (sin LLM) y responde `INFORM` con el estado cognoscitivo actual (`modeloPrevio`).
3. **Paso 2 (`solicitarTutoria`)**: `orientador` envía `REQUEST` a `tutor` con la pregunta, el identificador de estudiante, los identificadores documentales y los conceptos conocidos y visitados.
4. **Paso 3 (`recibirTutoria`)**: el agente `tutor` ejecuta su ciclo MAPE-K:
   - *Analyze/Plan*: identifica el concepto curricular. En el modo por defecto (`SMAE_TUTOR_IDENTIFICACION=lexica-primero`), si la pregunta coincide léxicamente con un concepto del dominio, lo resuelve sin LLM; si no hay coincidencia, o en modo `llm`, usa dos inferencias (`analyzeWithLlm` y `planWithLlm`) que proponen `IDENTIFICAR_CONCEPTO|<id>`.
   - *Execute*: valida el concepto contra el catálogo del curso vía `AlineacionBdis` (con recuperación léxica si el LLM falla). Consulta RAG a C2, resuelve los fragmentos condicionales de la guía curricular contra el modelo del estudiante y genera la respuesta final con `LlmClient.answerLlm`.
   - Envía `INFORM` de vuelta al `orientador` con la respuesta, el concepto identificado, las fuentes y si se usó RAG.
5. **Paso 4 (`informarEstudio`)**: `orientador` determina la clase de enlace AHA previa del concepto (`bueno`, `neutral` o `malo`) y envía `INFORM` a `modelo-estudiante`.
6. **Paso 5 (`recibirRegistro`)**: `modelo-estudiante` ejecuta su ciclo MAPE-K:
   - *Analyze/Plan*: texto determinista que nombra la regla AHA (`Regla AHA: concepto bueno -> REGISTRAR_ESTUDIO|<id>`), sin llamada al LLM.
   - *Execute*: `AlineacionBdis.decidirRegistro` aplica la regla clásica de AHA!: si el concepto era `malo` (prerrequisitos incumplidos), `REGISTRAR_DUDA` (se visita pero no genera conocimiento); si era `bueno` o `neutral`, `REGISTRAR_ESTUDIO` (incorpora los conceptos de `genera`). Si el mensaje no trae la clase de enlace, se calcula localmente. Actualiza el modelo de usuario y devuelve `INFORM` con el nuevo estado (`modeloActual`).
7. **Paso 6 (`decidirRecomendacion`)**: `orientador` clasifica todos los conceptos del curso con el modelo actualizado. Verifica que la consulta no haya sido cancelada, ejecuta MAPE-K para elegir la recomendación (`RECOMENDAR_CONCEPTO`, `SUGERIR_PRERREQUISITO` o `RESPONDER`) con dos inferencias (`analyzeWithLlm` y `planWithLlm`) y `AlineacionBdis` ajusta la acción si el plan propuesto contradice las reglas AHA. Confecciona el JSON de salida y completa el `CompletableFuture`.

En total, una consulta hace 3 llamadas al LLM cuando el tutor identifica léxicamente un concepto que no es `malo` (2 del orientador y la respuesta del tutor) y 5 cuando lo identifica con el LLM. Si el ganador léxico es `malo`, son 4 llamadas: analyze y plan del tutor para confirmarlo y analyze y plan del orientador, sin respuesta LLM. Estos totales suponen que el orientador decide con el LLM (`SMAE_DECISION_AHA=llm`, o `reglas-primero` con varios conceptos buenos para elegir); cuando la regla AHA decide, el orientador no llama al LLM y la consulta hace 2 llamadas menos. El detalle de las reglas está en [aha.md](aha.md) y [bdis-mapek.md](bdis-mapek.md).

## 5. Concurrencia y tiempos de espera

SMAE gestiona la concurrencia desacoplando la recepción HTTP del procesamiento en los agentes.

### Despachador FIFO mono-hilo

En [`Entorno.java`](../../agentes/src/main/java/Entorno.java), las peticiones entrantes son atendidas por un ejecutor HTTP de hilos virtuales (campo `hilosHttp`, `Executors.newVirtualThreadPerTaskExecutor()`). Sin embargo, el procesamiento en JADE se centraliza en el campo `despachador`: un `Executors.newSingleThreadExecutor` con un único hilo daemon llamado `smae-despachador`.
- Cada consulta encola una tarea en el despachador FIFO.
- El despachador entrega la consulta al agente `orientador` mediante O2A (`orientador.putO2AObject(consulta, AgentController.ASYNC)`) y bloquea su hilo esperando la resolución del `CompletableFuture` hasta que la consulta termine o se agote su plazo.
- Este diseño garantiza ejecución estrictamente secuencial, previniendo condiciones de carrera sobre el modelo de usuario y las creencias de los agentes.

### Tiempos de espera configurados

- `SMAE_CONSULTA_TIMEOUT_MS` (por defecto `120000` ms / 120 s): plazo máximo que la pasarela espera la respuesta de los agentes antes de cancelar la consulta y retornar `504 Gateway Timeout`.
- `SMAE_AGENTS_TIMEOUT_MS` (por defecto `130000` ms / 130 s): tiempo límite configurado en el cliente del gestor ([`lib/agents/config.ts`](../../lib/agents/config.ts)). El margen adicional de 10 segundos permite que el error 504 generado por la propia pasarela llegue limpiamente al estudiante antes de que el proxy aborte la conexión.
- **Timeout del cliente LLM**: `Duration.ofSeconds(60)` fijado en [`LlmClient.java`](../../agentes/src/main/java/Agentes/LlmClient.java).
- **Timeout del cliente RAG**: `Duration.ofSeconds(30)` fijado en [`RagClient.java`](../../agentes/src/main/java/Agentes/RagClient.java).

### Cancelación y descarte de respuestas tardías

Cuando una consulta supera `SMAE_CONSULTA_TIMEOUT_MS`:
1. El hilo HTTP marca `consulta.cancelar()` y envía HTTP 504.
2. `AtenderConsultaPerformer` revisa periódicamente `consulta.estaCancelada()` en su método `action()` y antes de las llamadas a inferencia del paso 6. Si detecta cancelación, ejecuta `abandonar()` y finaliza su ejecución para no desperdiciar cómputo.
3. Si un agente subordinado (como `tutor`) completa su tarea con retraso e intenta enviar un mensaje ACL atrasado, el comportamiento cíclico [`DescartarRespuestasTardias.java`](../../agentes/src/main/java/Comportamientos/DescartarRespuestasTardias.java) del orientador filtra y descarta cualquier mensaje cuyo `conversationId` no coincida con la consulta activa en curso, evitando que respuestas residuales contaminen consultas futuras.

## 6. Comportamiento ante fallos

| Caso de fallo | Capa que falla | Comportamiento en agentes JADE | Respuesta pasarela C1 | Respuesta proxy C3 | Impacto para el estudiante |
|---|---|---|---|---|---|
| **vLLM caído o inaccesible** | Motor de inferencia | `LlmClient` captura excepción y retorna `"ERROR"`. Los agentes recurren a `AlineacionBdis`: tutor usa identificación léxica y respuesta determinista de la guía curricular; orientador y modelo aplican reglas deterministas AHA. | `200 OK` con respuesta generada mediante la guía del curso y traza explicativa. | `200 OK` (retransmisión). | Recibe explicación funcional basada en la guía del curso sin lenguaje generativo. |
| **Gestor / RAG caído o lento** | Gestor web en C2 | `RagClient` agota timeout (30 s) o captura error de conexión y retorna `Resultado.sinRag(...)`. El tutor continúa generando la respuesta adaptativa prescindiendo del contexto documental. | `200 OK` con `ragUsed: false`, `sources: []` y nota en traza. | `200 OK` (retransmisión). | Recibe respuesta adaptada a su nivel, pero sin citas ni fragmentos de documentos PDF. |
| **Token incorrecto o ausente** | Autenticación en C2 o C3 | - En C3: gestor rechaza directamente con 401.<br/>- En C2: gestor responde 401 a `RagClient`; el tutor degrada grácilmente a `ragUsed: false`. | - En C3: no se alcanza C1.<br/>- En C2: C1 responde `200 OK` sin RAG. | - En C3: `401 Unauthorized`.<br/>- En C2: `200 OK`. | - En C3: el navegador solicita clave de acceso válida.<br/>- En C2: respuesta sin documentos. |
| **Agentes caídos o no listos** | Pasarela o plataforma JADE | - Si la JVM no corre: conexión rechazada.<br/>- Si corre pero falta algún agente: `agentesListos()` es falso. | `503 Service Unavailable` (`"Los agentes aún no están listos."`). | `503 Service Unavailable` (`"Los agentes no están disponibles. Inícialos con ./comandos.fish agentes."`). | Notificación de servicio no disponible con sugerencia de comando de inicio. |
| **Timeout de consulta (> 120 s)** | Procesamiento lento en agentes | Se activa `consulta.cancelar()`. El orientador abandona la consulta y `DescartarRespuestasTardias` purga mensajes residuales. | `504 Gateway Timeout` (`"Los agentes no respondieron dentro de 120000 ms."`). | `504 Gateway Timeout`. | Mensaje indicando que los agentes tardaron demasiado en responder. |
| **Entrada inválida** | Validación de parámetros | - En C3: gestor valida `studentId` y `question`.<br/>- En C1: pasarela valida tamaño (<= 256 KB), JSON y tipos. | `400 Bad Request` con mensaje de campo inválido. | `400 Bad Request` (local o retransmitido de C1). | Mensaje de error detallando la restricción incumplida del parámetro. |

## 7. Límites de seguridad

El diseño de seguridad de SMAE se fundamenta en el aislamiento de interfaces y la delegación de autenticación.

### Separación de autenticación: `APP_TOKEN` frente a sesión estudiantil por RUT

- **Rutas de administración (`/api/admin/**`, `/api/chat`, `/api/agents/consulta`, `/api/health`) y C2 (`/api/rag/search`)**: protegidas mediante `APP_TOKEN` (`Authorization: Bearer <APP_TOKEN>` o `x-app-token`). Una cookie de sesión estudiantil nunca autoriza rutas administrativas.
- **Rutas de estudiante (`/api/session`, `/api/student/consulta`, `/api/student/progress`, `/api/student/history`)**: protegidas exclusivamente por la cookie `HttpOnly` `smae_session` (`SameSite=Lax`, `Path=/`, `Max-Age` configurable con `SMAE_SESSION_TTL_SECONDS`, por defecto 28800 s, y atributo `Secure` bajo HTTPS o `x-forwarded-proto: https`). El token tiene el formato `base64url(rut).expiresAtSeconds.sessionId.base64url(sig)` y se firma con HMAC-SHA-256 mediante Web Crypto (`crypto.subtle`) usando `SMAE_SESSION_SECRET` (o un secreto aleatorio por proceso con advertencia en consola si no se define). La verificación comprueba la firma en tiempo constante, la vigencia temporal, que el `sessionId` siga registrado en el servidor y que el estudiante exista y permanezca activo en el almacén. El registro de sesiones usa el puerto `sessions` de `lib/storage` (tabla `sessions` en D1, o memoria si no hay binding `DB`): cerrar sesión revoca esa sesión, y desactivar o eliminar a un estudiante revoca todas las suyas, por lo que una cookie antigua nunca revive al reactivar o volver a crear el mismo RUT. Eliminar a un estudiante también reinicia su progreso en los agentes (`progressReset` en la respuesta). Con D1 y un `SMAE_SESSION_SECRET` fijo, las sesiones sobreviven a un reinicio del gestor; sin `SMAE_SESSION_SECRET`, cada proceso genera un secreto nuevo y un reinicio invalida todas las cookies. `APP_TOKEN` nunca autoriza rutas estudiantiles.
- **Rutas de administración sin `APP_TOKEN`**: solo responden a peticiones locales (`isLocalRequest` en `lib/http/request.ts`: host de loopback, y `cf-connecting-ip` o `x-forwarded-for`, si vienen, con una dirección de loopback; el servidor de desarrollo añade `cf-connecting-ip` de loopback a las peticiones locales). Una petición por el túnel de Cloudflare recibe `401`. `GET /api/config` sin autorización solo informa `{"authRequired":true}`.
- **Debilidad del RUT como única credencial**: dado que el RUT es un identificador público y no un secreto, este mecanismo solo es apropiado para pruebas controladas y demostraciones académicas; en producción debe añadirse un factor secreto (contraseña u OTP).
- `SMAE_APP_TOKEN`: variable consumida por el cliente Java `RagClient`. El script `comandos.fish` exporta automáticamente el valor de `APP_TOKEN` hacia `SMAE_APP_TOKEN` al arrancar los agentes, permitiendo que el tutor se autentique contra `/api/rag/search`.

### Enlace predeterminado a 127.0.0.1 (Loopback)

Todos los servicios y pasarelas de la arquitectura se enlazan de forma predeterminada exclusivamente a la interfaz local `127.0.0.1`:
- Gestor web: `127.0.0.1:3000`
- Pasarela HTTP de agentes: `127.0.0.1:8090` (`SMAE_AGENTS_HOST="127.0.0.1"`)
- Plataforma JADE: `127.0.0.1:1099` (`Profile.LOCAL_HOST="127.0.0.1"`)
- vLLM en contenedor: puerto publicado `127.0.0.1:8000:8000`
- Ollama en contenedor: puerto publicado `127.0.0.1:11434:11434`

### Ausencia de autenticación en la pasarela HTTP de agentes

La pasarela incrustada en `Entorno.java` **no cuenta con autenticación propia**: cualquier cliente que alcance la dirección `http://127.0.0.1:8090/consultas` puede enviar consultas y desencadenar computación en los agentes sin presentar ningún token. La seguridad del sistema confía enteramente en:
1. El aislamiento en la interfaz loopback (`127.0.0.1`), impidiendo el acceso desde fuera de la máquina anfitriona.
2. El gestor web como único punto de entrada expuesto a los usuarios, encargado de validar la identidad y el token antes de cursar peticiones hacia C1.

### Consecuencias de configurar `SMAE_AGENTS_HOST=0.0.0.0`

Si se modifica la configuración para que la pasarela escuche en todas las interfaces de red (`SMAE_AGENTS_HOST=0.0.0.0`):
- **Exposición no autenticada**: cualquier nodo de la red local o externa con acceso al puerto 8090 podrá enviar consultas directamente a `/consultas`.
- **Riesgo de denegación de servicio**: debido al despachador FIFO mono-hilo, un tercero podría monopolizar la pasarela encolando consultas masivas, bloqueando la atención a los estudiantes legítimos.
- **Consumo no controlado de inferencia**: atacantes podrían usar el motor vLLM anfitrión para inferencia gratuita sin pasar por los controles del gestor.
- **Acceso y alteración del modelo de estudiante**: se podrían consultar o alterar los historiales y estados cognoscitivos de cualquier identificador de estudiante arbitrario.

Por tanto, `SMAE_AGENTS_HOST` solo debe ser diferente de `127.0.0.1` si se interpone una capa externa de autenticación o un cortafuegos estricto.

## Referencias

- Punto de entrada y pasarela C1: [`Entorno.java`](../../agentes/src/main/java/Entorno.java)
- Coordinación de consulta en orientador: [`AtenderConsultaPerformer.java`](../../agentes/src/main/java/Comportamientos/AtenderConsultaPerformer.java)
- Descarte de respuestas tardías: [`DescartarRespuestasTardias.java`](../../agentes/src/main/java/Comportamientos/DescartarRespuestasTardias.java)
- Servidor de tutoría y RAG: [`TutoriaServer.java`](../../agentes/src/main/java/Comportamientos/TutoriaServer.java)
- Servidor de modelo de usuario: [`RegistrarEstudioServer.java`](../../agentes/src/main/java/Comportamientos/RegistrarEstudioServer.java) y [`InformarModeloServer.java`](../../agentes/src/main/java/Comportamientos/InformarModeloServer.java)
- Clientes HTTP en Java: [`LlmClient.java`](../../agentes/src/main/java/Agentes/LlmClient.java) y [`RagClient.java`](../../agentes/src/main/java/Agentes/RagClient.java)
- Endpoint C2 en el gestor: [`app/api/rag/search/route.ts`](../../app/api/rag/search/route.ts)
- Proxy C3 en el gestor: [`app/api/agents/consulta/route.ts`](../../app/api/agents/consulta/route.ts)
- Cliente TypeScript para C1: [`lib/agents/client.ts`](../../lib/agents/client.ts) y [`lib/agents/config.ts`](../../lib/agents/config.ts)
- Configuración de contenedores: [`docker-compose.yml`](../../docker-compose.yml)
- Script de operaciones: [`comandos.fish`](../../comandos.fish)
- Override de GPU para la carga de material: [`docker-compose.ollama-gpu.yml`](../../docker-compose.ollama-gpu.yml)
- Documentación complementaria: [aha.md](aha.md), [bdis-mapek.md](bdis-mapek.md), [stack.md](stack.md), [estrategias.md](estrategias.md), [operacion.md](../operacion.md), [README.md](../README.md), [KNOWN_LIMITATIONS.md](../KNOWN_LIMITATIONS.md) y [SCALING_MULTI_AGENT.md](../SCALING_MULTI_AGENT.md)
