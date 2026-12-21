# Diagramas de comunicación entre módulos y agentes

Este documento reúne, en un solo lugar, los diagramas de **cómo se comunican los módulos de SMAE y qué información intercambian**: los procesos y sus puertos, los módulos del gestor, los tres agentes JADE y sus mensajes ACL, los flujos principales (consulta, inicio de sesión, progreso, carga de material, administración y salud) y dónde vive cada dato. Todos los diagramas están en Mermaid y se renderizan en GitHub.

Los documentos de detalle siguen siendo la referencia: [sistema.md](sistema.md) (contratos C1, C2 y C3, tiempos de espera y fallas), [dominios/gestor.md](../dominios/gestor.md), [dominios/agentes.md](../dominios/agentes.md), [aha.md](aha.md) y [bdis-mapek.md](bdis-mapek.md). El despliegue en macOS se explica en [ramas/feat-smae-macos-ollama.md](../ramas/feat-smae-macos-ollama.md).

## Índice

1. [Vista de contexto: actores, procesos y puertos](#1-vista-de-contexto-actores-procesos-y-puertos)
2. [Despliegue: Linux frente a macOS](#2-despliegue-linux-frente-a-macos)
3. [Mapa de comunicación entre módulos](#3-mapa-de-comunicación-entre-módulos)
4. [Comunicación entre los agentes (mensajes ACL)](#4-comunicación-entre-los-agentes-mensajes-acl)
5. [Dentro de un agente: BDIS y MAPE-K](#5-dentro-de-un-agente-bdis-y-mape-k)
6. [Flujo de una consulta del estudiante con sus datos](#6-flujo-de-una-consulta-del-estudiante-con-sus-datos)
7. [Inicio de sesión, historial y progreso](#7-inicio-de-sesión-historial-y-progreso)
8. [Carga del material del curso (ingesta RAG)](#8-carga-del-material-del-curso-ingesta-rag)
9. [Búsqueda RAG/CAG que pide el tutor (C2)](#9-búsqueda-ragcag-que-pide-el-tutor-c2)
10. [Administración: eliminar un estudiante y reiniciar su modelo](#10-administración-eliminar-un-estudiante-y-reiniciar-su-modelo)
11. [Salud del sistema (`/api/health`)](#11-salud-del-sistema-apihealth)
12. [Dónde vive cada dato](#12-dónde-vive-cada-dato)
13. [Ciclo de vida de los procesos en macOS](#13-ciclo-de-vida-de-los-procesos-en-macos)
14. [Resumen de canales de comunicación](#14-resumen-de-canales-de-comunicación)

## 1. Vista de contexto: actores, procesos y puertos

Hay cinco procesos, todos enlazados a `127.0.0.1`. El navegador solo habla con el gestor; el gestor es el único que habla con la pasarela de agentes, y el tutor es el único agente que vuelve a llamar al gestor (para el RAG).

```mermaid
flowchart LR
    subgraph Usuarios
        EST["Estudiante<br/>navegador en /"]
        ADM["Administrador<br/>navegador en /admin"]
    end

    subgraph Maquina["Equipo anfitrión, todo en 127.0.0.1"]
        GES["Gestor web<br/>Next.js con vinext<br/>:3000"]
        subgraph JVM["JVM de agentes"]
            PAS["Pasarela HTTP C1<br/>Entorno.java<br/>:8090"]
            JADE["Plataforma JADE<br/>:1099<br/>orientador, modelo-estudiante, tutor"]
        end
        LLM["Servidor LLM<br/>API OpenAI<br/>:8000"]
        EMB["Ollama embeddings<br/>qwen3-embedding:4b<br/>:11434"]
        DB[("Almacenamiento del gestor<br/>D1 o memoria")]
        ARCH[("agentes/data/<br/>modelos-estudiantes.json")]
    end

    EST -- "HTTPS o túnel<br/>cookie smae_session" --> GES
    ADM -- "Bearer APP_TOKEN" --> GES
    GES -- "C1 HTTP JSON" --> PAS
    PAS -- "O2A" --> JADE
    JADE -- "C2 POST /api/rag/search" --> GES
    JADE -- "/v1/chat/completions" --> LLM
    GES -- "/v1/chat/completions<br/>solo /api/chat" --> LLM
    GES -- "/api/embed" --> EMB
    GES --- DB
    JADE --- ARCH
```

| Proceso | Puerto | Lo inicia |
|---|---|---|
| Gestor web | `3000` | `npm run dev` |
| Pasarela C1 (dentro de la JVM) | `8090` | `./comandos.fish agentes` |
| Plataforma JADE (dentro de la JVM) | `1099` | `./comandos.fish agentes` |
| Servidor LLM (vLLM o `vllm-metal`) | `8000` | `./comandos.fish vllm` |
| Ollama (embeddings) | `11434` | `./comandos.fish vllm` o `./comandos.fish embeddings` |

## 2. Despliegue: Linux frente a macOS

La topología lógica es la misma; cambia cómo corren el LLM y Ollama. En Linux son contenedores Docker con CUDA; en macOS son procesos nativos con Metal administrados por `comandos.fish` con archivos PID.

```mermaid
flowchart TB
    subgraph LINUX["Linux con NVIDIA, rama base"]
        direction TB
        L_CF["comandos.fish"] -->|"docker compose -p smae"| L_V["Contenedor vllm<br/>vllm/vllm-openai v0.29.0<br/>Qwen3.5-4B W4A16<br/>CUDA, :8000"]
        L_CF -->|"docker compose -p smae"| L_O["Contenedor ollama<br/>CPU, :11434"]
        L_CF -->|"nohup mvn exec:java"| L_A["JVM de agentes<br/>:8090 y :1099"]
        L_N["npm run dev"] --> L_G["Gestor :3000"]
    end

    subgraph MAC["macOS Apple Silicon, rama feat/smae-macos-ollama"]
        direction TB
        M_CF["comandos.fish<br/>modo Darwin"] -->|"nohup vllm serve<br/>.smae/vllm.pid"| M_V["vllm-metal v0.35.0<br/>Qwen3.5-9B MLX 4-bit<br/>Metal, :8000"]
        M_CF -->|"nohup ollama serve<br/>.smae/ollama.pid<br/>o reutiliza uno externo"| M_O["Ollama nativo<br/>Metal, :11434"]
        M_CF -->|"JAVA_HOME de openjdk@25<br/>nohup mvn exec:java"| M_A["JVM de agentes<br/>:8090 y :1099"]
        M_N["npm run dev"] --> M_G["Gestor :3000"]
        SSH["Portátil<br/>ssh -L 3000:127.0.0.1:3000"] -.->|"túnel SSH"| M_G
        TMUX["tmux"] -.->|"mantiene vivos los procesos"| M_CF
    end
```

## 3. Mapa de comunicación entre módulos

Este diagrama muestra los módulos del gestor (`app/api/*` y `lib/*`), los paquetes Java de los agentes y los servicios externos, con el protocolo de cada flecha.

```mermaid
flowchart LR
    subgraph UI["Interfaces, navegador"]
        P_EST["app/page.tsx<br/>components/student"]
        P_ADM["app/admin/page.tsx<br/>components/admin, components/smae"]
        P_EADM["app/admin/estudiantes<br/>components/admin"]
    end

    subgraph RUTAS["Rutas app/api"]
        R_SES["/api/session"]
        R_SC["/api/student/consulta"]
        R_SP["/api/student/progress"]
        R_SH["/api/student/history"]
        R_AC["/api/agents/consulta C3"]
        R_CHAT["/api/chat"]
        R_HEALTH["/api/health"]
        R_DOCS["/api/admin/documents"]
        R_COURSE["/api/admin/course"]
        R_KNOW["/api/admin/knowledge"]
        R_STU["/api/admin/students"]
        R_RAG["/api/rag/search C2"]
    end

    subgraph LIB["Módulos lib"]
        M_HTTP["lib/http<br/>isAuthorized, isLocalRequest"]
        M_SESS["lib/session<br/>cookie HMAC"]
        M_STUD["lib/students<br/>RUT, PIN"]
        M_COURSE["lib/course<br/>estrategia, progreso"]
        M_DOCS["lib/documents<br/>PDF, chunks, RRF, CAG"]
        M_EMB["lib/embeddings"]
        M_LLM["lib/llm"]
        M_AG["lib/agents<br/>cliente C1"]
        M_STO["lib/storage<br/>puertos D1 o memoria"]
    end

    subgraph JAVA["agentes/ Java"]
        J_ENT["Entorno<br/>pasarela y despachador"]
        J_AG["Agentes<br/>orientador, modelo-estudiante, tutor"]
        J_COMP["Comportamientos<br/>MAPE-K"]
        J_AHA["Aha<br/>dominio, motor, AlineacionBdis"]
        J_CLI["LlmClient, RagClient"]
    end

    EXT_LLM["Servidor LLM :8000"]
    EXT_EMB["Ollama :11434"]

    P_EST -->|"fetch JSON + cookie"| R_SES & R_SC & R_SP & R_SH
    P_ADM -->|"fetch JSON + Bearer"| R_AC & R_CHAT & R_HEALTH & R_KNOW & R_COURSE
    P_EADM -->|"fetch JSON o multipart + Bearer"| R_STU & R_DOCS

    R_SES --> M_SESS & M_STUD
    R_SC --> M_SESS & M_AG & M_COURSE & M_STO
    R_SP --> M_SESS & M_AG & M_COURSE
    R_SH --> M_SESS & M_STO
    R_AC --> M_HTTP & M_AG
    R_CHAT --> M_HTTP & M_DOCS & M_LLM
    R_HEALTH --> M_HTTP & M_LLM & M_EMB & M_AG
    R_DOCS --> M_HTTP & M_DOCS & M_AG
    R_COURSE --> M_AG & M_DOCS
    R_KNOW --> M_COURSE
    R_STU --> M_STUD & M_SESS & M_AG
    R_RAG --> M_HTTP & M_COURSE & M_DOCS

    M_SESS --> M_STO
    M_STUD --> M_STO
    M_COURSE --> M_STO
    M_DOCS --> M_STO & M_EMB

    M_LLM -->|"HTTP /v1/chat/completions"| EXT_LLM
    M_EMB -->|"HTTP /api/embed"| EXT_EMB
    M_AG -->|"HTTP C1"| J_ENT

    J_ENT -->|"O2A Consulta"| J_AG
    J_AG --> J_COMP
    J_COMP --> J_AHA & J_CLI
    J_CLI -->|"HTTP /v1/chat/completions"| EXT_LLM
    J_CLI -->|"HTTP C2"| R_RAG
```

## 4. Comunicación entre los agentes (mensajes ACL)

Los tres agentes viven en la misma plataforma JADE y se descubren por el Directorio Facilitador (DF), con el servicio `SMAE-apoyo-estudiantil`. El orientador es el único que inicia conversaciones; los otros dos solo responden. Todos los mensajes llevan el mismo `conversationId` (`consulta-<uuid>`) y un `reply-with` único por paso; el contenido es JSON.

```mermaid
flowchart LR
    ENT["Entorno<br/>despachador FIFO"]
    DF[("DF<br/>SMAE-apoyo-estudiantil")]

    subgraph JADE["Plataforma JADE"]
        OR["orientador<br/>tipo adaptacion<br/>AtenderConsultaPerformer"]
        ME["modelo-estudiante<br/>tipo modelo-usuario<br/>InformarModeloServer<br/>RegistrarEstudioServer"]
        TU["tutor<br/>tipo dominio<br/>TutoriaServer"]
    end

    ENT -- "O2A putO2AObject<br/>Consulta: studentId, question,<br/>workspaceId, documentIds, history<br/>o Consulta.reinicio" --> OR
    OR -. "busca agentes" .-> DF
    ME -. "se registra" .-> DF
    TU -. "se registra" .-> DF

    OR -- "1. QUERY_REF<br/>consultation, studentId" --> ME
    ME -- "2. INFORM<br/>studentId, known, visited, log, trace" --> OR

    OR -- "3. REQUEST<br/>consultation, studentId, question,<br/>workspaceId, documentIds,<br/>known, visited, history" --> TU
    TU -- "4. INFORM<br/>answer, conceptId, sources,<br/>ragUsed, trace" --> OR

    OR -- "5. INFORM<br/>consultation, studentId,<br/>conceptId, linkClass" --> ME
    ME -- "6. INFORM<br/>modelo actualizado, registro,<br/>trace" --> OR

    OR -- "REQUEST de reinicio<br/>action REINICIAR_MODELO, studentId" --> ME
    ME -- "INFORM studentId, reset true" --> OR

    OR -- "CompletableFuture<br/>JSON de respuesta C1" --> ENT
```

| Paso | De → a | Performativa | Contenido JSON | Comportamiento que atiende | ¿Usa LLM? |
|---|---|---|---|---|---|
| 1 | orientador → modelo-estudiante | `QUERY_REF` | `consultation`, `studentId` | `InformarModeloServer` | No |
| 2 | modelo-estudiante → orientador | `INFORM` (o `FAILURE`) | `studentId`, `known`, `visited`, `log`, `trace` | `AtenderConsultaPerformer` paso 1 | No |
| 3 | orientador → tutor | `REQUEST` | `consultation`, `studentId`, `question`, `workspaceId`, `documentIds`, `known`, `visited`, `history?` | `TutoriaServer` | 1 o 3 llamadas |
| 4 | tutor → orientador | `INFORM` (o `FAILURE`) | `answer`, `conceptId`, `sources`, `ragUsed`, `trace` | `AtenderConsultaPerformer` paso 3 | — |
| 5 | orientador → modelo-estudiante | `INFORM` | `consultation`, `studentId`, `conceptId`, `linkClass` | `RegistrarEstudioServer` | No (regla AHA!) |
| 6 | modelo-estudiante → orientador | `INFORM` (o `FAILURE`) | modelo actualizado + `registro` (`REGISTRAR_ESTUDIO` o `REGISTRAR_DUDA`) + `trace` | `AtenderConsultaPerformer` paso 5 | — |
| — | orientador (paso 6) | — | decide `RECOMENDAR_CONCEPTO`, `SUGERIR_PRERREQUISITO` o `RESPONDER` | `AtenderConsultaPerformer` | 2 llamadas |
| Reinicio | orientador ↔ modelo-estudiante | `REQUEST` / `INFORM` | `action: REINICIAR_MODELO`, `studentId` / `studentId`, `reset: true` | `InformarModeloServer` | No |

Los pasos 5 y 6 se omiten si el tutor no identificó un concepto. Un mensaje que llega con un `conversationId` de una consulta ya cerrada lo consume `DescartarRespuestasTardias` del orientador.

### Pasos del orquestador

```mermaid
stateDiagram-v2
    direction LR
    [*] --> S0: Consulta por O2A
    S0: 0 solicitarModelo
    S1: 1 recibirModelo
    S2: 2 solicitarTutoria
    S3: 3 recibirTutoria
    S4: 4 informarEstudio
    S5: 5 recibirRegistro
    S6: 6 decidirRecomendacion
    S7: 7 fin
    S0 --> S1: QUERY_REF o REQUEST de reinicio
    S1 --> S7: reinicio confirmado
    S1 --> S2: INFORM modelo previo
    S2 --> S3: REQUEST al tutor
    S3 --> S4: hay concepto
    S3 --> S6: sin concepto
    S4 --> S5: INFORM conceptId y linkClass
    S5 --> S6: INFORM modelo actual
    S6 --> S7: completa el Future
    S7 --> [*]: el receptor O2A vuelve a escuchar
```

## 5. Dentro de un agente: BDIS y MAPE-K

Cada agente hereda de `BDIAgent`. Sus comportamientos MAPE-K leen un mensaje (Monitor), lo interpretan (Analyze), proponen una acción con forma `SKILL|argumento` (Plan) y `AlineacionBdis` la valida contra las reglas AHA! antes de ejecutarla (Execute). La traza de cada fase viaja de vuelta en el campo `trace` del mensaje ACL y termina en la respuesta C1.

```mermaid
flowchart LR
    MSG["Mensaje ACL entrante<br/>JSON"] --> MON["Monitor<br/>filtra por performativa<br/>y conversationId"]
    MON --> BEL[("Beliefs<br/>curso, consulta en curso,<br/>modelo, historial acotado")]
    BEL --> ANA["Analyze<br/>LLM o regla determinista"]
    ANA --> PLA["Plan<br/>LLM propone SKILL|arg"]
    PLA --> ALI{"AlineacionBdis<br/>¿plan válido según AHA!?"}
    ALI -- "sí" --> EXE["Execute<br/>aplica la skill"]
    ALI -- "no o LLM caído" --> REG["Regla de respaldo<br/>determinista"] --> EXE
    EXE --> INT[("Intentions<br/>skill elegida")]
    EXE --> OUT["Respuesta ACL<br/>INFORM con trace"]
    EXE --> BEL
    LLMX["LlmClient<br/>/v1/chat/completions"] -.-> ANA
    LLMX -.-> PLA
```

| Agente | Skills | Fases con LLM |
|---|---|---|
| orientador | `RECOMENDAR_CONCEPTO|<id>`, `SUGERIR_PRERREQUISITO|<id>`, `RESPONDER` | Analyze y Plan del paso 6 (2 llamadas). |
| modelo-estudiante | `INFORMAR_MODELO`, `REGISTRAR_ESTUDIO|<id>`, `REGISTRAR_DUDA|<id>` | Ninguna (regla AHA! determinista). |
| tutor | `IDENTIFICAR_CONCEPTO|<id>` | Respuesta siempre; Analyze y Plan solo si la identificación léxica no encuentra un único concepto. |

## 6. Flujo de una consulta del estudiante con sus datos

A diferencia de la secuencia de [sistema.md](sistema.md#4-secuencia-de-una-consulta-de-extremo-a-extremo), este diagrama destaca **qué datos** lleva cada mensaje y dónde se guardan.

```mermaid
sequenceDiagram
    autonumber
    actor E as Estudiante
    participant UI as app/page.tsx
    participant SC as /api/student/consulta
    participant ST as lib/storage chatHistory
    participant AC as lib/agents cliente C1
    participant EN as Entorno :8090
    participant OR as orientador
    participant ME as modelo-estudiante
    participant TU as tutor
    participant RG as /api/rag/search
    participant L as LLM :8000

    E->>UI: escribe la pregunta
    UI->>SC: POST question, cookie smae_session
    SC->>SC: readSessionFromRequest devuelve el RUT
    SC->>ST: list(rut)
    ST-->>SC: últimos turnos del chat
    SC->>AC: sendConsulta
    AC->>EN: POST /consultas con studentId=RUT, question, workspaceId=smae-curso-principal, documentIds=null, history
    EN->>EN: valida y encola en el despachador FIFO
    EN->>OR: O2A Consulta con número y conversationId
    OR->>ME: QUERY_REF studentId
    ME-->>OR: INFORM known, visited, log
    OR->>TU: REQUEST question, known, visited, history
    alt sin coincidencia léxica única
        TU->>L: analyze y plan para identificar el concepto
        L-->>TU: IDENTIFICAR_CONCEPTO|id
    end
    TU->>RG: POST query y partId del concepto, Bearer SMAE_APP_TOKEN, x-workspace-id
    RG-->>TU: context, sources, strategy, scope
    TU->>L: answerLlm con guía resuelta, contexto RAG e historial
    L-->>TU: texto de la respuesta
    TU-->>OR: INFORM answer, conceptId, sources, ragUsed, trace
    OR->>ME: INFORM conceptId, linkClass previa
    ME->>ME: regla AHA y guarda modelos-estudiantes.json
    ME-->>OR: INFORM modelo actual y registro
    OR->>L: analyze y plan de la recomendación
    L-->>OR: RECOMENDAR_CONCEPTO|id u otra skill
    OR->>OR: AlineacionBdis valida la decisión
    OR-->>EN: completa el Future con answer, concept, action, recommendation, concepts, sources, ragUsed, trace
    EN-->>AC: 200 JSON C1
    AC-->>SC: cuerpo C1
    SC->>AC: getDomain, con caché
    AC-->>SC: partes y conceptos
    SC->>SC: quita trace, action y nombres de agentes y arma progress por unidad
    SC->>ST: append(rut, turno user y turno assistant)
    SC-->>UI: answer, concept, recommendation, sources, progress
    UI-->>E: respuesta en Markdown, fuentes y panel de progreso
```

Una consulta hace **3 llamadas al LLM** si el tutor identifica el concepto por coincidencia léxica (modo `lexica-primero`, por defecto) y **5** si necesita al LLM para identificarlo.

## 7. Inicio de sesión, historial y progreso

```mermaid
sequenceDiagram
    autonumber
    actor E as Estudiante
    participant UI as Formulario de ingreso
    participant SE as /api/session
    participant SS as lib/session
    participant SU as lib/students
    participant STO as lib/storage
    participant SH as /api/student/history
    participant SP as /api/student/progress
    participant AC as lib/agents
    participant EN as Entorno :8090

    E->>UI: RUT y PIN opcional
    UI->>SE: POST rut, pin
    SE->>SS: checkLoginRateLimit por RUT e IP
    SE->>SU: normalizeRut y authenticateStudent
    SU->>STO: students.get(rut), PIN con PBKDF2
    STO-->>SU: estudiante activo
    SE->>SS: signSessionToken(rut, expira)
    SS->>STO: sessions.put(sessionId)
    SE-->>UI: Set-Cookie smae_session HttpOnly, nombre del estudiante

    UI->>SH: GET con cookie
    SH->>SS: verifica firma, vigencia y sesión registrada
    SH->>STO: chatHistory.list(rut)
    SH-->>UI: mensajes anteriores

    UI->>SP: GET con cookie
    par en paralelo
        SP->>AC: getDomain
        AC->>EN: GET /dominio
        EN-->>AC: curso, partes y conceptos
    and
        SP->>AC: getStudentModel(rut)
        AC->>EN: GET /estudiantes/rut/modelo
        EN-->>AC: concepts con linkClass, known, visited, log
    end
    SP-->>UI: progreso por unidad: Recomendado, Estudiado, Bloqueado
```

## 8. Carga del material del curso (ingesta RAG)

`./comandos.fish material` ejecuta `scripts/load-course-material.mjs`, que recorre `material-curso/<unidad>/*.pdf` y los sube al gestor. El gestor valida la unidad contra el dominio de los agentes, extrae el texto, lo divide en fragmentos, calcula sus embeddings en Ollama y lo guarda.

```mermaid
flowchart TB
    CF["./comandos.fish material"] --> LOADER["scripts/load-course-material.mjs<br/>Bearer APP_TOKEN"]
    DIR[("material-curso/<br/>unidad-1 … unidad-6<br/>archivos PDF")] --> LOADER

    LOADER -->|"1. GET /api/admin/course"| COURSE["Ruta course"]
    COURSE -->|"GET /dominio"| ENT["Pasarela C1"]
    COURSE -->|"partes válidas"| LOADER

    LOADER -->|"2. GET /api/admin/documents"| LIST["Ruta documents GET<br/>lista y embeddingModel"]
    LIST --> LOADER

    LOADER -->|"3. DELETE /api/admin/documents/id<br/>solo si quedó sin embeddings"| DEL["Ruta documents/id"]
    LOADER -->|"4. POST multipart<br/>partId y file"| POST["Ruta documents POST"]

    POST -->|"valida partId"| ENT
    POST --> PDF["lib/documents/pdf.ts<br/>indexPdf con unpdf"]
    PDF --> CHUNK["chunking.ts<br/>fragmentos de 1200 caracteres<br/>con solapamiento de 180"]
    CHUNK --> EMBED["lib/embeddings<br/>embedTexts en lotes de 16"]
    EMBED -->|"POST /api/embed"| OLL["Ollama :11434<br/>qwen3-embedding:4b"]
    OLL -->|"vectores"| EMBED
    EMBED --> STORE["lib/documents/store.ts<br/>addDocument"]
    STORE --> DB[("lib/storage<br/>documents y document_chunks")]
    STORE -->|"purga"| CAG[("caché CAG en memoria")]
```

Si Ollama falla, el documento se guarda igual **sin** `embeddingModel` y queda disponible para la búsqueda léxica; la siguiente ejecución de `material` lo detecta y lo reindexa.

## 9. Búsqueda RAG/CAG que pide el tutor (C2)

```mermaid
flowchart TB
    TU["tutor<br/>RagClient, timeout 30 s"] -->|"POST /api/rag/search<br/>query, partId, documentIds<br/>Bearer SMAE_APP_TOKEN, x-workspace-id"| R["app/api/rag/search"]
    R --> AUTH{"isAuthorized"}
    AUTH -- "no" --> E401["401: el tutor sigue sin RAG"]
    AUTH -- "sí" --> PART{"¿la parte tiene documentos?"}
    PART -- "sí" --> STRAT{"estrategia del curso<br/>settings knowledge_strategy"}
    STRAT -- "rag" --> RAG["RAG híbrido de la parte"]
    STRAT -- "cag" --> CAG["CAG de la parte<br/>contexto estable en caché"]
    PART -- "no" --> FALL{"¿hay documentos en el curso?"}
    FALL -- "sí" --> RAGC["RAG sobre todo el curso"]
    FALL -- "no" --> NONE["contexto vacío, scope none"]

    RAG --> LEX["puntaje léxico"]
    RAG --> SEM["embedText de la consulta<br/>Ollama /api/embed<br/>similitud coseno"]
    LEX --> RRF["fusión RRF<br/>70 % semántico, 30 % léxico"]
    SEM --> RRF
    RAGC --> RRF
    RRF --> TOP["top K fragmentos<br/>hasta 7000 caracteres"]

    TOP --> RESP["200: context, sources,<br/>embeddingUsed, truncated,<br/>strategy, scope, partId"]
    CAG --> RESP
    NONE --> RESP
    RESP --> TU
```

## 10. Administración: eliminar un estudiante y reiniciar su modelo

Este flujo cruza las tres capas: el gestor borra al estudiante y revoca sus sesiones; los agentes reinician su modelo de usuario por el mismo despachador FIFO que las consultas, para no competir con una consulta en curso.

```mermaid
sequenceDiagram
    autonumber
    actor A as Administrador
    participant UI as /admin/estudiantes
    participant R as /api/admin/students/rut
    participant SU as lib/students
    participant SS as lib/session
    participant AC as lib/agents
    participant EN as Entorno :8090
    participant OR as orientador
    participant ME as modelo-estudiante

    A->>UI: Eliminar estudiante
    UI->>R: DELETE con Bearer APP_TOKEN
    R->>SU: deleteStudent(rut)
    R->>SS: revokeStudentSessions(rut)
    R->>AC: resetStudentModel(rut)
    AC->>EN: DELETE /estudiantes/rut/modelo
    EN->>EN: encola Consulta.reinicio en el despachador FIFO
    EN->>OR: O2A reinicio
    OR->>ME: REQUEST action REINICIAR_MODELO
    ME->>ME: borra el modelo y la instantánea y guarda modelos-estudiantes.json
    ME-->>OR: INFORM studentId, reset true
    OR-->>EN: completa el Future
    EN-->>AC: 200 studentId, reset true
    R-->>UI: eliminado y progressReset true
```

## 11. Salud del sistema (`/api/health`)

El panel `/admin` consulta en paralelo los tres servicios de los que depende el gestor. La pasarela, a su vez, solo responde `ok` cuando los tres agentes se registraron.

```mermaid
flowchart LR
    ADM["/admin<br/>tarjetas de estado"] -->|"GET /api/health<br/>Bearer APP_TOKEN"| H["app/api/health"]
    H -->|"checkProvider<br/>GET /health"| LLM["Servidor LLM :8000"]
    H -->|"checkEmbeddings<br/>GET /api/tags"| OLL["Ollama :11434<br/>¿está qwen3-embedding:4b?"]
    H -->|"checkAgents<br/>GET /health"| ENT["Pasarela C1 :8090"]
    ENT --> REG{"¿3 agentes<br/>registrados?"}
    REG -- "sí" --> OK["200 ok, agents, domain"]
    REG -- "no" --> NO["503 ok false"]
    LLM --> H
    OLL --> H
    OK --> H
    NO --> H
    H -->|"provider, model, embedding, agents"| ADM
```

## 12. Dónde vive cada dato

| Dato | Dueño | Dónde se guarda | Quién lo lee |
|---|---|---|---|
| Estudiantes (RUT, nombre, activo, hash del PIN) | `lib/students` | `lib/storage` → tabla `students` (D1) o memoria | `/api/session`, `/api/admin/students` |
| Sesiones | `lib/session` | `lib/storage` → tabla `sessions` + cookie firmada `smae_session` | Todas las rutas `/api/student/*` |
| Historial del chat | `/api/student/consulta` | `lib/storage` → tabla `chat_messages` | `/api/student/history`, y se reenvía a los agentes como `history` |
| Documentos y fragmentos con vectores | `lib/documents` | `lib/storage` → tablas `documents` y `document_chunks` | `/api/rag/search`, `/api/chat` |
| Estrategia `rag` o `cag` | `lib/course/knowledge` | `lib/storage` → tabla `settings` | `/api/rag/search` |
| Contexto CAG | `lib/documents/store` | Memoria del gestor | `/api/rag/search` |
| Dominio del curso (6 unidades, 22 conceptos) | Agentes (`ModeloDominio`) | `agentes/src/main/resources/dominio/*.json` o `SMAE_DOMINIO` | Los tres agentes; el gestor lo pide por `GET /dominio` |
| Modelo de cada estudiante (conocidos, visitados, registro) | `modelo-estudiante` | Memoria + `SMAE_DATA_DIR/modelos-estudiantes.json` | Orientador por ACL; gestor por `GET /estudiantes/{id}/modelo` |
| Creencias e intenciones BDIS | Cada agente | Memoria (historial acotado a `SMAE_MAX_HISTORIAL`) | Su propio ciclo MAPE-K |
| Modelo LLM activo | `comandos.fish` | `LLM_MODEL` en `.env.local` | Gestor (`lib/llm`) y agentes (`LlmClient`) |
| PID y registros de los procesos | `comandos.fish` | `.smae/*.pid` y `.smae/*.log` | `status`, `stop`, `down` |

```mermaid
flowchart LR
    subgraph GESTOR["Gestor"]
        STO[("lib/storage<br/>students, sessions,<br/>chat_messages, documents,<br/>document_chunks, settings")]
        CAGC[("caché CAG<br/>memoria")]
    end
    subgraph AGENTES["JVM de agentes"]
        DOM[("Dominio del curso<br/>JSON")]
        MOD[("modelos-estudiantes.json")]
        BDI[("Beliefs e Intentions<br/>memoria")]
    end
    subgraph OPS["Operación"]
        ENV[(".env.local<br/>LLM_MODEL, APP_TOKEN,<br/>SMAE_SESSION_SECRET")]
        PIDS[(".smae/<br/>pid y log")]
    end
    ENV -->|"APP_TOKEN pasa a SMAE_APP_TOKEN"| AGENTES
    ENV --> GESTOR
    DOM -->|"GET /dominio"| GESTOR
    MOD -->|"GET /estudiantes/id/modelo"| GESTOR
    STO -->|"history en POST /consultas"| AGENTES
    STO -->|"contexto C2"| AGENTES
```

## 13. Ciclo de vida de los procesos en macOS

`comandos.fish` decide en cada acción si un proceso es suyo (tiene un PID válido en `.smae/`) o externo. Solo detiene lo que inició.

```mermaid
stateDiagram-v2
    [*] --> Comprobar: ./comandos.fish vllm
    Comprobar: ¿Ollama responde en :11434?
    Comprobar --> Externo: sí, sin PID propio válido
    Comprobar --> Propio: sí, con PID en .smae/ollama.pid
    Comprobar --> Iniciar: no responde
    Iniciar: nohup ollama serve y guarda el PID
    Iniciar --> Propio: /api/tags responde
    Externo --> Modelo
    Propio --> Modelo
    Modelo: ollama pull qwen3-embedding:4b si falta
    Modelo --> VLLM
    VLLM: nohup vllm serve, guarda .smae/vllm.pid
    VLLM --> Sincronizar: /health responde
    Sincronizar: escribe LLM_MODEL en .env.local
    Sincronizar --> Corriendo
    Corriendo --> Detener: ./comandos.fish stop o down
    Detener: agentes y vLLM con SIGTERM y luego SIGKILL
    Detener --> DetenerOllama: si el PID es propio
    Detener --> DejarOllama: si Ollama es externo
    DetenerOllama --> [*]
    DejarOllama --> [*]
```

## 14. Resumen de canales de comunicación

| Origen | Destino | Canal | Formato | Autenticación | Plazo |
|---|---|---|---|---|---|
| Navegador del estudiante | Gestor `/api/session`, `/api/student/*` | HTTP | JSON | Cookie `smae_session` (HMAC-SHA-256) | — |
| Navegador del administrador | Gestor `/api/admin/*`, `/api/chat`, `/api/agents/consulta`, `/api/health` | HTTP | JSON o multipart | `APP_TOKEN` (o petición local si no está definido) | — |
| Gestor (`lib/agents`) | Pasarela `:8090` (C1) | HTTP | JSON | Ninguna (solo loopback) | `SMAE_AGENTS_TIMEOUT_MS` = 130 s |
| Pasarela | Orientador | O2A de JADE | Objeto `Consulta` en memoria | — | `SMAE_CONSULTA_TIMEOUT_MS` = 120 s |
| Orientador | modelo-estudiante, tutor | ACL de JADE | JSON en `content`, `conversationId` común | — | Se cancela con la consulta |
| Tutor (`RagClient`) | Gestor `/api/rag/search` (C2) | HTTP | JSON | `SMAE_APP_TOKEN` | 30 s |
| Tutor y orientador (`LlmClient`) | Servidor LLM `:8000` | HTTP OpenAI | JSON | Ninguna | 60 s |
| Gestor (`lib/llm`) | Servidor LLM `:8000` | HTTP OpenAI | JSON | `LLM_API_KEY` opcional | Configurable |
| Gestor (`lib/embeddings`) | Ollama `:11434` | HTTP | JSON | Ninguna | `EMBEDDING_TIMEOUT_MS` por lote |
| `scripts/load-course-material.mjs` | Gestor `/api/admin/*` | HTTP | multipart | `APP_TOKEN` | — |
| Portátil | Gestor en el Mac | Túnel SSH `-L 3000` | HTTP | La del gestor | — |
