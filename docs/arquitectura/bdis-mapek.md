# BDIS + MAPE-K en SMAE

Este documento explica la estructura de agentes que SMAE hereda de "Parte 5" (un mercado de libros en JADE) y cómo la adapta al apoyo estudiantil. Verás qué es BDIS y MAPE-K, cómo lo implementan `BDIAgent` y `MapekCyclicBehaviour`, qué skills tiene cada agente y cómo la "Alineación BDIS" reemplaza el plan del LLM por una regla determinista cuando el plan es inválido. También se documentan la traza que llega a la interfaz, la configuración del LLM y los límites conocidos.

Documentos relacionados: [sistema.md](sistema.md) (componentes, contratos C1/C2/C3), [aha.md](aha.md) (la arquitectura AHA! que decide `bueno`/`neutral`/`malo`) y [../dominios/agentes.md](../dominios/agentes.md) (dominios de código de `agentes/`).

## 1. Origen

**MAPE-K** es el bucle de autoadaptación Monitor, Analyze, Plan, Execute sobre una base de conocimiento (Knowledge, K). El artículo "Self-Adaptive Large Language Model (LLM)-Based Multiagent Systems" (Nascimento, Alencar, Cowan, ACSOS-C 2023) coloca un LLM dentro de los pasos Analyze y Plan. Parte 5 lo implementó con agentes JADE que compran y venden libros.

Parte 5 extiende K a **BDIS**: Beliefs (qué cree el agente del mundo), Desires (su objetivo), Intentions (lo que hace ahora) y Skills (las acciones permitidas, en formato `SKILL|arg`). Los cuatro campos son strings en español que se insertan en cada prompt del LLM. SMAE conserva esa estructura y cambia el contexto.

| Aspecto | Parte 5 (mercado de libros) | SMAE (apoyo estudiantil) |
|---|---|---|
| Contexto | Iteración `N/6` del mercado (`currentIteration`, `maxIterations`) | Consulta número `N` atendida en esta ejecución (`consultationNumber`) |
| Agentes | `BookBuyerAgent` y `BookSellerAgent` (varios compradores y vendedores) | `AgenteOrientador`, `AgenteModeloEstudiante` y `AgenteTutor` (uno de cada uno, roles AHA) |
| Skills | `SOLICITAR_COTIZACION`, `SOLICITAR_COMPRA`, `ESPERAR_ITERACION`, `CAMBIAR_PRECIO`, `RESPONDER_COTIZACION`, `RESPONDER_ORDEN_COMPRA` | `RECOMENDAR_CONCEPTO`, `SUGERIR_PRERREQUISITO`, `RESPONDER`, `INFORMAR_MODELO`, `REGISTRAR_ESTUDIO`, `REGISTRAR_DUDA`, `IDENTIFICAR_CONCEPTO` |
| Terminación | El mercado termina en la iteración 6 (`MAX_ITERATIONS = 6`) | El servicio corre indefinidamente; no hay número máximo de consultas |
| Historial acotado | No: `mutateBeliefs` añade `" \| " + feedbackInfo` sin límite | Sí: solo las últimas `SMAE_MAX_HISTORIAL` entradas (8 por defecto) |
| Validación del plan | Comprobaciones de cadena como `plan.startsWith("SOLICITAR_COMPRA\|")` | `ComandoPlan.analizar` más reglas AHA en `AlineacionBdis` |
| Llamada del LLM | `askLlm` con `max_tokens` fijo en 150 | `askLlm` (150) para analyze/plan y `answerLlm` para la respuesta del tutor |

Parte 5 usa `Entorno.java` para fijar el número de iteración y esperar con `CountDownLatch`. En SMAE `Entorno` serializa las consultas en orden FIFO y las entrega al orientador por O2A (ver [sistema.md](sistema.md)).

## 2. `BDIAgent` en SMAE

[BDIAgent.java](../../agentes/src/main/java/Agentes/BDIAgent.java) es la clase base abstracta de los tres agentes (extiende `jade.core.Agent`).

### Campos ([líneas 14-30](../../agentes/src/main/java/Agentes/BDIAgent.java))

| Campo | Significado |
|---|---|
| `beliefs`, `desires`, `intentions`, `skills` | K extendida a BDIS, todos `String` |
| `consultationNumber` | Número de consulta de la sesión; reemplaza la iteración del mercado |
| `maxHistory` | Entradas de historial que se conservan (`MAX_HISTORIAL_POR_DEFECTO = 8`) |
| `llmClient` | Cliente inyectable; si no hay, `getLlmClient()` crea `new LlmClient()` |

Las constantes `HISTORIAL = "Historial de interacciones -> "` y `HISTORIAL_VACIO = HISTORIAL + "ninguna"` fijan el marcador que usa la mutación de creencias.

