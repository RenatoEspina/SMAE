# BDIS + MAPE-K en SMAE

Este documento explica la estructura de agentes que SMAE hereda de "Parte 5" (un mercado de libros en JADE) y cómo la adapta al apoyo estudiantil. Describe qué son BDIS y MAPE-K, cómo los implementan `BDIAgent`, `MapekCyclicBehaviour` y `AtenderConsultaPerformer`, qué hace cada agente en su ciclo y cómo la "Alineación BDIS" reemplaza el plan del LLM por una regla determinista cuando el plan es inválido. También documenta la traza que llega a la interfaz, la configuración del LLM, el número de llamadas al LLM por pregunta y los límites conocidos.

Documentos relacionados: [sistema.md](sistema.md) (componentes, contratos C1/C2/C3), [aha.md](aha.md) (la arquitectura AHA! que decide `bueno`/`neutral`/`malo` y cómo avanza el estudiante), [estrategias.md](estrategias.md) (vista transversal de las estrategias) y [../dominios/agentes.md](../dominios/agentes.md) (mapa de código de `agentes/`).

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
| Llamada del LLM | `askLlm` con `max_tokens` fijo en 150 | `askLlm` (150) para Analyze y Plan del orientador y del tutor; `answerLlm` para la respuesta del tutor. El registro del modelo-estudiante no usa LLM. |

Parte 5 usa `Entorno.java` para fijar el número de iteración y esperar con `CountDownLatch`. En SMAE, `Entorno` serializa las consultas en orden FIFO y las entrega al orientador por O2A (ver [sistema.md](sistema.md)).

## 2. `BDIAgent` en SMAE

[BDIAgent.java](../../agentes/src/main/java/Agentes/BDIAgent.java) es la clase base abstracta de los tres agentes (extiende `jade.core.Agent`).

### Campos

| Campo | Significado |
|---|---|
| `beliefs`, `desires`, `intentions`, `skills` | K extendida a BDIS, todos `String` |
| `consultationNumber` | Número de consulta de la sesión; reemplaza la iteración del mercado (`setSessionContext`) |
| `maxHistory` | Entradas de historial que se conservan (`MAX_HISTORIAL_POR_DEFECTO = 8`; `setMaxHistory` impone un mínimo de 1) |
| `llmClient` | Cliente inyectable; si no hay, `getLlmClient()` crea `new LlmClient()` |

Las constantes `HISTORIAL = "Historial de interacciones -> "` y `HISTORIAL_VACIO = HISTORIAL + "ninguna"` fijan el marcador que usa la mutación de creencias.

### `getKnowledgePrompt`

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

### `analyzeWithLlm` y `planWithLlm`

Ambos llaman a `LlmClient.askLlm`, que usa `max_tokens = 150` (`LlmClient.MAX_TOKENS_PLAN`).

| Método | System prompt (resumen fiel) | User prompt |
|---|---|---|
| `analyzeWithLlm(percepcion, tarea)` | "Eres el módulo ANALYZE (MAPE-K) de un agente BDIS de apoyo estudiantil, consciente de la consulta que atiende en la sesión actual. Analiza en una sola oración la percepción frente a tus BELIEFS, DESIRES, INTENTIONS y SKILLS, según el modelo adaptativo AHA (conceptos buenos, neutrales y malos)." | `getKnowledgePrompt()` + `[MONITOR / RETROALIMENTACIÓN]: ...` + `[TAREA DE ANÁLISIS]: ...` |
| `planWithLlm(analisis, formato)` | "Eres el módulo PLAN (MAPE-K) de un agente BDIS de apoyo estudiantil. Debes plantear un plan usando ÚNICAMENTE tus SKILLS registradas para alcanzar tus DESIRES según tus BELIEFS y la consulta actual. Responde ÚNICAMENTE con el comando exacto solicitado, sin texto adicional." | `getKnowledgePrompt()` + `[ANÁLISIS]: ...` + `[FORMATO DE PLAN]: ...` |

### `mutateBeliefs`

Añade una entrada al historial de creencias. Los casos, en orden:

1. Si `beliefs` está vacío, la entrada pasa a ser todo el string (comportamiento de Parte 5).
2. Si contiene `Historial de interacciones -> ninguna`, ese texto se **reemplaza** por `Historial de interacciones -> <entrada>`. Es la misma sustitución que hace Parte 5.
3. Si ya hay historial, se separan las entradas posteriores al último marcador con `" | "`, se añade la nueva y se descartan las más antiguas (`removeFirst`) mientras haya más de `maxHistory`. Este paso es la desviación respecto a Parte 5.
4. Si no existe el marcador, se añade `" | " + entrada`.

`BDIAgent.sanitize` cambia `|` por `/` y colapsa espacios, porque `" | "` es el separador de segmentos. `BDIAgentTest.unaEntradaConBarrasNoRompeLosSegmentos` fija este comportamiento.

El límite lo fija cada agente en `setup()` con `setMaxHistory(contexto.maxHistorial())`. El valor viene de `SMAE_MAX_HISTORIAL`:

