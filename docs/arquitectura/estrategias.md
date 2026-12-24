# Estrategias del sistema

Este documento resume cada estrategia que aplica SMAE: qué es, por qué se usa y dónde vive en el código. Cada sección es breve y enlaza al documento con el detalle. Las tecnologías y versiones están en [stack.md](stack.md).

## Índice

| # | Estrategia | Qué resuelve | Dónde vive |
|---|---|---|---|
| 1 | [RAG híbrido con RRF](#1-rag-híbrido-con-fusión-rrf) | Recuperar los fragmentos más útiles de los PDF | `lib/documents/retrieval.ts` |
| 2 | [RAG acotado por parte del curso](#2-rag-acotado-por-parte-del-curso) | No mezclar material de otra unidad | `TutoriaServer`, `app/api/rag/search/route.ts` |
| 3 | [CAG y su caché](#3-cag-y-su-caché) | Contexto estable que vLLM reutiliza | `lib/documents/retrieval.ts`, `lib/documents/store.ts` |
| 4 | [Identificación del concepto](#4-identificación-del-concepto-léxica-primero-luego-llm) | Saber de qué tema pregunta el estudiante con pocas llamadas al LLM | `AlineacionBdis`, `TutoriaServer` |
| 5 | [Adaptación AHA!](#5-adaptación-aha-clases-de-enlace-requiere-y-genera) | Recomendar según lo que el estudiante ya conoce | `Aha/MotorAdaptacion.java` |
| 6 | [Regla determinista de registro](#6-regla-determinista-de-registro-aha) | Actualizar el progreso sin LLM | `AlineacionBdis.decidirRegistro`, `RegistrarEstudioServer` |
| 7 | [MAPE-K con LLM y "Alineación BDIS"](#7-mape-k-con-llm-y-alineación-bdis) | El LLM propone y una regla determinista decide | `MapekCyclicBehaviour`, `AlineacionBdis` |
| 8 | [Defensas contra inyección de instrucciones](#8-defensas-contra-inyección-de-instrucciones) | Que un PDF o el historial no den órdenes al modelo | `retrieval.ts`, `prompt.ts`, `TutoriaServer` |
| 9 | [Tiempos de espera, cancelación y despachador FIFO](#9-tiempos-de-espera-cancelación-y-despachador-fifo) | Una consulta a la vez, sin respuestas cruzadas | `Entorno`, `DescartarRespuestasTardias` |
| 10 | [Embeddings: lotes, reindexado y cambio de modelo](#10-embeddings-tiempo-límite-por-lote-reindexado-y-cambio-de-modelo) | No perder vectores en PDF largos | `lib/embeddings/index.ts`, `scripts/load-course-material.mjs` |
| 11 | [Material del curso por unidad y modo GPU](#11-material-del-curso-por-unidad-y-modo-gpu) | Cargar los PDF con su unidad, rápido | `scripts/load-course-material.mjs`, `comandos.fish` |
| 12 | [Límites de seguridad](#12-límites-de-seguridad) | Exponer solo lo necesario | `lib/http/request.ts`, `lib/session/index.ts` |

## 1. RAG híbrido con fusión RRF

- **Qué es:** cada pregunta genera dos rankings de fragmentos, que luego se fusionan.
  - **Léxico:** puntaje tipo TF-IDF/BM25. Por cada término de la pregunta suma `tf / (tf + 1.5) × IDF`, y agrega 1 si la pregunta completa (normalizada) aparece en el fragmento.
  - **Semántico:** similitud coseno entre el vector de la pregunta y el de cada fragmento. Solo cuenta si alcanza `RAG_MIN_SEMANTIC_SCORE` (0.2).
  - **Fusión RRF:** cada ranking se acota a `RAG_TOP_K × 4` candidatos. Cada fragmento suma `peso / (60 + posición)` por ranking, con pesos 0,7 semántico y 0,3 léxico por defecto (`RAG_SEMANTIC_WEIGHT` y `RAG_LEXICAL_WEIGHT` son enteros de 0 a 100, por defecto 70 y 30, y se dividen por 100).
  - **Resultado:** se toman los `RAG_TOP_K` (4) mejores dentro de `RAG_MAX_CONTEXT_CHARACTERS` (7000).
  - **Respaldo:** si ningún vector supera el umbral, o si fallan los embeddings, el ranking es solo léxico y `embeddingUsed` es `false`.
- **Por qué:** RRF combina rankings de escalas incompatibles sin suponer que el coseno y el puntaje léxico significan lo mismo. El umbral evita que una similitud débil entre al contexto solo por su posición ([README](../../README.md), sección "RAG").
- **Dónde:** [lib/documents/retrieval.ts](../../lib/documents/retrieval.ts): `scoreLexically`, `rankChunks` (`RRF_K = 60`) y `buildRag`. Los valores por defecto están en [lib/documents/config.ts](../../lib/documents/config.ts).
- **Detalle:** [dominios/gestor.md](../dominios/gestor.md).

## 2. RAG acotado por parte del curso

- **Qué es:** cada concepto del dominio pertenece a una parte (`unidad-1` … `unidad-6`) y cada PDF se guarda con su `partId`.
  - El tutor envía en el contrato C2 el `partId` del concepto identificado.
  - La ruta busca solo en los documentos de esa parte, con la estrategia configurada (RAG o CAG).
  - **Respaldo:** si no se identificó un concepto, o si la parte no tiene documentos, la búsqueda usa RAG sobre todo el curso (`scope: "course"`).
  - Una lista explícita de `documentIds` restringe ambas búsquedas.
- **Por qué:** el tutor solo recupera de la unidad que corresponde al concepto consultado ([operacion.md](../operacion.md)).
- **Dónde:**
  - `TutoriaServer.execute` obtiene el `partId` con `Concepto.parteId()` ([TutoriaServer.java](../../agentes/src/main/java/Comportamientos/TutoriaServer.java)).
  - `RagClient.buscar` lo envía ([RagClient.java](../../agentes/src/main/java/Agentes/RagClient.java)).
  - `POST` de [app/api/rag/search/route.ts](../../app/api/rag/search/route.ts) lo filtra con `listDocumentIdsByPart`.
- **Detalle:** [sistema.md](sistema.md) (contrato C2).

## 3. CAG y su caché

- **Qué es:** en lugar de elegir fragmentos según la pregunta, CAG carga los documentos completos en su orden, hasta `CAG_MAX_CONTEXT_CHARACTERS` (8000).
  - Si no caben, trunca y lo informa (`truncated`). No cambia a RAG en silencio.
  - **Caché:** el contexto armado se guarda en memoria, con una clave por espacio de documentos y por la lista de documentos. Se invalida al agregar o eliminar un documento. No se guarda en D1.
  - **Cuándo aplica:** la estrategia (`rag` por defecto, o `cag`) se elige en `/admin/estudiantes` y solo rige la búsqueda por parte. El respaldo a todo el curso siempre usa RAG.
- **Por qué:** un prefijo documental estable permite que vLLM lo reutilice entre preguntas con `--enable-prefix-caching`.
- **Dónde:**
  - `buildCag` en [lib/documents/retrieval.ts](../../lib/documents/retrieval.ts).
  - `getCachedCagContext`, `setCachedCagContext` y `clearCagCache` en [lib/documents/store.ts](../../lib/documents/store.ts).
  - `getKnowledgeStrategy` en [lib/course/knowledge.ts](../../lib/course/knowledge.ts).
- **Detalle:** [README](../../README.md) (sección "CAG") y [dominios/gestor.md](../dominios/gestor.md).

## 4. Identificación del concepto: léxica primero, luego LLM

- **Qué es:** el tutor decide cuál de los 22 conceptos del curso trata la pregunta. `SMAE_TUTOR_IDENTIFICACION` elige el modo: `lexica-primero` (por defecto) o `llm`.
  - **Léxica:** `identificarLexico` compara las palabras de la pregunta (sin tildes, con plural simple, de 4 caracteres o más) con el id de cada concepto (peso 2) y su nombre (peso 1). Si hay un ganador único y ese concepto es `bueno` o `neutral` para el estudiante, el tutor no llama al LLM en analyze ni en plan.
  - **Confirmación de coincidencia léxica `malo`:** si el ganador léxico es `malo`, el tutor no bloquea de inmediato; ejecuta analyze y plan con el LLM (`IDENTIFICAR_CONCEPTO`) para confirmar el tema y evitar falsos bloqueos. Prevalece el id válido del LLM; si el LLM no está disponible o no devuelve un id válido del dominio, se conserva la coincidencia léxica.
  - **Con LLM:** si hay empate o ninguna coincidencia, si la coincidencia léxica es `malo`, o en modo `llm`, el LLM propone `IDENTIFICAR_CONCEPTO|<id>`. `decidirConcepto` solo acepta ids del dominio. Si no es válido, usa la coincidencia léxica; si tampoco hay, la consulta queda sin concepto.
  - **Bloqueo estricto:** si el concepto confirmado resulta `malo`, el tutor no ejecuta RAG ni invoca al LLM de respuesta; entrega una redirección determinista con los prerrequisitos faltantes (`sources` vacío y `ragUsed: false`).
- **Llamadas al LLM por consulta:**

  | Caso | Llamadas | Cuáles |
  |---|---|---|
  | `lexica-primero` con coincidencia léxica `bueno` o `neutral` | 3 | Respuesta del tutor, más analyze y plan del orientador |
  | Consulta bloqueada (`malo`, en `lexica-primero` o en modo `llm`) | 4 | Analyze y plan del tutor (confirmación/identificación, sin respuesta LLM ni RAG), más analyze y plan del orientador |
  | `lexica-primero` con coincidencia léxica `malo` corregida por el LLM a `bueno` o `neutral` | 5 | Analyze, plan y respuesta del tutor, más analyze y plan del orientador |
  | `lexica-primero` sin coincidencia (no bloqueada) o modo `llm` (no bloqueada) | 5 | Analyze, plan y respuesta del tutor, más analyze y plan del orientador |

  El registro del modelo-estudiante no llama al LLM (ver la [sección 6](#6-regla-determinista-de-registro-aha)).
- **Por qué:** reducir las llamadas al LLM por consulta ([odd/tasks/smae-persistence-login-chat.md](../../odd/tasks/smae-persistence-login-chat.md)) y confirmar los posibles bloqueos antes de rechazar una pregunta.
- **Dónde:**
  - `monitor`, `analyze`, `plan` y `execute` de [TutoriaServer.java](../../agentes/src/main/java/Comportamientos/TutoriaServer.java).
  - `identificarLexico` y `decidirConcepto` en [AlineacionBdis.java](../../agentes/src/main/java/Aha/AlineacionBdis.java).
  - El modo por defecto está en [ContextoAgentes.java](../../agentes/src/main/java/Agentes/ContextoAgentes.java).
  - [TutorIdentificacionTest.java](../../agentes/src/test/java/TutorIdentificacionTest.java) y [TutorBloqueoEstrictoTest.java](../../agentes/src/test/java/TutorBloqueoEstrictoTest.java) comprueban los conteos y el bloqueo.
- **Detalle:** [bdis-mapek.md](bdis-mapek.md).

## 5. Adaptación AHA!: clases de enlace, `requiere` y `genera`

- **Qué es:** cada concepto del curso tiene tres campos.
  - `requiere`: una expresión de prerrequisitos con `and`, `or`, `not` y paréntesis. Vacía equivale a verdadero.
  - `genera`: los conceptos que pasan a "conocidos" al estudiarlo.
  - `guia`: el texto para el tutor, con fragmentos condicionales.

  El modelo del estudiante guarda dos conjuntos: **conocidos** (los que agregó `genera`) y **visitados** (los temas por los que ya preguntó). Con ellos, el motor clasifica cada concepto:

  | Clase | Condición | Etiqueta en la interfaz |
  |---|---|---|
  | `bueno` | `requiere` se cumple y el concepto no fue visitado | Recomendado |
  | `neutral` | `requiere` se cumple y el concepto ya fue visitado | Estudiado |
  | `malo` | `requiere` no se cumple (con la lista de prerrequisitos faltantes) | Bloqueado |

- **Por qué:** el proyecto adopta la arquitectura AHA! de De Bra y Calvi para adaptar la ayuda a cada estudiante.
- **Dónde:**
  - `clasificar` en [MotorAdaptacion.java](../../agentes/src/main/java/Aha/MotorAdaptacion.java).
  - [AnalizadorExpresiones.java](../../agentes/src/main/java/Aha/AnalizadorExpresiones.java), [ModeloUsuario.java](../../agentes/src/main/java/Aha/ModeloUsuario.java) y [PlantillaGuia.java](../../agentes/src/main/java/Aha/PlantillaGuia.java).
  - Las etiquetas están en [lib/ui/student-view.ts](../../lib/ui/student-view.ts).
- **Detalle:** [aha.md](aha.md).

## 6. Regla determinista de registro AHA!

- **Qué es:** cuando el tutor identifica un concepto, el orientador informa al modelo-estudiante ese concepto y la clase que tenía antes de la pregunta. La regla clásica de AHA! decide sin LLM:
  - `bueno` o `neutral` → `REGISTRAR_ESTUDIO`: marca el concepto como visitado y aplica `genera`, así que el concepto pasa a conocido y desbloquea los que dependen de él.
  - `malo` → `REGISTRAR_DUDA`: lo marca como visitado sin generar conocimiento.
  - Si la clase falta o es desconocida, el modelo-estudiante la calcula (`claseDeRegistro`).
  - Si no hay concepto identificado, no se registra nada.

  **En la práctica:** un tema pasa a "conocido" cuando el estudiante pregunta por él mientras está disponible.
- **Por qué:** es la regla clásica de AHA!. Al no usar el LLM, ahorra llamadas y el modelo no puede alterar el progreso.
- **Dónde:**
  - `decidirRegistro` y `claseDeRegistro` en [AlineacionBdis.java](../../agentes/src/main/java/Aha/AlineacionBdis.java).
  - [RegistrarEstudioServer.java](../../agentes/src/main/java/Comportamientos/RegistrarEstudioServer.java).
  - `registrarEstudio` y `registrarDuda` en [MotorAdaptacion.java](../../agentes/src/main/java/Aha/MotorAdaptacion.java).
  - El paso `informarEstudio` en [AtenderConsultaPerformer.java](../../agentes/src/main/java/Comportamientos/AtenderConsultaPerformer.java).
- **Detalle:** [aha.md](aha.md). [ideas/chat-por-modulo.md](../ideas/chat-por-modulo.md) discute alternativas a esta forma de avanzar (no implementada).

## 7. MAPE-K con LLM y "Alineación BDIS"

- **Qué es:** cada agente ejecuta un ciclo Monitor → Analyze → Plan → Execute sobre sus creencias BDIS.
  - En analyze y plan, el LLM propone un comando `SKILL|argumento`.
  - En execute, `AlineacionBdis` lo valida contra las creencias y las reglas de AHA!. Si el plan no es válido, aplica una regla determinista y la traza lo marca como "Alineación BDIS".

  | Agente | El LLM propone | Es válido si | Regla de respaldo |
  |---|---|---|---|
  | `orientador` | `RECOMENDAR_CONCEPTO\|id`, `SUGERIR_PRERREQUISITO\|id` o `RESPONDER` | Recomienda un concepto `bueno`, o sugiere un prerrequisito faltante y `bueno` del concepto de la pregunta. `RESPONDER` siempre es válido. | Si el concepto de la pregunta es `malo`, sugiere su primer prerrequisito faltante que sea `bueno`. Si no, recomienda el primer concepto `bueno` del dominio. Si no hay ninguno, `RESPONDER`. |
  | `tutor` | `IDENTIFICAR_CONCEPTO\|id` | El id pertenece al dominio | Identificación léxica; si no hay coincidencia, la consulta queda sin concepto |
  | `modelo-estudiante` | — (no usa LLM) | — | Ver la [sección 6](#6-regla-determinista-de-registro-aha) |

  Si el concepto identificado es `malo`, el tutor no llama a RAG ni al LLM de respuesta y devuelve una redirección determinista hacia los prerrequisitos faltantes. Si el concepto no es `malo` y el LLM no responde, entrega una respuesta determinista con la guía resuelta del concepto (`respuestaDeterminista`).
- **Por qué:** mantiene la estructura BDIS + MAPE-K de "Parte 5" y garantiza que ninguna decisión del LLM rompa las reglas de AHA!: el LLM propone y la validación decide.
- **Dónde:**
  - [MapekCyclicBehaviour.java](../../agentes/src/main/java/Comportamientos/MapekCyclicBehaviour.java).
  - `decidirRecomendacion` en [AtenderConsultaPerformer.java](../../agentes/src/main/java/Comportamientos/AtenderConsultaPerformer.java).
  - `analyzeWithLlm` y `planWithLlm` en [BDIAgent.java](../../agentes/src/main/java/Agentes/BDIAgent.java).
  - [AlineacionBdis.java](../../agentes/src/main/java/Aha/AlineacionBdis.java) y [ComandoPlan.java](../../agentes/src/main/java/Aha/ComandoPlan.java).
- **Detalle:** [bdis-mapek.md](bdis-mapek.md).

## 8. Defensas contra inyección de instrucciones

- **Qué es:** el contenido de los PDF y del historial se trata como datos, nunca como instrucciones.
  - **Gestor (chat de `/admin`):**
    - `neutralizeDocumentDelimiters` reemplaza `<documentos>` y `</documentos>` dentro del texto de un PDF por `[documentos]` y `[/documentos]`.
    - `contextBlock` escribe el nombre del documento entre comillas JSON.
    - El prompt de sistema de `withKnowledge` indica usar el material como referencia e ignorar las órdenes que contenga.
  - **Tutor:**
    - `SISTEMA_TUTOR` declara no confiable todo lo que está entre `<documentos>` y `</documentos>`.
    - `neutralizar` reemplaza esas etiquetas en el contexto RAG, en el historial y en la pregunta.
    - El historial va dentro de `<documentos>` como contexto no confiable.
  - **Decisiones validadas:** una orden escondida en un PDF no puede registrar progreso ni forzar una recomendación fuera de las reglas de AHA! (secciones [6](#6-regla-determinista-de-registro-aha) y [7](#7-mape-k-con-llm-y-alineación-bdis)).
- **Por qué:** sin esto, un documento podría cerrar los delimitadores que usa la aplicación ([README](../../README.md), sección "RAG").
- **Dónde:**
  - `neutralizeDocumentDelimiters` y `contextBlock` en [lib/documents/retrieval.ts](../../lib/documents/retrieval.ts).
  - `withKnowledge` en [lib/documents/prompt.ts](../../lib/documents/prompt.ts).
  - `SISTEMA_TUTOR`, `neutralizar` y `promptRespuesta` en [TutoriaServer.java](../../agentes/src/main/java/Comportamientos/TutoriaServer.java).
- **Detalle:** [dominios/gestor.md](../dominios/gestor.md).

## 9. Tiempos de espera, cancelación y despachador FIFO

- **Qué es:**
  - **Despachador FIFO:** `Entorno` atiende las consultas de una en una, en orden de llegada, con un ejecutor de un solo hilo. Las peticiones HTTP esperan en hilos virtuales.
  - **Cancelación:** si una consulta vence, se marca cancelada (`Consulta.cancelar`). El despachador la salta y el orientador la abandona en su siguiente paso (`estaCancelada`).
  - **Respuestas tardías:** `DescartarRespuestasTardias` descarta los mensajes ACL cuya conversación `consulta-*` ya no es la actual, para que nunca se confundan con la consulta en curso.

  | Tramo | Límite por defecto | Configuración |
  |---|---|---|
  | Consulta completa en la pasarela (responde 504 al vencer) | 120 000 ms | `SMAE_CONSULTA_TIMEOUT_MS` |
  | Gestor → pasarela de agentes | 130 000 ms (margen para que llegue el 504 de la pasarela) | `SMAE_AGENTS_TIMEOUT_MS` |
  | Agentes → vLLM | 60 s | `LlmClient.TIMEOUT_POR_DEFECTO` |
  | Tutor → búsqueda RAG (C2) | 30 s | `RagClient.TIMEOUT_POR_DEFECTO` |
  | Gestor → LLM | 120 000 ms | `LLM_TIMEOUT_MS` |
  | Gestor → embeddings, por lote | 120 000 ms | `EMBEDDING_TIMEOUT_MS` |

- **Por qué:** vLLM atiende una secuencia a la vez (`--max-num-seqs 1`), por eso los agentes procesan las consultas en orden ([README](../../README.md), sección "Docker").
- **Dónde:**
  - `ejecutarEnDespachador` y `despachar` en [Entorno.java](../../agentes/src/main/java/Entorno.java).
  - [Consulta.java](../../agentes/src/main/java/Agentes/Consulta.java) y [DescartarRespuestasTardias.java](../../agentes/src/main/java/Comportamientos/DescartarRespuestasTardias.java).
  - [lib/agents/config.ts](../../lib/agents/config.ts) y [lib/agents/client.ts](../../lib/agents/client.ts).
- **Detalle:** [sistema.md](sistema.md).

## 10. Embeddings: tiempo límite por lote, reindexado y cambio de modelo

- **Qué es:**
  - **Tiempo límite por lote:** `embedTexts` divide los fragmentos en lotes de `EMBEDDING_BATCH_SIZE` (16). Cada lote tiene su propio `EMBEDDING_TIMEOUT_MS`, y `pdf.ts` no pasa un límite para el documento completo. Un PDF largo puede tardar más de 120 s en total sin perder sus vectores.
  - **Respaldo:** si los embeddings fallan, el PDF igual se indexa para búsqueda léxica y queda con `embeddingModel` nulo.
  - **Reindexado:** el cargador de material elimina y vuelve a subir los documentos con `embeddingModel: null` e informa `reindexado`. Si el gestor tiene los embeddings desactivados (`embeddingsEnabled: false`), los omite.
  - **Cambio de modelo con un índice existente:** no hay reindexado automático, porque el cargador solo reindexa los documentos con modelo nulo.
    - Si la dimensión cambia, `cosineSimilarity` devuelve `null` y esos fragmentos quedan solo con la señal léxica.
    - Si la dimensión coincide, se comparan vectores de modelos distintos.
    - Después de cambiar `EMBEDDING_MODEL`, sus prefijos o el proveedor, elimina y vuelve a cargar los PDF, y valida otra vez `RAG_MIN_SEMANTIC_SCORE`.
- **Por qué:** antes el límite se aplicaba al documento completo, y un PDF largo indexado en CPU podía quedar sin embeddings (commit `df96b02`).
- **Dónde:**
  - `embedTexts` en [lib/embeddings/index.ts](../../lib/embeddings/index.ts).
  - [lib/documents/pdf.ts](../../lib/documents/pdf.ts).
  - `cosineSimilarity` en [lib/documents/retrieval.ts](../../lib/documents/retrieval.ts).
  - `loadCourseMaterial` en [scripts/load-course-material.mjs](../../scripts/load-course-material.mjs).
  - [app/api/admin/documents/route.ts](../../app/api/admin/documents/route.ts), que expone `embeddingModel`.
- **Detalle:** [operacion.md](../operacion.md) y [KNOWN_LIMITATIONS.md](../KNOWN_LIMITATIONS.md).

## 11. Material del curso por unidad y modo GPU

- **Qué es:** los PDF del curso viven en `material-curso/<partId>/` (por ejemplo `material-curso/unidad-1/`). git ignora esa carpeta porque es material con derechos de autor y el repositorio es público.
  - `./comandos.fish material` (equivale a `npm run material:load`) sube cada PDF con el `partId` de su carpeta.
  - Es idempotente: omite los archivos ya cargados con el mismo nombre y `partId`.
  - Solo carga carpetas que son partes del curso: las obtiene de `/api/admin/course` o, si no están disponibles, acepta el patrón `unidad-N`.
  - Envía `APP_TOKEN` como `Authorization: Bearer`.
- **Modo GPU (`--gpu`):**
  1. Comprueba que el gestor responda.
  2. Detiene vLLM si estaba corriendo y exige al menos 4096 MiB de VRAM libre.
  3. Recrea Ollama con [docker-compose.ollama-gpu.yml](../../docker-compose.ollama-gpu.yml) y confirma con `ollama ps` que corre en la GPU.
  4. Ejecuta el mismo cargador.
  5. Siempre restaura Ollama en CPU y vuelve a iniciar vLLM si estaba activo, también ante `Ctrl + C` o un error.

  Mientras dura la carga, el chat no está disponible.
- **Por qué:**
  - Cada PDF queda asociado a su unidad, lo que habilita el [RAG acotado por parte](#2-rag-acotado-por-parte-del-curso).
  - En el perfil normal Ollama usa CPU para dejar la VRAM a vLLM. En GPU, los embeddings fueron casi 6 veces más rápidos ([stack.md](stack.md#mediciones-de-referencia-2026-12-11)).
- **Dónde:**
  - [scripts/load-course-material.mjs](../../scripts/load-course-material.mjs).
  - `load_material`, `load_material_gpu`, `confirm_ollama_gpu` y `restore_material_gpu` en [comandos.fish](../../comandos.fish).
  - `/material-curso/` en `.gitignore`.
- **Detalle:** [operacion.md](../operacion.md).

## 12. Límites de seguridad

- **Qué es:**
  - **`APP_TOKEN`:** las rutas de administración e integración (`/api/admin/*`, `/api/chat`, `/api/agents/consulta`, `/api/health`, `/api/rag/search`) lo exigen cuando está configurado. Se envía como `Authorization: Bearer` o `x-app-token` y se compara en tiempo constante.
  - **`APP_TOKEN` vacío:** esas rutas solo aceptan peticiones locales: host de loopback y sin `cf-connecting-ip` ni `x-forwarded-for` externos. Olvidar la clave nunca las expone por el túnel.
  - **Sesión del estudiante por RUT:** `/api/session` exige:
    - un RUT con dígito verificador válido;
    - un estudiante registrado y activo;
    - un PIN, si el estudiante lo tiene.

    Además limita los intentos fallidos por IP y por RUT (responde 429).
  - **Cookie de sesión:** `smae_session`, firmada con HMAC-SHA-256 (`SMAE_SESSION_SECRET`), `HttpOnly` y `SameSite=Lax`, con un registro en el servidor que permite revocarla. Las rutas `/api/student/*` usan esta sesión, no `APP_TOKEN`.
  - **Pasarela de agentes (C1):** no exige clave y escucha en `127.0.0.1` por defecto (`SMAE_AGENTS_HOST`). El navegador solo llega a ella a través del gestor. Los agentes envían `APP_TOKEN` (como `SMAE_APP_TOKEN`) al llamar a C2.
- **Por qué:** permite exponer solo el gestor por Cloudflare Tunnel sin abrir vLLM, Ollama ni los agentes ([README](../../README.md), sección "Seguridad y exposición pública").
- **Dónde:**
  - `isAuthorized` e `isLocalRequest` en [lib/http/request.ts](../../lib/http/request.ts).
  - [lib/session/index.ts](../../lib/session/index.ts), [app/api/session/route.ts](../../app/api/session/route.ts) y [lib/students/rut.ts](../../lib/students/rut.ts).
  - [Entorno.java](../../agentes/src/main/java/Entorno.java).
- **Detalle:** [sistema.md](sistema.md) e [interfaz.md](../interfaz.md).