### `getKnowledgePrompt` ([líneas 157-166](../../agentes/src/main/java/Agentes/BDIAgent.java))

Devuelve K completa para cada llamada al LLM. La forma real es:

```text
=== KNOWLEDGE BASE (BDIS) ===
CONTEXTO DE SESIÓN: Atiendes la consulta número N de esta ejecución de SMAE, un servicio continuo de apoyo estudiantil (no hay un número máximo de consultas; tus BELIEFS conservan solo las últimas M interacciones).
BELIEFS (Lo que creo del mundo): <beliefs>
DESIRES (Mi objetivo): <desires>
INTENTIONS (Intención actual): <intentions>
SKILLS (Habilidades permitidas): <skills>
```

`BDIAgentTest.elPromptDeConocimientoIncluyeElContextoDeSesion` verifica que aparezca "consulta número 3" y que no quede la palabra "Iteración".

### `analyzeWithLlm` y `planWithLlm` ([líneas 169-187](../../agentes/src/main/java/Agentes/BDIAgent.java))

Ambos llaman a `LlmClient.askLlm`, que usa `max_tokens = 150` (`MAX_TOKENS_PLAN`).

| Método | System prompt (resumen fiel) | User prompt |
|---|---|---|
| `analyzeWithLlm(percepcion, tarea)` | "Eres el módulo ANALYZE (MAPE-K) de un agente BDIS de apoyo estudiantil, consciente de la consulta que atiende en la sesión actual. Analiza en una sola oración la percepción frente a tus BELIEFS, DESIRES, INTENTIONS y SKILLS, según el modelo adaptativo AHA (conceptos buenos, neutrales y malos)." | `getKnowledgePrompt()` + `[MONITOR / RETROALIMENTACIÓN]: ...` + `[TAREA DE ANÁLISIS]: ...` |
| `planWithLlm(analisis, formato)` | "Eres el módulo PLAN (MAPE-K) de un agente BDIS de apoyo estudiantil. Debes plantear un plan usando ÚNICAMENTE tus SKILLS registradas para alcanzar tus DESIRES según tus BELIEFS y la consulta actual. Responde ÚNICAMENTE con el comando exacto solicitado, sin texto adicional." | `getKnowledgePrompt()` + `[ANÁLISIS]: ...` + `[FORMATO DE PLAN]: ...` |

### `mutateBeliefs` ([líneas 69-91](../../agentes/src/main/java/Agentes/BDIAgent.java))

Añade una entrada al historial de creencias. Los casos, en orden:

1. Si `beliefs` está vacío, la entrada pasa a ser todo el string (comportamiento de Parte 5).
2. Si contiene `Historial de interacciones -> ninguna`, ese texto se **reemplaza** por `Historial de interacciones -> <entrada>`. Es la misma sustitución que hace Parte 5.
3. Si ya hay historial, se separan las entradas posteriores al último marcador con `" \| "`, se añade la nueva y se descartan las más antiguas (`removeFirst`) mientras haya más de `maxHistory`. Este paso es la desviación respecto a Parte 5.
4. Si no existe el marcador, se añade `" \| " + entrada`.

`sanitize` ([línea 152](../../agentes/src/main/java/Agentes/BDIAgent.java)) cambia `|` por `/` y colapsa espacios, porque `" | "` es el separador de segmentos. `BDIAgentTest.unaEntradaConBarrasNoRompeLosSegmentos` fija este comportamiento. El límite lo fija cada agente con `setMaxHistory(contexto.maxHistorial())`, que lee `SMAE_MAX_HISTORIAL` en [ContextoAgentes.java](../../agentes/src/main/java/Agentes/ContextoAgentes.java) y exige un entero positivo.

### `updateBeliefSegment` ([líneas 97-110](../../agentes/src/main/java/Agentes/BDIAgent.java))

Equivale al `updatePriceInBeliefs` de Parte 5: refleja estado estructurado en el string por reemplazo regex del segmento `Clave -> valor`. Si el segmento no existe, lo inserta justo antes del historial (o al final si no hay historial). Hallazgo abierto: la expresión regular busca la clave en cualquier punto del string, no solo como cabecera de segmento, y reemplaza la primera coincidencia. La prueba `elEstadoEstructuradoSeReflejaPorReemplazoConservandoElHistorial` confirma que la cabecera gana frente a un historial que repite el texto; si la cabecera faltara, una entrada de historial podría capturarse. Se registró como F05 en la revisión (feature document, L16).

### Logs de mutación ([líneas 147-149](../../agentes/src/main/java/Agentes/BDIAgent.java))