- Con `Entorno`, lo lee `Entorno.Configuracion.desdeEntorno`, que acepta un entero no negativo; `setMaxHistory` eleva un 0 a 1.
- Un agente iniciado sin `Entorno` lo lee en `ContextoAgentes.desdeEntorno`, que exige un entero positivo.

### `updateBeliefSegment`

Equivale al `updatePriceInBeliefs` de Parte 5: refleja estado estructurado en el string por reemplazo regex del segmento `Clave -> valor`. Si el segmento no existe, lo inserta justo antes del historial (o al final si no hay historial).

Hallazgo abierto: la expresión regular busca la clave en cualquier punto del string, no solo como cabecera de segmento, y reemplaza la primera coincidencia. La prueba `elEstadoEstructuradoSeReflejaPorReemplazoConservandoElHistorial` confirma que la cabecera gana frente a un historial que repite el texto; si la cabecera faltara, una entrada de historial podría capturarse. Se registró como F05 en la revisión (feature document, L16).

### Logs de mutación

Cada `setBeliefs`, `mutateBeliefs`, `setIntentions` y `mutateIntentions` imprime en consola, como Parte 5 (`BDIAgent.logStateMutation`):

```text
[orientador | Consulta 1 | Mutación BELIEFS]: Curso -> ICI 2241 Programación Avanzada (22 conceptos) | ...
[tutor | Consulta 1 | Mutación INTENTIONS]: Ejecutar skill IDENTIFICAR_CONCEPTO|plataforma-java-compilacion y responder la consulta 1 sin RAG
```

Los desires y las skills no se registran en consola (`setDesires` y `setSkills` no llaman a `logStateMutation`). Además de las mutaciones, cada fase imprime `[agente | MAPE-K Analyze]` y `[agente | MAPE-K Plan]`. Cuando la Alineación ajusta el plan se imprime `[agente | Alineación BDIS]: Ajustando plan ...`.

## 3. Formato de las creencias (BDIS iniciales)

Cada agente fija su BDIS en `setup()`. Las creencias son segmentos `Clave -> valor` unidos por `" | "`; el último segmento siempre es el historial.

### Orientador (`AgenteOrientador.setup`)

| Componente | Texto inicial |
|---|---|
| Beliefs | `Curso -> ICI 2241 Programación Avanzada (22 conceptos) \| Consulta en curso -> ninguna \| Clasificación de enlaces -> sin calcular \| Historial de interacciones -> ninguna` |
| Desires | "Guiar a cada estudiante por el curso según AHA: que reciba respuesta a su pregunta y una recomendación del siguiente concepto deseable (bueno), o del prerrequisito que le falta cuando pregunta por un concepto malo." |
| Intentions | "Esperar consultas de Entorno (O2A) y coordinar a modelo-estudiante y tutor." |
| Skills | `RECOMENDAR_CONCEPTO\|<id> (recomendar un concepto bueno: cumple sus requisitos y aún no se estudia, azul en AHA) \| SUGERIR_PRERREQUISITO\|<id> (sugerir un prerrequisito faltante y bueno del concepto de la pregunta, cuando ese concepto es malo) \| RESPONDER (entregar solo la respuesta del tutor, sin recomendar otro concepto)` |

El nombre del curso y el número de conceptos salen del dominio por defecto [programacion-avanzada-ici2241.json](../../agentes/src/main/resources/dominio/programacion-avanzada-ici2241.json) (`SMAE_DOMINIO` lo reemplaza).

### Modelo-estudiante (`AgenteModeloEstudiante.setup`)

| Componente | Texto inicial |
|---|---|
| Beliefs | `Modelos de usuario -> 0 estudiantes \| Estudiante en curso -> ninguno \| Historial de interacciones -> ninguna` |
| Desires | "Mantener un modelo de usuario AHA fiel de cada estudiante: qué conceptos conoce y cuáles estudió, sin generar conocimiento a partir de conceptos cuyos prerrequisitos no cumple." |
| Intentions | "Esperar solicitudes del orientador para informar o actualizar modelos de usuario." |
| Skills | `INFORMAR_MODELO (consulta determinista: enviar al orientador el modelo de usuario del estudiante) \| REGISTRAR_ESTUDIO\|<id> (marcar el concepto como estudiado y aplicar su 'genera', que vuelve conocidos esos conceptos) \| REGISTRAR_DUDA\|<id> (marcar el concepto como estudiado sin generar conocimiento, cuando sus prerrequisitos no se cumplían)` |

**Estado estructurado y persistencia.** Junto al string de creencias, el agente guarda un `ModeloUsuario` por estudiante en un `LinkedHashMap` y publica sus instantáneas inmutables en un `ConcurrentHashMap` para las lecturas HTTP. Los modelos se persisten en `<SMAE_DATA_DIR>/modelos-estudiantes.json` (por defecto `agentes/data/`, ignorado por git):

- `AgenteModeloEstudiante.guardarModelos` escribe tras cada registro de estudio y cada reinicio. Usa un archivo `.tmp` y lo mueve de forma atómica cuando el sistema de archivos lo permite.
- `cargarModelos` lee el archivo en `setup()` y descarta los ids de concepto que ya no existen en el dominio.
- Si el archivo no se puede interpretar, se renombra a `modelos-estudiantes.json.corrupt-<timestamp>` y el agente empieza vacío.