Cada `setBeliefs`, `mutateBeliefs`, `setIntentions` y `mutateIntentions` imprime en consola, como Parte 5:

```text
[orientador | Consulta 1 | Mutación BELIEFS]: Curso -> ICI 2241 Programación Avanzada (22 conceptos) | ...
[tutor | Consulta 1 | Mutación INTENTIONS]: Ejecutar skill IDENTIFICAR_CONCEPTO|plataforma-java-compilacion y responder la consulta 1 sin RAG
```

Los desires no se registran en consola (`setDesires` no llama a `logStateMutation`). Además de las mutaciones, cada fase imprime `[agente | MAPE-K Analyze]`, `[agente | MAPE-K Plan]` y, cuando la Alineación ajusta el plan, `[agente | Alineación BDIS]: Ajustando plan ...`.

## 3. Formato de las creencias (BDIS iniciales)

Cada agente fija su BDIS en `setup()`. Las creencias son segmentos `Clave -> valor` unidos por `" | "`; el último segmento siempre es el historial.

### Orientador ([AgenteOrientador.java:32-41](../../agentes/src/main/java/Agentes/AgenteOrientador.java))

| Componente | Texto inicial |
|---|---|
| Beliefs | `Curso -> ICI 2241 Programación Avanzada (22 conceptos) \| Consulta en curso -> ninguna \| Clasificación de enlaces -> sin calcular \| Historial de interacciones -> ninguna` |
| Desires | "Guiar a cada estudiante por el curso según AHA: que reciba respuesta a su pregunta y una recomendación del siguiente concepto deseable (bueno), o del prerrequisito que le falta cuando pregunta por un concepto malo." |
| Intentions | "Esperar consultas de Entorno (O2A) y coordinar a modelo-estudiante y tutor." |
| Skills | `RECOMENDAR_CONCEPTO\|<id> (recomendar un concepto bueno: cumple sus requisitos y aún no se estudia, azul en AHA) \| SUGERIR_PRERREQUISITO\|<id> (sugerir un prerrequisito faltante y bueno del concepto de la pregunta, cuando ese concepto es malo) \| RESPONDER (entregar solo la respuesta del tutor, sin recomendar otro concepto)` |

El nombre del curso y el número de conceptos salen del dominio por defecto [programacion-avanzada-ici2241.json](../../agentes/src/main/resources/dominio/programacion-avanzada-ici2241.json) (`SMAE_DOMINIO` lo reemplaza).

### Modelo-estudiante ([AgenteModeloEstudiante.java:32-40](../../agentes/src/main/java/Agentes/AgenteModeloEstudiante.java))

| Componente | Texto inicial |
|---|---|
| Beliefs | `Modelos de usuario -> 0 estudiantes \| Estudiante en curso -> ninguno \| Historial de interacciones -> ninguna` |
| Desires | "Mantener un modelo de usuario AHA fiel de cada estudiante: qué conceptos conoce y cuáles estudió, sin generar conocimiento a partir de conceptos cuyos prerrequisitos no cumple." |
| Intentions | "Esperar solicitudes del orientador para informar o actualizar modelos de usuario." |
| Skills | `INFORMAR_MODELO (consulta determinista: enviar al orientador el modelo de usuario del estudiante) \| REGISTRAR_ESTUDIO\|<id> (marcar el concepto como estudiado y aplicar su 'genera', que vuelve conocidos esos conceptos) \| REGISTRAR_DUDA\|<id> (marcar el concepto como estudiado sin generar conocimiento, cuando sus prerrequisitos no se cumplían)` |

### Tutor ([AgenteTutor.java:26-34](../../agentes/src/main/java/Agentes/AgenteTutor.java))

| Componente | Texto inicial |
|---|---|
| Beliefs | `Curso -> ICI 2241 Programación Avanzada (22 conceptos) \| Concepto identificado -> ninguno \| Contexto RAG -> sin consultar \| Historial de interacciones -> ninguna` |
| Desires | "Responder cada pregunta con presentación adaptativa (AHA): explicar el concepto según lo que el estudiante ya conoce, apoyarme en sus documentos cuando existan y advertirle de los prerrequisitos que le faltan." |
| Intentions | "Esperar solicitudes del orientador con preguntas de estudiantes." |
| Skills | `IDENTIFICAR_CONCEPTO\|<id> (elegir el concepto del curso que trata la pregunta; solo ids del dominio). Tras identificarlo, respondo con la guía del concepto resuelta para el estudiante, el contexto RAG de sus documentos y sus prerrequisitos faltantes` |

### Evolución durante una consulta