Lo prueba [PersistenciaModeloEstudianteTest.java](../../agentes/src/test/java/PersistenciaModeloEstudianteTest.java).

### Tutor (`AgenteTutor.setup`)

| Componente | Texto inicial |
|---|---|
| Beliefs | `Curso -> ICI 2241 Programación Avanzada (22 conceptos) \| Concepto identificado -> ninguno \| Contexto RAG -> sin consultar \| Historial de interacciones -> ninguna` |
| Desires | "Responder cada pregunta con presentación adaptativa (AHA): explicar el concepto según lo que el estudiante ya conoce, apoyarme en sus documentos cuando existan y advertirle de los prerrequisitos que le faltan." |
| Intentions | "Esperar solicitudes del orientador con preguntas de estudiantes." |
| Skills | `IDENTIFICAR_CONCEPTO\|<id> (elegir el concepto del curso que trata la pregunta; solo ids del dominio). Tras identificarlo, respondo con la guía del concepto resuelta para el estudiante, el contexto RAG de sus documentos y sus prerrequisitos faltantes` |

### Evolución durante una consulta

Caso derivado del código y de `EntornoE2ETest`: el estudiante `est-flujo` pregunta "¿Qué es el bytecode de Java?" como consulta 1. Su modelo está vacío y `plataforma-java-compilacion` no tiene `requiere`, por lo que es `bueno`. El texto exacto de la clasificación depende del orden del dominio; aquí se abrevia con `...`.

| Momento | Agente | Cambio en `beliefs` |
|---|---|---|
| Llega la consulta por O2A | orientador | Historial pasa de `ninguna` a `Consulta 1 recibida de Entorno (O2A) para 'est-flujo'` (`RecibirConsultasBehaviour.action`) |
| Paso 0 | orientador | Se añade `Consulta 1: 'est-flujo' pregunta «¿Qué es el bytecode de Java?»`; `Consulta en curso -> 1 (est-flujo)` |
| `QUERY_REF` | modelo-estudiante | `Modelos de usuario -> 1 estudiantes`; historial `Consulta 1: el orientador pide el modelo de 'est-flujo'`; `Estudiante en curso -> est-flujo: conoce [], estudió []` |
| `REQUEST` | tutor | Historial `Consulta 1: 'est-flujo' pregunta «...»`; tras ejecutar, `Concepto identificado -> plataforma-java-compilacion` y `Contexto RAG -> 1 fuentes para la consulta 1` (o `sin RAG`) |
| `INFORM` de estudio | modelo-estudiante | Historial `Consulta 1: 'est-flujo' estudió 'plataforma-java-compilacion' (bueno)`; `Estudiante en curso -> est-flujo: conoce [plataforma-java-compilacion], estudió [plataforma-java-compilacion]` |
| Paso 6 | orientador | `Clasificación de enlaces -> est-flujo: plataforma-java-compilacion: neutral; tipos-control-consola: bueno; arreglos-matrices: malo (faltan [tipos-control-consola]); ...`; historial `Consulta 1 ('est-flujo'): RECOMENDAR_CONCEPTO (tipos-control-consola)` |
| Fin | orientador | `Consulta en curso -> ninguna` (`AgenteOrientador.finalizarConsulta`) |

La prueba `EntornoE2ETest.consultaCompletaYModeloDeUsuarioQuePersiste` aserta el resultado observable de esta evolución: `plataforma-java-compilacion` queda `neutral` y conocido, `tipos-control-consola` queda `bueno` y `arreglos-matrices` queda `malo` con `missing: ["tipos-control-consola"]`. La acción es `RECOMENDAR_CONCEPTO` con `tipos-control-consola`. Las cadenas de creencias no se aseveran en el E2E; solo `BDIAgentTest` fija el formato del historial y los reemplazos.

## 4. El bucle MAPE-K en código

En SMAE, K es el BDIS de cada agente (sección 2). Monitor, Analyze, Plan y Execute se implementan de dos formas:

- **`MapekCyclicBehaviour`**: plantilla para los ciclos que reaccionan a un mensaje ACL. La usan el tutor (`TutoriaServer`) y el registro del modelo-estudiante (`RegistrarEstudioServer`).
- **`AtenderConsultaPerformer`**: comportamiento por pasos del orientador. Su ciclo MAPE-K propio está en los pasos 0 (Monitor) y 6 (Monitor, Analyze, Plan y Execute); los pasos intermedios coordinan a los otros agentes.

`InformarModeloServer` (modelo-estudiante) no es un ciclo MAPE-K: es una consulta determinista que devuelve sus propias entradas de traza `monitor` y `execute`.

### 4.1 El ciclo de cada agente

| Agente y comportamiento | Monitor | Analyze | Plan | Execute (actualiza K y responde) | Llamadas al LLM |
|---|---|---|---|---|---|
| tutor, `TutoriaServer` | `REQUEST` del orientador: pregunta, modelo (conocidos y visitados), `workspaceId`, `documentIds` y `history` | En modo `lexica-primero` con ganador léxico único (`AlineacionBdis.identificarLexico`): texto determinista. Si no: `analyzeWithLlm` | Igual: `IDENTIFICAR_CONCEPTO\|<id>` determinista, o `planWithLlm` | `AlineacionBdis.decidirConcepto`; RAG en el gestor (C2) con `partId`; guía resuelta; respuesta con `answerLlm` o respuesta determinista; `INFORM` al orientador | 1, 3 o 4 (4 si el ganador léxico es `malo`: confirmación con el LLM) |
| modelo-estudiante, `RegistrarEstudioServer` | `INFORM` con `conceptId` y `linkClass`; `AlineacionBdis.claseDeRegistro` | Texto determinista `Regla AHA: concepto <clase> -> <comando>` | El mismo texto | `AlineacionBdis.decidirRegistro`; `registrarEstudio` o `registrarDuda`; registro de accesos; persistencia; `INFORM` con el modelo actualizado | 0 |
| orientador, `AtenderConsultaPerformer` (pasos 0 y 6) | Paso 0: la consulta recibida por O2A. Paso 6: la respuesta del tutor y la clasificación de todo el curso con el modelo actualizado | `analyzeWithLlm` | `planWithLlm` con los conceptos `bueno` y los faltantes del concepto de la pregunta | `AlineacionBdis.decidirRecomendacion`; creencias e intención; respuesta C1 (`construirRespuesta`) | 2 |

El detalle de la regla de registro y de cómo avanza el estudiante está en [aha.md](aha.md), secciones 3.6 y 4.

### 4.2 `MapekCyclicBehaviour`

[MapekCyclicBehaviour.java](../../agentes/src/main/java/Comportamientos/MapekCyclicBehaviour.java) define `action()` como método `final`, que ejecuta:

1. `monitor()`: devuelve la percepción o `null`. Con `null` llama a `block()` y espera otro mensaje. Con percepción, limpia la traza del ciclo y registra la fase `monitor`.
2. `analyze(percepcion)`: imprime `[agente | MAPE-K Analyze]` y registra `analyze`.
3. `plan(analisis)`: imprime `[agente | MAPE-K Plan]` y registra `plan`.
4. `execute(plan)`: valida con la Alineación BDIS, actualiza K, responde por ACL y añade sus entradas `execute` con `recordTrace`.

Si `analyze`, `plan` o `execute` lanzan `RuntimeException`, el ciclo imprime `[agente | MAPE-K Error]` y llama a `onFailure`. En el tutor y el modelo-estudiante, `onFailure` responde `FAILURE` por ACL para que el orientador no espere indefinidamente. Un mensaje mal formado se rechaza ya en `monitor()`, que también responde `FAILURE`.

### 4.3 `AtenderConsultaPerformer`

[AtenderConsultaPerformer.java](../../agentes/src/main/java/Comportamientos/AtenderConsultaPerformer.java) reproduce el patrón de pasos de `RequestPerformer` de Parte 5: un `Behaviour` con `step`, un `switch` en `action()` y mensajes ACL con `conversationId` y `replyWith`. `block(200)` evita la espera activa. El orientador lo adopta con `adoptIntention` desde `iniciarConsulta`.

| Paso | Método | Qué hace |
|---|---|---|
| 0 | `solicitarModelo` | Monitor inicial, creencias, descubre agentes en el DF y envía `QUERY_REF` a modelo-estudiante |
| 1 | `recibirModelo` | Recibe el modelo previo; ante un mensaje que no es `INFORM` usa un modelo vacío |
| 2 | `solicitarTutoria` | Envía `REQUEST` al tutor con pregunta, `workspaceId`, `documentIds`, conocidos, visitados y `history` (si viene) |
| 3 | `recibirTutoria` | Recibe respuesta, concepto, fuentes y `ragUsed`; si no hay concepto salta al paso 6. Si el tutor no responde `INFORM`, usa una respuesta genérica |
| 4 | `informarEstudio` | Envía `INFORM` a modelo-estudiante con el concepto y su clase calculada con el modelo previo |
| 5 | `recibirRegistro` | Recibe el modelo actualizado; ante un mensaje que no es `INFORM` sigue con el modelo previo |
| 6 | `decidirRecomendacion` | Clasifica, y ejecuta Monitor, Analyze, Plan y Execute del orientador; completa la consulta |
| 7 (`FIN`) | `onEnd` | `finalizarConsulta` libera al orientador para la siguiente consulta |

**Reinicio de modelo.** Para `DELETE /estudiantes/{studentId}/modelo`, `Entorno` envía una `Consulta.reinicio`. En el paso 0 el orientador envía un `REQUEST` de reinicio a modelo-estudiante (lo atiende `InformarModeloServer`), y en el paso 1 completa la consulta con `{"studentId","reset":true}` y pasa a `FIN`.

**Cancelación.** `action()` comprueba `consulta.estaCancelada()` antes de cada paso, y `decidirRecomendacion` la vuelve a comprobar antes de Analyze y antes de Plan. Si `Entorno` agotó `SMAE_CONSULTA_TIMEOUT_MS`, el orientador abandona la consulta y `DescartarRespuestasTardias` descarta sus respuestas tardías.