Caso derivado del código y de `EntornoE2ETest` (estudiante `est-flujo` pregunta "¿Qué es el bytecode de Java?" como consulta 1; el modelo del estudiante está vacío y `plataforma-java-compilacion` no tiene `requiere`, por lo que es `bueno`). El texto exacto de la clasificación depende del orden del dominio; aquí se abrevia con `...`.

| Momento | Agente | Cambio en `beliefs` |
|---|---|---|
| Llega la consulta por O2A | orientador | Historial pasa de `ninguna` a `Consulta 1 recibida de Entorno (O2A) para 'est-flujo'` ([RecibirConsultasBehaviour.java:38](../../agentes/src/main/java/Comportamientos/RecibirConsultasBehaviour.java)) |
| Paso 0 | orientador | Se añade `Consulta 1: 'est-flujo' pregunta «¿Qué es el bytecode de Java?»`; `Consulta en curso -> 1 (est-flujo)` |
| `QUERY_REF` | modelo-estudiante | `Modelos de usuario -> 1 estudiantes`; historial `Consulta 1: el orientador pide el modelo de 'est-flujo'`; `Estudiante en curso -> est-flujo: conoce [], estudió []` |
| `REQUEST` | tutor | Historial `Consulta 1: 'est-flujo' pregunta «...»`; tras ejecutar, `Concepto identificado -> plataforma-java-compilacion` y `Contexto RAG -> 1 fuentes para la consulta 1` (o `sin RAG`) |
| `INFORM` de estudio | modelo-estudiante | Historial `Consulta 1: 'est-flujo' estudió 'plataforma-java-compilacion' (bueno)`; `Estudiante en curso -> est-flujo: conoce [plataforma-java-compilacion], estudió [plataforma-java-compilacion]` |
| Paso 6 | orientador | `Clasificación de enlaces -> est-flujo: plataforma-java-compilacion: neutral; tipos-control-consola: bueno; arreglos-matrices: malo (faltan [tipos-control-consola]); ...`; historial `Consulta 1 ('est-flujo'): RECOMENDAR_CONCEPTO (tipos-control-consola)` |
| Fin | orientador | `Consulta en curso -> ninguna` ([AgenteOrientador.finalizarConsulta](../../agentes/src/main/java/Agentes/AgenteOrientador.java)) |

La prueba E2E aserta el resultado observable de esta evolución: `plataforma-java-compilacion` queda `neutral` y conocido, `tipos-control-consola` queda `bueno` y `arreglos-matrices` queda `malo` con `missing: ["tipos-control-consola"]`, y la acción es `RECOMENDAR_CONCEPTO` con `tipos-control-consola` ([EntornoE2ETest.java:105-130](../../agentes/src/test/java/EntornoE2ETest.java)). Las cadenas de creencias no se aseveran en el E2E; solo `BDIAgentTest` fija el formato del historial y los reemplazos.

## 4. El bucle MAPE-K en código

### `MapekCyclicBehaviour`

[MapekCyclicBehaviour.java](../../agentes/src/main/java/Comportamientos/MapekCyclicBehaviour.java) es la base de los comportamientos cíclicos del modelo-estudiante (`RegistrarEstudioServer`) y del tutor (`TutoriaServer`). Su `action()` (final, [líneas 22-50](../../agentes/src/main/java/Comportamientos/MapekCyclicBehaviour.java)) ejecuta:

1. `monitor()`: devuelve la percepción o `null`. Con `null` llama a `block()` y espera otro mensaje. Con percepción, limpia la traza del ciclo y registra la fase `monitor`.
2. `analyze(percepcion)`: llama al LLM; imprime `[agente | MAPE-K Analyze]` y registra `analyze`.
3. `plan(analisis)`: llama al LLM; imprime `[agente | MAPE-K Plan]` y registra `plan`.
4. `execute(plan)`: valida con la Alineación BDIS, actualiza K, responde por ACL y añade sus entradas `execute`.

Si algún paso lanza `RuntimeException`, el ciclo imprime `[agente | MAPE-K Error]` y llama a `onFailure`, que en ambos agentes responde `FAILURE` por ACL para que el orientador no espere indefinidamente. `InformarModeloServer` es un `CyclicBehaviour` simple y determinista: no usa LLM y devuelve sus propias entradas `monitor` y `execute`.

### `AtenderConsultaPerformer`

[AtenderConsultaPerformer.java](../../agentes/src/main/java/Comportamientos/AtenderConsultaPerformer.java) reproduce el patrón de pasos de `RequestPerformer` de Parte 5: un `Behaviour` con `step`, un `switch` en `action()` y mensajes ACL con `conversationId` y `replyWith`. `block(200)` evita la espera activa. El orientador lo adopta con `adoptIntention` desde `iniciarConsulta`.

| Paso | Método | Qué hace |
|---|---|---|
| 0 | `solicitarModelo` | Monitor inicial, creencias, descubre agentes en el DF y envía `QUERY_REF` a modelo-estudiante |
| 1 | `recibirModelo` | Recibe el modelo previo; ante un mensaje que no es `INFORM` usa un modelo vacío |
| 2 | `solicitarTutoria` | Envía `REQUEST` al tutor con pregunta, `workspaceId`, `documentIds`, conocidos y visitados |
| 3 | `recibirTutoria` | Recibe respuesta, concepto, fuentes y `ragUsed`; si no hay concepto salta al paso 6 |
| 4 | `informarEstudio` | Envía `INFORM` a modelo-estudiante con el concepto y su clase previa |
| 5 | `recibirRegistro` | Recibe el modelo actualizado |
| 6 | `decidirRecomendacion` | Clasifica, monitor, analyze, plan y execute del orientador; completa la consulta |
| 7 (`FIN`) | `onEnd` | `finalizarConsulta` libera al orientador para la siguiente consulta |

Antes de cada paso (y entre analyze y plan) se comprueba `consulta.estaCancelada()`: si `Entorno` agotó `SMAE_CONSULTA_TIMEOUT_MS`, el orientador abandona la consulta y descarta sus respuestas tardías. Revisión F01 (feature document, L16) señaló que esa comprobación no cubre las dos llamadas LLM del paso 6 una vez iniciadas; este documento solo lo anota como límite.

### Un ciclo MAPE-K

```mermaid
flowchart TD
    A["Monitor: percepción desde ACL u O2A"] --> B{"hay percepción"}
    B -- no --> A0["block y esperar mensaje"]
    B -- si --> C["Analyze: analyzeWithLlm"]
    C -->|"LLM max_tokens 150"| D["Plan: planWithLlm"]
    D -->|"LLM max_tokens 150"| E["Execute: AlineacionBdis.decidir..."]
    E --> F{"ComandoPlan valido y cumple reglas AHA"}
    F -- si --> G["Se ejecuta el plan del LLM"]
    F -- no, ERROR o texto libre --> H["Regla determinista y ajustada = true"]
    G --> I["Actualizar K y responder"]
    H --> I
    I --> J["Entrada de traza execute"]
```

El LLM solo interviene en los rombos de Analyze y Plan (y en la respuesta del tutor). La decisión que cambia el estado de K y la respuesta HTTP siempre pasa por `AlineacionBdis`, que es código determinista.

## 5. Skills y "Alineación BDIS"

[AlineacionBdis.java](../../agentes/src/main/java/Aha/AlineacionBdis.java) valida el plan del LLM contra las creencias y las reglas AHA. [ComandoPlan.java](../../agentes/src/main/java/Aha/ComandoPlan.java) extrae el comando `SKILL|arg` del texto del LLM. Si el plan es válido, `Decision.ajustada` es `false`; si no, se aplica la regla determinista y `ajustada` es `true` (la traza antepone "Alineación BDIS: ").

### Orientador (`decidirRecomendacion`, líneas 58-103)

| Skill | Formato | Condición que debe cumplir el plan | Fallback determinista |
|---|---|---|---|
| `RECOMENDAR_CONCEPTO` | `RECOMENDAR_CONCEPTO\|id` | El concepto existe y su clase es `bueno` | Ver regla común abajo |
| `SUGERIR_PRERREQUISITO` | `SUGERIR_PRERREQUISITO\|id` | El id está entre los `faltantes` del concepto de la pregunta y su clase es `bueno` | Ver regla común abajo |
| `RESPONDER` | `RESPONDER` | Siempre válido | No aplica (se acepta tal cual) |

Regla común del orientador cuando el plan no vale: (1) si el concepto de la pregunta es `malo`, `SUGERIR_PRERREQUISITO` con el primer faltante cuya clase sea `bueno`; (2) si no, `RECOMENDAR_CONCEPTO` con el primer concepto `bueno` en el orden del dominio; (3) si no hay ninguno, `RESPONDER`.

### Modelo-estudiante (`decidirRegistro`, líneas 112-128)

| Skill | Formato | Condición que debe cumplir el plan | Fallback determinista |
|---|---|---|---|
| `INFORMAR_MODELO` | `INFORMAR_MODELO` | No pasa por el plan: es una consulta determinista sin LLM ([InformarModeloServer.java](../../agentes/src/main/java/Comportamientos/InformarModeloServer.java)) | No aplica |
| `REGISTRAR_ESTUDIO` | `REGISTRAR_ESTUDIO\|id` | El id coincide con el concepto estudiado y la clase previa no es `malo` | `REGISTRAR_ESTUDIO` si la clase no era `malo` |
| `REGISTRAR_DUDA` | `REGISTRAR_DUDA\|id` | El id coincide con el concepto estudiado (se acepta aunque el concepto fuera `bueno`) | `REGISTRAR_DUDA` si la clase era `malo` |