- La revisión F01 (feature document, L16) señalaba que el paso 6 no comprobaba la cancelación antes de sus dos llamadas LLM. El código actual sí lo hace, y `EntornoE2ETest.consultaCanceladaNoHacePeticionesLlmEnPaso6` lo prueba.
- Lo que sigue abierto: una llamada LLM ya iniciada no se interrumpe. El tutor tampoco comprueba la cancelación, así que termina su ciclo en curso antes de atender el siguiente `REQUEST`.

### 4.4 Un ciclo MAPE-K

```mermaid
flowchart TD
    A["Monitor: percepción desde ACL u O2A"] --> B{"hay percepción"}
    B -- no --> A0["block y esperar mensaje"]
    B -- si --> C["Analyze"]
    C -->|"LLM (max_tokens 150) o texto determinista"| D["Plan"]
    D -->|"LLM (max_tokens 150) o comando determinista"| E["Execute: AlineacionBdis.decidir..."]
    E --> F{"ComandoPlan válido y cumple reglas AHA"}
    F -- si --> G["Se ejecuta el plan"]
    F -- no, ERROR o texto libre --> H["Regla determinista y ajustada = true"]
    G --> I["Actualizar K y responder"]
    H --> I
    I --> J["Entrada de traza execute"]
```

El LLM solo interviene en Analyze y Plan del orientador y del tutor (y en la respuesta del tutor). El registro del modelo-estudiante es determinista en todas sus fases, y el tutor omite el LLM en Analyze y Plan cuando la identificación léxica basta. La decisión que cambia el estado de K y la respuesta HTTP siempre pasa por `AlineacionBdis`, que es código determinista.

## 5. Skills y "Alineación BDIS"

[AlineacionBdis.java](../../agentes/src/main/java/Aha/AlineacionBdis.java) valida el plan del LLM contra las creencias y las reglas AHA. [ComandoPlan.java](../../agentes/src/main/java/Aha/ComandoPlan.java) extrae el comando `SKILL|arg` del texto del LLM. Si el plan es válido, `Decision.ajustada` es `false`; si no, se aplica la regla determinista y `ajustada` es `true` (la traza antepone "Alineación BDIS: ").

### Orientador (`AlineacionBdis.decidirRecomendacion`)

| Skill | Formato | Condición que debe cumplir el plan | Respaldo determinista |
|---|---|---|---|
| `RECOMENDAR_CONCEPTO` | `RECOMENDAR_CONCEPTO\|id` | El concepto existe y su clase es `bueno` | Ver regla común abajo |
| `SUGERIR_PRERREQUISITO` | `SUGERIR_PRERREQUISITO\|id` | El id está entre los `faltantes` del concepto de la pregunta y su clase es `bueno` | Ver regla común abajo |
| `RESPONDER` | `RESPONDER` | Siempre válido | No aplica (se acepta tal cual) |

Regla común del orientador cuando el plan no vale:

1. Si el concepto de la pregunta es `malo`, `SUGERIR_PRERREQUISITO` con el primer faltante cuya clase sea `bueno`.
2. Si no, `RECOMENDAR_CONCEPTO` con el primer concepto `bueno` en el orden del dominio.
3. Si no hay ninguno, `RESPONDER`.

### Modelo-estudiante (`AlineacionBdis.decidirRegistro`)

El registro no pasa por el LLM. `RegistrarEstudioServer` aplica la regla clásica de AHA!, en la que toda lectura de un tema disponible cuenta como estudiada:

- `analyze` y `plan` devuelven texto determinista que nombra la regla, por ejemplo `Regla AHA: concepto bueno -> REGISTRAR_ESTUDIO|<id>`.
- `execute` ejecuta la decisión de `AlineacionBdis.decidirRegistro(clase, id)`.

| Clase de enlace | Comando | Efecto |
|---|---|---|
| `bueno` o `neutral` | `REGISTRAR_ESTUDIO\|id` | Marca el concepto como visitado y aplica `genera` (los conceptos generados pasan a conocidos) |
| `malo` | `REGISTRAR_DUDA\|id` | Solo marca el concepto como visitado, sin generar conocimiento |

- La clase la informa el orientador en el `INFORM`. Si falta o es desconocida, `AlineacionBdis.claseDeRegistro` la calcula localmente con `MotorAdaptacion.clasificar` antes de registrar.
- `REGISTRAR_ESTUDIO` y `REGISTRAR_DUDA` reutilizan `MotorAdaptacion.registrarEstudio` y `registrarDuda` ([MotorAdaptacion.java](../../agentes/src/main/java/Aha/MotorAdaptacion.java)).
- `INFORMAR_MODELO` tampoco usa LLM ([InformarModeloServer.java](../../agentes/src/main/java/Comportamientos/InformarModeloServer.java)).
- La regla para conceptos `malo` es una suposición del proyecto, porque el artículo AHA de 1998 no define actualización para lecturas indeseables (feature document, S4 y L4).

### Tutor (`AlineacionBdis.decidirConcepto`)

| Skill | Formato | Condición que debe cumplir el plan | Respaldo determinista |
|---|---|---|---|
| `IDENTIFICAR_CONCEPTO` | `IDENTIFICAR_CONCEPTO\|id` | `ModeloDominio.idCanonico(id)` resuelve a un id del dominio (sin distinguir mayúsculas) | Coincidencia léxica (`identificarLexico`). Si no hay coincidencia, concepto `null` (el comando se muestra como `IDENTIFICAR_CONCEPTO\|null`) |