`REGISTRAR_ESTUDIO` aplica `genera` del concepto (los conceptos generados pasan a conocidos) y marca el concepto como visitado; `REGISTRAR_DUDA` solo lo marca como visitado ([MotorAdaptacion.java:38-48](../../agentes/src/main/java/Aha/MotorAdaptacion.java)). La regla para conceptos `malo` es una suposición del proyecto, porque el artículo AHA de 1998 no define actualización para lecturas indeseables (feature document, S4 y L4).

### Tutor (`decidirConcepto`, líneas 133-147)

| Skill | Formato | Condición que debe cumplir el plan | Fallback determinista |
|---|---|---|---|
| `IDENTIFICAR_CONCEPTO` | `IDENTIFICAR_CONCEPTO\|id` | `ModeloDominio.idCanonico(id)` resuelve a un id del dominio | Coincidencia léxica (`identificarLexico`): puntaje 2 por coincidir con el id y 1 por coincidir con el nombre; si dos o más conceptos empatan en el puntaje máximo, devuelve `null` (ambiguo, queda a cargo del LLM). Sin coincidencia, concepto `null` (el comando se muestra como `IDENTIFICAR_CONCEPTO\|null`) |

La respuesta del tutor no pasa por una skill con argumento: si `answerLlm` devuelve vacío o `ERROR`, `respuestaDeterminista` entrega la guía resuelta del curso, los prerrequisitos faltantes y los fragmentos RAG, con la nota "(Respuesta generada sin el modelo de lenguaje.)" ([TutoriaServer.java:111-119](../../agentes/src/main/java/Comportamientos/TutoriaServer.java)).

### Cómo se interpreta el plan

`ComandoPlan.analizar` ([líneas 16-32](../../agentes/src/main/java/Aha/ComandoPlan.java)) toma la **primera** skill permitida que aparezca como palabra completa, sin distinguir mayúsculas. El argumento después de `|` es opcional.

- **Planes envueltos en Markdown se aceptan.** El patrón tolera `*`, `_` y comillas inversas alrededor de la skill (por ejemplo **`RESPONDER`** o `` `RECOMENDAR_CONCEPTO|variables` ``), y el argumento se limpia de comillas, `<>`, paréntesis y puntuación final. La revisión F03 (feature document, L17) sugería esta tolerancia y el código actual ya la implementa; ver `comandoPlanAceptaComandosEnvueltosEnMarkdown` en `AlineacionBdisTest`.
- **`ERROR` o texto sin comando.** Cuando `LlmClient` no puede completar la llamada devuelve el texto `ERROR`. `analizar` no encuentra ninguna skill, devuelve `Optional.empty()` y se aplica el fallback determinista. Lo mismo ocurre con texto libre sin skill, con una skill de otro agente o con un id que no cumple la condición.
- `plan == null` o en blanco también devuelve vacío.

## 6. La traza

Cada agente acumula `EntradaTraza(agent, phase, text)` ([EntradaTraza.java](../../agentes/src/main/java/Agentes/EntradaTraza.java)); el texto se recorta a 600 caracteres con `…`. Las fases son `monitor`, `analyze`, `plan` y `execute`.

1. `MapekCyclicBehaviour` registra monitor, analyze y plan; el `execute()` de cada subclase añade las entradas `execute` con `recordTrace`.
2. Modelo-estudiante y tutor devuelven su traza dentro del contenido JSON de su respuesta ACL (`"trace": [...]`).
3. `AtenderConsultaPerformer` la une en orden en `traza` (`ContenidoAcl.trazaDesde`), añade las entradas propias del orientador (`registrar`) y la incluye en `construirRespuesta` como `trace` ([línea 292](../../agentes/src/main/java/Comportamientos/AtenderConsultaPerformer.java)).
4. El gateway devuelve la respuesta de la consulta como cuerpo C1 (ver [sistema.md](sistema.md)); el proxy del gestor la relaya sin cambios.
5. [parse.ts](../../lib/agents/parse.ts) valida cada paso (agent, phase, text) y [mapek-trace.tsx](../../components/smae/mapek-trace.tsx) lo muestra en un panel plegable "Traza MAPE-K" agrupado por agente, con las etiquetas de fase `Monitorear`, `Analizar`, `Planificar` y `Ejecutar` ([agents-view.ts:31-36](../../lib/ui/agents-view.ts)). [agent-result.tsx](../../components/smae/agent-result.tsx) lo incluye en el resultado de cada consulta.