`AlineacionBdis.identificarLexico` compara las palabras de la pregunta de 4 o más letras, sin tildes y con plural simple, con el id (2 puntos por palabra) y el nombre (1 punto) de cada concepto. Si dos o más conceptos empatan en el puntaje máximo, devuelve `null`: en modo `lexica-primero` la ambigüedad queda a cargo del LLM.

La respuesta del tutor no pasa por una skill con argumento. Si `answerLlm` devuelve vacío o `ERROR`, `TutoriaServer.respuestaDeterminista` entrega la guía resuelta del curso, los prerrequisitos faltantes y los fragmentos RAG, con la nota "(Respuesta generada sin el modelo de lenguaje.)".

### Cómo se interpreta el plan

`ComandoPlan.analizar` toma la **primera** skill permitida que aparezca como palabra completa, sin distinguir mayúsculas. El argumento después de `|` es opcional.

- **Planes envueltos en Markdown se aceptan.** El patrón tolera `*`, `_` y comillas inversas alrededor de la skill (por ejemplo `**RESPONDER**` o `` `RECOMENDAR_CONCEPTO|variables` ``). El argumento se limpia de comillas, `<>`, paréntesis y puntuación final. La revisión F03 (feature document, L17) sugería esta tolerancia y el código actual la implementa; ver `comandoPlanAceptaComandosEnvueltosEnMarkdown` en `AlineacionBdisTest`.
- **`ERROR` o texto sin comando.** Cuando `LlmClient` no puede completar la llamada devuelve el texto `ERROR`. `analizar` no encuentra ninguna skill, devuelve `Optional.empty()` y se aplica el respaldo determinista. Lo mismo ocurre con texto libre sin skill, con una skill de otro agente o con un id que no cumple la condición.
- `plan == null` o en blanco también devuelve vacío.

## 6. La traza

Cada agente acumula `EntradaTraza(agent, phase, text)` ([EntradaTraza.java](../../agentes/src/main/java/Agentes/EntradaTraza.java)); `EntradaTraza.de` recorta el texto a 600 caracteres y añade `…`. Las fases son `monitor`, `analyze`, `plan` y `execute`.

1. `MapekCyclicBehaviour` registra monitor, analyze y plan; el `execute()` de cada subclase añade las entradas `execute` con `recordTrace`.
2. Modelo-estudiante y tutor devuelven su traza dentro del contenido JSON de su respuesta ACL (`"trace": [...]`).
3. `AtenderConsultaPerformer` la une en orden en `traza` (`ContenidoAcl.trazaDesde`), añade las entradas propias del orientador (`registrar`) y la incluye como `trace` en `construirRespuesta`.
4. El gateway devuelve la respuesta de la consulta como cuerpo C1 (ver [sistema.md](sistema.md)); el proxy del gestor la relaya.
5. En la interfaz:
   - [parse.ts](../../lib/agents/parse.ts) valida cada paso (agent, phase, text).
   - [mapek-trace.tsx](../../components/smae/mapek-trace.tsx) lo muestra en un panel plegable "Traza MAPE-K", agrupado por agente, con las etiquetas de fase `Monitorear`, `Analizar`, `Planificar` y `Ejecutar` (`PHASE_LABELS` en [agents-view.ts](../../lib/ui/agents-view.ts)).
   - [agent-result.tsx](../../components/smae/agent-result.tsx) lo incluye en el resultado de cada consulta de la vista de administración.

Orden típico de la traza de una consulta con concepto identificado:

1. orientador `monitor`;
2. modelo-estudiante `monitor` y `execute` (`INFORMAR_MODELO`);
3. tutor `monitor`, `analyze`, `plan` y varias entradas `execute` (concepto, RAG y respuesta). Con identificación léxica, `analyze` y `plan` dicen "Identificación léxica directa (sin LLM)" y "(concepto identificado léxicamente sin LLM)";
4. modelo-estudiante `monitor`, `analyze`, `plan` y `execute` (las dos intermedias con el texto de la regla AHA, sin LLM);
5. orientador `monitor`, `analyze`, `plan` y `execute`.

`EntornoE2ETest.verificarFormaC1` fija la forma de cada entrada (agente, fase y texto), y la prueba E2E comprueba que aparecen los tres agentes.

## 7. Ajustes del LLM

[LlmClient.java](../../agentes/src/main/java/Agentes/LlmClient.java) llama a `POST {LLM_BASE_URL}/v1/chat/completions`.