Orden típico de la traza de una consulta con concepto identificado: orientador `monitor`, modelo-estudiante `monitor` y `execute` (`INFORMAR_MODELO`), tutor `monitor`, `analyze`, `plan` y `execute`, modelo-estudiante `monitor`, `analyze`, `plan` y `execute`, y por último orientador `monitor`, `analyze`, `plan` y `execute`. `EntornoE2ETest` fija la forma (agente, fase, texto) y que aparezcan los tres agentes ([líneas 395-410](../../agentes/src/test/java/EntornoE2ETest.java)).

## 7. Ajustes del LLM

[LlmClient.java](../../agentes/src/main/java/Agentes/LlmClient.java) llama a `POST {LLM_BASE_URL}/v1/chat/completions`.

| Ajuste | Valor | Referencia |
|---|---|---|
| Protocolo | HTTP/1.1 forzado (evita que Uvicorn/FastAPI pierda el body al intentar HTTP/2) | líneas 50-54 y 109 |
| `chat_template_kwargs` | `{"enable_thinking": false}` | líneas 91-93 |
| `<think>` | Se eliminan los bloques `<think>...</think>` aunque el modelo los emita | línea 121 |
| `temperature` | `0.1` | línea 88 |
| `max_tokens` analyze/plan | `150` (`MAX_TOKENS_PLAN`, vía `askLlm`) | líneas 19 y 75 |
| `max_tokens` respuesta del tutor | `512` por defecto; `SMAE_LLM_MAX_TOKENS_RESPUESTA` lo cambia (entero positivo) | líneas 20 y 80 |
| Timeout | 60 s por llamada (`TIMEOUT_POR_DEFECTO`); conexión como máximo 10 s | líneas 21 y 53 |
| Fallo | Devuelve el texto `ERROR` e imprime el motivo por `System.err` | línea 133 |

Variables de entorno: `LLM_BASE_URL` (por defecto `http://127.0.0.1:8000`), `LLM_MODEL` (por defecto `Qwen/Qwen3.5-0.8B`) y `SMAE_LLM_MAX_TOKENS_RESPUESTA`. Son las mismas variables que usa el gestor. El cliente es inyectable (`new LlmClient(baseUrl, model)`) y las pruebas lo apuntan a un servidor HTTP de prueba ([LlmClientTest.java](../../agentes/src/test/java/Agentes/LlmClientTest.java)). Ver [../operacion.md](../operacion.md) para el resto de variables `SMAE_*`.

## 8. Justificación de diseño y límites

**Por qué existe el fallback determinista.** Los modelos pequeños como Qwen3.5-0.8B rompen con frecuencia el formato `SKILL|arg`: añaden texto, eligen un id inexistente o devuelven un concepto `malo`. Si el plan del LLM fuera la verdad, un formato roto produciría una recomendación inválida o una actualización incorrecta del modelo del estudiante. Por eso el LLM propone y la Alineación BDIS dispone: el plan solo se ejecuta si cumple las reglas AHA y, si no, una regla determinista produce una decisión equivalente. El servicio sigue respondiendo aunque el LLM esté caído (los tres agentes caen al fallback con `ERROR`).

**Costo de latencia.** Una consulta con concepto identificado hace hasta 7 llamadas al LLM de forma secuencial: 2 del tutor (analyze y plan), 1 del tutor para responder, 2 del modelo-estudiante y 2 del orientador. Sin concepto identificado se omite el paso del modelo-estudiante (5 llamadas). Cada llamada tiene un timeout de 60 s y las consultas se procesan una a una, de modo que el tiempo total depende del vLLM local. Este número sale del código; no hay mediciones de latencia en el repositorio.

**Decisión por reglas AHA (`SMAE_DECISION_AHA`).** Con el valor por defecto, `reglas-primero`, el modelo-estudiante y el orientador no llaman al LLM cuando la regla AHA ya deja una sola decisión razonable, igual que el tutor con la identificación léxica: el modelo-estudiante registra siempre por la clase de enlace (estudio si el concepto no era malo, duda si lo era), y el orientador sugiere el prerrequisito bueno que le falta a un concepto malo o responde sin recomendar si no hay conceptos buenos. Solo cuando hay varios conceptos buenos para elegir decide el LLM. Las cuatro fases MAPE-K siguen en la traza: analyze y plan registran la regla y el texto `regla AHA sin LLM`. Con concepto identificado léxicamente, una consulta pasa de 5 a 3 llamadas (o a 1 si el concepto de la pregunta es malo). Con `SMAE_DECISION_AHA=llm` se mantiene el ciclo completo con el LLM.

**Historial acotado.** `SMAE_MAX_HISTORIAL` limita las creencias porque el servicio no termina; sin límite, el prompt crecería con cada consulta y se saturaría el contexto del modelo. También se acota el registro de accesos del modelo de usuario (`ModeloUsuario.MAX_REGISTRO = 20`).

**Riesgos abiertos.**

- **Fidelidad del LLM.** Con fallback activo en muchas consultas, el análisis y el plan del LLM aportan poco; la traza lo muestra con "Alineación BDIS: ...". No se midió qué proporción de planes llega válida.
- **Cancelación.** F01 (L16): una consulta cancelada por tiempo de espera puede terminar las llamadas LLM del paso 6 ya iniciadas antes de abandonarla.
- **Segmentos de creencias.** F05 (L16): `updateBeliefSegment` no limita la expresión regular a la cabecera del segmento.
- **Inyección en documentos.** F04 (L16): `neutralizar` solo escapa las etiquetas `<documentos>`; el contenido sigue siendo texto no confiable que depende de las reglas del prompt del tutor.
- **Memoria en proceso.** Los modelos de usuario viven en memoria del agente `modelo-estudiante` (`LinkedHashMap`); no hay persistencia entre ejecuciones.
- **Una consulta a la vez.** El FIFO serializa a todos los estudiantes; ver [../KNOWN_LIMITATIONS.md](../KNOWN_LIMITATIONS.md) y [../SCALING_MULTI_AGENT.md](../SCALING_MULTI_AGENT.md).

## Referencias

- Código de SMAE: [BDIAgent.java](../../agentes/src/main/java/Agentes/BDIAgent.java), [LlmClient.java](../../agentes/src/main/java/Agentes/LlmClient.java), [AgenteOrientador.java](../../agentes/src/main/java/Agentes/AgenteOrientador.java), [AgenteModeloEstudiante.java](../../agentes/src/main/java/Agentes/AgenteModeloEstudiante.java), [AgenteTutor.java](../../agentes/src/main/java/Agentes/AgenteTutor.java), [ContextoAgentes.java](../../agentes/src/main/java/Agentes/ContextoAgentes.java), [EntradaTraza.java](../../agentes/src/main/java/Agentes/EntradaTraza.java), [MapekCyclicBehaviour.java](../../agentes/src/main/java/Comportamientos/MapekCyclicBehaviour.java), [AtenderConsultaPerformer.java](../../agentes/src/main/java/Comportamientos/AtenderConsultaPerformer.java), [TutoriaServer.java](../../agentes/src/main/java/Comportamientos/TutoriaServer.java), [RegistrarEstudioServer.java](../../agentes/src/main/java/Comportamientos/RegistrarEstudioServer.java), [InformarModeloServer.java](../../agentes/src/main/java/Comportamientos/InformarModeloServer.java), [AlineacionBdis.java](../../agentes/src/main/java/Aha/AlineacionBdis.java), [ComandoPlan.java](../../agentes/src/main/java/Aha/ComandoPlan.java), [MotorAdaptacion.java](../../agentes/src/main/java/Aha/MotorAdaptacion.java).
- Interfaz: [parse.ts](../../lib/agents/parse.ts), [mapek-trace.tsx](../../components/smae/mapek-trace.tsx), [agent-result.tsx](../../components/smae/agent-result.tsx), [agents-view.ts](../../lib/ui/agents-view.ts).
- Pruebas: [BDIAgentTest.java](../../agentes/src/test/java/Agentes/BDIAgentTest.java), [AlineacionBdisTest.java](../../agentes/src/test/java/Aha/AlineacionBdisTest.java), [EntornoE2ETest.java](../../agentes/src/test/java/EntornoE2ETest.java), [LlmClientTest.java](../../agentes/src/test/java/Agentes/LlmClientTest.java).
- Parte 5: repositorio `RenatoEspina/Parte-5-mi-implementacion` (`BDIAgent`, `LlmClient`, `MapekCyclicBehaviour`, `RequestPerformer`, `Entorno`).
- Artículo: Nascimento, Alencar, Cowan, "Self-Adaptive Large Language Model (LLM)-Based Multiagent Systems", ACSOS-C 2023.
- Especificación y revisiones: `odd/tasks/smae-student-support-agents.md` (S3, S4, S5, L16, L17).

## Pendiente / no verificado

- No se ejecutó el sistema con un LLM real: las afirmaciones sobre qué tan seguido un modelo pequeño rompe el formato son una motivación de diseño, no una medición.
- Las cadenas exactas de `Clasificación de enlaces` en la tabla de evolución se abrevian (`...`); su contenido completo depende del dominio y no se aserta en las pruebas.
- Los enlaces a `sistema.md`, `../dominios/agentes.md` y `../operacion.md` apuntan a documentos de otros redactores que pueden no existir aún.