| Ajuste | Valor | Dónde |
|---|---|---|
| Protocolo | HTTP/1.1 forzado (evita que Uvicorn/FastAPI pierda el body al intentar HTTP/2) | Constructor de `LlmClient` y `complete` |
| `chat_template_kwargs` | `{"enable_thinking": false}` | `LlmClient.complete` |
| `<think>` | Se eliminan los bloques `<think>...</think>` aunque el modelo los emita | `LlmClient.complete` |
| `temperature` | `0.1` | `LlmClient.complete` |
| `max_tokens` analyze/plan | `150` | `LlmClient.MAX_TOKENS_PLAN`, vía `askLlm` |
| `max_tokens` respuesta del tutor | `512` por defecto; `SMAE_LLM_MAX_TOKENS_RESPUESTA` lo cambia | `LlmClient.MAX_TOKENS_RESPUESTA_POR_DEFECTO`, vía `answerLlm` |
| Timeout | 60 s por llamada; conexión como máximo 10 s | `LlmClient.TIMEOUT_POR_DEFECTO` y constructor |
| Fallo | Devuelve el texto `ERROR` e imprime el motivo por `System.err` | `LlmClient.complete` |

Variables de entorno: `LLM_BASE_URL` (por defecto `http://127.0.0.1:8000`), `LLM_MODEL` (por defecto `RedHatAI/Qwen3.5-4B-quantized.w4a16`) y `SMAE_LLM_MAX_TOKENS_RESPUESTA`. El Javadoc de `LlmClient` indica que son las mismas variables que usa el gestor. Con `Entorno`, las lee `Entorno.Configuracion.desdeEntorno` y `Entorno` construye el cliente con esos valores. El cliente es inyectable (`new LlmClient(baseUrl, model)`) y las pruebas lo apuntan a un servidor HTTP de prueba ([LlmClientTest.java](../../agentes/src/test/java/Agentes/LlmClientTest.java)). Ver [../operacion.md](../operacion.md) para el resto de variables `SMAE_*` y [stack.md](stack.md) para el modelo y su servidor.

## 8. Justificación de diseño y límites

**Por qué existe el respaldo determinista.** Los modelos pequeños (de 0.8B a 4B parámetros, cuantizados o no) rompen con frecuencia el formato `SKILL|arg`: añaden texto, eligen un id inexistente o devuelven un concepto `malo`. Si el plan del LLM fuera la verdad, un formato roto produciría una recomendación inválida o una actualización incorrecta del modelo del estudiante. Por eso el LLM propone y la Alineación BDIS dispone: el plan solo se ejecuta si cumple las reglas AHA y, si no, una regla determinista produce una decisión equivalente. El servicio sigue respondiendo aunque el LLM esté caído: los agentes aplican el respaldo ante `ERROR`.

**Llamadas al LLM por pregunta.** Las llamadas son secuenciales. El modo de identificación lo fija `SMAE_TUTOR_IDENTIFICACION` (`lexica-primero` por defecto, o `llm`):

| Llamada | Agente | `lexica-primero`, con ganador léxico único no `malo` | `lexica-primero`, sin ganador único | `llm` |
|---|---|---|---|---|
| Analyze | tutor | 0 (texto determinista) | 1 | 1 |
| Plan | tutor | 0 (comando determinista) | 1 | 1 |
| Respuesta (`answerLlm`) | tutor | 1 | 1 | 1 |
| Analyze y Plan del registro | modelo-estudiante | 0 (regla AHA) | 0 | 0 |
| Analyze | orientador | 1 | 1 | 1 |
| Plan | orientador | 1 | 1 | 1 |
| **Total** | | **3** | **5** | **5** |

- Si el ganador léxico único es `malo`, el tutor lo confirma con el LLM: hace analyze y plan (2 llamadas), no hay respuesta LLM ni RAG, y el total es 4 (2 del tutor y 2 del orientador).
- [TutorIdentificacionTest.java](../../agentes/src/test/java/TutorIdentificacionTest.java) verifica los totales 3 y 5 contra un LLM simulado; [TutorBloqueoEstrictoTest.java](../../agentes/src/test/java/TutorBloqueoEstrictoTest.java) verifica el total 4.
- Antes de la regla AHA determinista, el registro sumaba 2 llamadas más.
- Cada llamada tiene un timeout de 60 s. Si el LLM tarda el máximo en cada llamada, la suma (3 × 60 s o 5 × 60 s) supera el tiempo máximo por defecto de una consulta (`SMAE_CONSULTA_TIMEOUT_MS`, 120 s), y la consulta vence con 504.
- No hay mediciones de latencia en el repositorio.

**Decisión por reglas AHA (`SMAE_DECISION_AHA`).** El modelo-estudiante registra siempre con la regla AHA, sin LLM y con cualquier valor: estudio si el concepto no era malo y duda si lo era. Con el valor por defecto, `reglas-primero`, el orientador tampoco llama al LLM cuando la regla AHA ya deja una sola decisión razonable, igual que el tutor con la identificación léxica: sugiere el prerrequisito bueno que le falta a un concepto malo o responde sin recomendar si no hay conceptos buenos. Solo cuando hay varios conceptos buenos para elegir decide el LLM. Las cuatro fases MAPE-K siguen en la traza: analyze y plan registran la regla y el texto `regla AHA sin LLM`. Cuando la regla decide, la consulta hace 2 llamadas menos que las indicadas arriba: por ejemplo, 1 con un ganador léxico que no es malo y sin conceptos buenos que recomendar, o 2 con un ganador léxico malo que tiene un prerrequisito bueno (solo las del tutor que lo confirma). Con `SMAE_DECISION_AHA=llm` el orientador mantiene el ciclo completo con el LLM.

**Historial acotado.** `SMAE_MAX_HISTORIAL` limita las creencias porque el servicio no termina; sin límite, el prompt crecería con cada consulta y se saturaría el contexto del modelo. También se acota el registro de accesos del modelo de usuario (`ModeloUsuario.MAX_REGISTRO = 20`).

**Riesgos abiertos.**

- **Fidelidad del LLM.** Con respaldo activo en muchas consultas, el análisis y el plan del LLM aportan poco; la traza lo muestra con "Alineación BDIS: ...". No se midió qué proporción de planes llega válida.
- **Cancelación.** Una llamada LLM ya iniciada no se interrumpe cuando la consulta vence; el tutor termina su ciclo en curso (sección 4.3).
- **Segmentos de creencias.** F05 (L16): `updateBeliefSegment` no limita la expresión regular a la cabecera del segmento.
- **Inyección en documentos.** F04 (L16): `TutoriaServer.neutralizar` solo escapa las etiquetas `<documentos>`; el contenido sigue siendo texto no confiable que depende de las reglas del prompt del tutor (`TutoriaServer.SISTEMA_TUTOR`).
- **Persistencia local.** Los modelos de usuario se guardan en un archivo JSON local de un solo proceso (`SMAE_DATA_DIR`). No hay base de datos ni réplica.
- **Una consulta a la vez.** El FIFO serializa a todos los estudiantes; ver [../KNOWN_LIMITATIONS.md](../KNOWN_LIMITATIONS.md) y [../SCALING_MULTI_AGENT.md](../SCALING_MULTI_AGENT.md).

## Referencias

- Código de SMAE: [BDIAgent.java](../../agentes/src/main/java/Agentes/BDIAgent.java), [LlmClient.java](../../agentes/src/main/java/Agentes/LlmClient.java), [AgenteOrientador.java](../../agentes/src/main/java/Agentes/AgenteOrientador.java), [AgenteModeloEstudiante.java](../../agentes/src/main/java/Agentes/AgenteModeloEstudiante.java), [AgenteTutor.java](../../agentes/src/main/java/Agentes/AgenteTutor.java), [ContextoAgentes.java](../../agentes/src/main/java/Agentes/ContextoAgentes.java), [EntradaTraza.java](../../agentes/src/main/java/Agentes/EntradaTraza.java), [MapekCyclicBehaviour.java](../../agentes/src/main/java/Comportamientos/MapekCyclicBehaviour.java), [AtenderConsultaPerformer.java](../../agentes/src/main/java/Comportamientos/AtenderConsultaPerformer.java), [TutoriaServer.java](../../agentes/src/main/java/Comportamientos/TutoriaServer.java), [RegistrarEstudioServer.java](../../agentes/src/main/java/Comportamientos/RegistrarEstudioServer.java), [InformarModeloServer.java](../../agentes/src/main/java/Comportamientos/InformarModeloServer.java), [AlineacionBdis.java](../../agentes/src/main/java/Aha/AlineacionBdis.java), [ComandoPlan.java](../../agentes/src/main/java/Aha/ComandoPlan.java), [MotorAdaptacion.java](../../agentes/src/main/java/Aha/MotorAdaptacion.java).
- Interfaz: [parse.ts](../../lib/agents/parse.ts), [mapek-trace.tsx](../../components/smae/mapek-trace.tsx), [agent-result.tsx](../../components/smae/agent-result.tsx), [agents-view.ts](../../lib/ui/agents-view.ts).
- Pruebas: [BDIAgentTest.java](../../agentes/src/test/java/Agentes/BDIAgentTest.java), [AlineacionBdisTest.java](../../agentes/src/test/java/Aha/AlineacionBdisTest.java), [EntornoE2ETest.java](../../agentes/src/test/java/EntornoE2ETest.java), [TutorIdentificacionTest.java](../../agentes/src/test/java/TutorIdentificacionTest.java), [PersistenciaModeloEstudianteTest.java](../../agentes/src/test/java/PersistenciaModeloEstudianteTest.java), [LlmClientTest.java](../../agentes/src/test/java/Agentes/LlmClientTest.java).
- Parte 5: repositorio `RenatoEspina/Parte-5-mi-implementacion` (`BDIAgent`, `LlmClient`, `MapekCyclicBehaviour`, `RequestPerformer`, `Entorno`).
- Artículo: Nascimento, Alencar, Cowan, "Self-Adaptive Large Language Model (LLM)-Based Multiagent Systems", ACSOS-C 2023.
- Especificación y revisiones: `odd/tasks/smae-student-support-agents.md` (S3, S4, S5, L16, L17).

## Pendiente / no verificado

- No se ejecutó el sistema con un LLM real: las afirmaciones sobre qué tan seguido un modelo pequeño rompe el formato son una motivación de diseño, no una medición.
- Las cadenas exactas de `Clasificación de enlaces` en la tabla de evolución se abrevian (`...`); su contenido completo depende del dominio y no se aserta en las pruebas.
- Las comparaciones con Parte 5 (nombres de clases, skills y comportamiento del mercado) no se volvieron a verificar: ese repositorio no está en este espacio de trabajo.
