# Dominio del subsistema de agentes (agentes/)

Este documento constituye el mapa de código del proyecto Java/JADE ubicado en `agentes/`. Describe la arquitectura de paquetes, los tres agentes de apoyo estudiantil, sus comportamientos cíclicos y de orquestación, la pasarela HTTP de `Entorno`, la especificación del modelo de dominio en JSON y la infraestructura de pruebas automatizadas. Los fundamentos conceptuales de hipermedia adaptativa y agentes cognitivos se detallan en las especificaciones hermanas [AHA!](../arquitectura/aha.md) y [BDIS + MAPE-K](../arquitectura/bdis-mapek.md).

## Estructura general de paquetes

El subsistema se organiza en tres paquetes con nombre bajo `src/main/java/`, una clase de arranque en el paquete por defecto y recursos declarativos:

- `Aha`: Núcleo de adaptación desacoplado de JADE. Gestiona la sintaxis de requisitos, fragmentos condicionales, carga y validación de cursos, superposición booleana de usuarios y las reglas de decisión ("Alineación BDIS").
- `Agentes`: Implementación de los agentes cognitivos basados en `BDIAgent`, clientes de red para modelos de lenguaje e indexación RAG, contexto de sesión y contratos de intercambio de mensajes.
- `Comportamientos`: Ciclos MAPE-K periódicos, receptores O2A y la máquina de estados que orquesta cada consulta estudiantil.
- Paquete por defecto (`Entorno.java`): Punto de entrada del sistema, inicializador del contenedor JADE, despachador secuencial de consultas y servidor de la pasarela HTTP (contrato C1).
- Recursos (`dominio/programacion-avanzada-ici2241.json`): Archivo base con la estructura conceptual del curso ICI 2241 Programación Avanzada.

```mermaid
flowchart TD
    subgraph Dominio_AHA["Paquete Aha (Núcleo de Adaptación)"]
        MD["ModeloDominio"] --> AE["AnalizadorExpresiones"]
        MD --> PG["PlantillaGuia"]
        MA["MotorAdaptacion"] --> MD
        MA --> MU["ModeloUsuario"]
        AB["AlineacionBdis"] --> CP["ComandoPlan"]
    end

    subgraph Agentes_JADE["Paquete Agentes (BDIS)"]
        AO["AgenteOrientador"] --> BDI["BDIAgent"]
        AME["AgenteModeloEstudiante"] --> BDI
        AT["AgenteTutor"] --> BDI
        AT --> LLM["LlmClient"]
        AO --> LLM
        AT --> RAG["RagClient"]
    end

    subgraph Comportamientos_JADE["Paquete Comportamientos (MAPE-K)"]
        ACP["AtenderConsultaPerformer"]
        IMS["InformarModeloServer"]
        RES["RegistrarEstudioServer"]
        TS["TutoriaServer"]
    end

    subgraph Infraestructura["Paquete por defecto"]
        ENT["Entorno (Pasarela C1 / Despachador)"]
    end

    ENT -- "O2A (Consulta)" --> AO
    AO -- "Adopta" --> ACP
    ACP -- "QUERY_REF" --> IMS
    ACP -- "REQUEST" --> TS
    ACP -- "INFORM" --> RES
    ACP -- "Valida decisiones" --> AB
    TS -- "HTTP C2" --> GestorRAG["Gestor RAG (Next.js)"]
    TS -- "HTTP /v1" --> ServidorLLM["vLLM (OpenAI-compatible)"]
    RES -- "Actualiza modelo" --> MA
    IMS -- "Consulta estado" --> MU
```

## Tablas de referencia por paquete

### Paquete `Aha`

| Clase | Responsabilidad | Métodos públicos clave | Colaboradores |
|---|---|---|---|
| [`AnalizadorExpresiones`](../../agentes/src/main/java/Aha/AnalizadorExpresiones.java) | Analizador sintáctico descendente recursivo de expresiones booleanas (`and`, `or`, `not`, paréntesis). | `analizar(String)`, `esIdentificadorValido(String)` | [`Expresion`](../../agentes/src/main/java/Aha/Expresion.java), [`ErrorDominio`](../../agentes/src/main/java/Aha/ErrorDominio.java) |
| [`Expresion`](../../agentes/src/main/java/Aha/Expresion.java) | Árbol de sintaxis abstracta sellado (`Verdadero`, `Ref`, `No`, `Y`, `O`) para requisitos conceptuales. | `evaluar(Predicate)`, `faltantes(Predicate)`, `referencias()` | [`AnalizadorExpresiones`](../../agentes/src/main/java/Aha/AnalizadorExpresiones.java) |
| [`ModeloDominio`](../../agentes/src/main/java/Aha/ModeloDominio.java) | Carga, parseo JSON con Jackson y validación integral del curso, sus partes y sus conceptos. | `cargar(String)`, `cargarDesdeEntorno()`, `desdeJson(String, String)`, `buscar(String)`, `idCanonico(String)`, `conceptos()`, `partes()`, `parteDe(String)`, `ids()` | [`Parte`](../../agentes/src/main/java/Aha/Parte.java), [`Concepto`](../../agentes/src/main/java/Aha/Concepto.java), [`ErrorDominio`](../../agentes/src/main/java/Aha/ErrorDominio.java) |
| [`Parte`](../../agentes/src/main/java/Aha/Parte.java) | Record inmutable con metadatos de una parte o unidad del curso (`id`, `nombre`, `conceptos`). | Componentes del record | [`ModeloDominio`](../../agentes/src/main/java/Aha/ModeloDominio.java) |
| [`Concepto`](../../agentes/src/main/java/Aha/Concepto.java) | Record inmutable del concepto: `id`, `nombre`, `parteId`, `requiere` (texto original), `requisito` (expresión analizada), `genera`, `guia` (texto original) y `plantilla` (guía analizada). | Componentes del record | [`Expresion`](../../agentes/src/main/java/Aha/Expresion.java), [`PlantillaGuia`](../../agentes/src/main/java/Aha/PlantillaGuia.java) |
| [`PlantillaGuia`](../../agentes/src/main/java/Aha/PlantillaGuia.java) | Parser y evaluador de directivas condicionales `<!-- if EXPR -->...<!-- else -->...<!-- endif -->`. | `analizar(String)`, `resolver(Predicate)` | [`AnalizadorExpresiones`](../../agentes/src/main/java/Aha/AnalizadorExpresiones.java), [`ErrorDominio`](../../agentes/src/main/java/Aha/ErrorDominio.java) |
| [`ClaseEnlace`](../../agentes/src/main/java/Aha/ClaseEnlace.java) | Enumeración de anotación de enlaces adaptativos (`BUENO`, `NEUTRAL`, `MALO`). | `valor()`, `desdeValor(String)` | [`MotorAdaptacion`](../../agentes/src/main/java/Aha/MotorAdaptacion.java) |
| [`ConceptoClasificado`](../../agentes/src/main/java/Aha/ConceptoClasificado.java) | Record con el resultado de clasificación de un concepto para un estudiante y prerrequisitos faltantes. | Componentes del record | [`Concepto`](../../agentes/src/main/java/Aha/Concepto.java), [`ClaseEnlace`](../../agentes/src/main/java/Aha/ClaseEnlace.java) |
| [`ModeloUsuario`](../../agentes/src/main/java/Aha/ModeloUsuario.java) | Superposición booleana (conceptos conocidos), conceptos visitados, registro de accesos acotado a 20 entradas (texto y `EntradaAcceso` estructurada) e instantánea inmutable (`Instantanea`). | `desde(...)`, `conoce(String)`, `visito(String)`, `marcarConocido(String)`, `marcarVisitado(String)`, `registrarAcceso(String)`, `instantanea()` | [`ContenidoAcl`](../../agentes/src/main/java/Agentes/ContenidoAcl.java), [`AgenteModeloEstudiante`](../../agentes/src/main/java/Agentes/AgenteModeloEstudiante.java) |
| [`MotorAdaptacion`](../../agentes/src/main/java/Aha/MotorAdaptacion.java) | Motor de inferencia AHA para clasificar conceptos, aplicar transiciones `genera` y resolver guías adaptadas. | `clasificar(Concepto, ModeloUsuario)`, `clasificarTodos(ModeloUsuario)`, `registrarEstudio(...)`, `registrarDuda(...)`, `resolverGuia(...)` | [`ModeloDominio`](../../agentes/src/main/java/Aha/ModeloDominio.java), [`ModeloUsuario`](../../agentes/src/main/java/Aha/ModeloUsuario.java) |
| [`ComandoPlan`](../../agentes/src/main/java/Aha/ComandoPlan.java) | Extractor mediante expresiones regulares de comandos `SKILL\|arg` desde respuestas de texto del LLM. | `analizar(String, Collection<String>)` | [`AlineacionBdis`](../../agentes/src/main/java/Aha/AlineacionBdis.java) |
| [`AlineacionBdis`](../../agentes/src/main/java/Aha/AlineacionBdis.java) | Validación y corrección determinista de planes propuestos por el LLM contra el estado BDIS y reglas AHA; además decide el registro de estudio sin LLM e identifica conceptos por coincidencia léxica. | `decidirRecomendacion(...)`, `decidirRegistro(ClaseEnlace, String)`, `claseDeRegistro(...)`, `decidirConcepto(...)`, `identificarLexico(ModeloDominio, String)` | [`ComandoPlan`](../../agentes/src/main/java/Aha/ComandoPlan.java), [`MotorAdaptacion`](../../agentes/src/main/java/Aha/MotorAdaptacion.java) |
| [`ErrorDominio`](../../agentes/src/main/java/Aha/ErrorDominio.java) | Excepción de tiempo de ejecución ante inconsistencias sintácticas o semánticas del dominio. | Constructores | [`ModeloDominio`](../../agentes/src/main/java/Aha/ModeloDominio.java), [`AnalizadorExpresiones`](../../agentes/src/main/java/Aha/AnalizadorExpresiones.java) |

### Paquete `Agentes`

| Clase | Responsabilidad | Métodos públicos clave | Colaboradores |
|---|---|---|---|
| [`BDIAgent`](../../agentes/src/main/java/Agentes/BDIAgent.java) | Clase base de agente JADE con estructura BDIS, MAPE-K, conciencia de sesión e historial acotado. | `mutateBeliefs(String)`, `updateBeliefSegment(String, String)`, `adoptIntention(String, Behaviour)`, `analyzeWithLlm(...)`, `planWithLlm(...)` | [`LlmClient`](../../agentes/src/main/java/Agentes/LlmClient.java) |
| [`AgenteOrientador`](../../agentes/src/main/java/Agentes/AgenteOrientador.java) | Motor de adaptación AHA. Recibe consultas O2A, orquesta a los agentes colaboradores y define recomendaciones. | `setup()`, `takeDown()`, `iniciarConsulta(Consulta)`, `finalizarConsulta()`, `hayConsultaEnCurso()`, `getConversacionActual()` | [`AtenderConsultaPerformer`](../../agentes/src/main/java/Comportamientos/AtenderConsultaPerformer.java), [`ContextoAgentes`](../../agentes/src/main/java/Agentes/ContextoAgentes.java) |
| [`AgenteModeloEstudiante`](../../agentes/src/main/java/Agentes/AgenteModeloEstudiante.java) | Custodio del modelo de usuario AHA de cada estudiante: lo mantiene en memoria, lo persiste en `modelos-estudiantes.json` y publica instantáneas inmutables. | `setup()`, `takeDown()`, `modeloDe(String)`, `reflejarEstudiante(ModeloUsuario)`, `reiniciarModelo(String)`, `guardarModelos()`, `instantaneaDe(String)`, `modeloComoJson(ModeloUsuario)` | [`ModeloUsuario`](../../agentes/src/main/java/Aha/ModeloUsuario.java), [`ContenidoAcl`](../../agentes/src/main/java/Agentes/ContenidoAcl.java) |
| [`AgenteTutor`](../../agentes/src/main/java/Agentes/AgenteTutor.java) | Modelo de dominio y generador de respuestas adaptativas con apoyo de recuperación RAG. | `setup()`, `takeDown()`, `getContexto()` | [`TutoriaServer`](../../agentes/src/main/java/Comportamientos/TutoriaServer.java), [`RagClient`](../../agentes/src/main/java/Agentes/RagClient.java) |
| [`Consulta`](../../agentes/src/main/java/Agentes/Consulta.java) | Encapsula una consulta o solicitud de reinicio entregada vía O2A, con su historial de conversación opcional, su `CompletableFuture` y su cancelación. | `reinicio(String)`, `esReinicio()`, `history()`, `asignarNumero(int)`, `completar(ObjectNode)`, `fallar(Throwable)`, `cancelar()`, `estaCancelada()`, `conversationId()`, `numero()` | [`Entorno`](../../agentes/src/main/java/Entorno.java), [`AgenteOrientador`](../../agentes/src/main/java/Agentes/AgenteOrientador.java) |
| [`ContextoAgentes`](../../agentes/src/main/java/Agentes/ContextoAgentes.java) | Record con la configuración e instancias compartidas que `Entorno` pasa como primer argumento JADE: dominio, motor, clientes LLM y RAG, tamaño del historial, registro, directorio de datos y modo de identificación del tutor. | `de(Agent)`, `desdeEntorno()` | [`ModeloDominio`](../../agentes/src/main/java/Aha/ModeloDominio.java), [`LlmClient`](../../agentes/src/main/java/Agentes/LlmClient.java), [`RagClient`](../../agentes/src/main/java/Agentes/RagClient.java) |
| [`ContenidoAcl`](../../agentes/src/main/java/Agentes/ContenidoAcl.java) | Serialización/deserialización JSON de mensajes ACL y filtros de coincidencia por conversación. | `leer(String)`, `escribir(JsonNode)`, `modelo(ModeloUsuario)`, `modeloDesde(...)`, `traza(...)`, `trazaDesde(JsonNode)`, `deConsulta(int)`, `recortar(String, int)` | [`ModeloUsuario`](../../agentes/src/main/java/Aha/ModeloUsuario.java), [`EntradaTraza`](../../agentes/src/main/java/Agentes/EntradaTraza.java) |
| [`EntradaTraza`](../../agentes/src/main/java/Agentes/EntradaTraza.java) | Registro inmutable de auditoría para cada fase MAPE-K (`agent`, `phase`, `text`). | `de(String, String, String)` | [`ContenidoAcl`](../../agentes/src/main/java/Agentes/ContenidoAcl.java) |
| [`LlmClient`](../../agentes/src/main/java/Agentes/LlmClient.java) | Cliente HTTP/1.1 para vLLM OpenAI-compatible con desactivación de `<think>`, 150 tokens para analyze/plan, tokens configurables para la respuesta y timeout de 60 s. | `askLlm(String, String)`, `answerLlm(String, String)`, `desdeEntorno(Map)` | [`BDIAgent`](../../agentes/src/main/java/Agentes/BDIAgent.java) |
| [`RagClient`](../../agentes/src/main/java/Agentes/RagClient.java) | Cliente HTTP/1.1 para el endpoint de búsqueda RAG del gestor (`POST /api/rag/search`, contrato C2), con envío de `partId`, lectura de `scope`/`strategy` y timeout de 30 s. Nunca lanza: ante cualquier fallo devuelve un resultado sin RAG con el motivo. | `buscar(String, String, List<String>)`, `buscar(String, String, List<String>, String)`, `desdeEntorno(Map)` | [`AgenteTutor`](../../agentes/src/main/java/Agentes/AgenteTutor.java) |
| [`RegistroAgentes`](../../agentes/src/main/java/Agentes/RegistroAgentes.java) | Interfaz de registro para coordinar la disponibilidad de agentes activos con `Entorno`. | `registrarAgente(String, BDIAgent)`, `retirarAgente(String)` | [`Entorno`](../../agentes/src/main/java/Entorno.java) |

### Paquete `Comportamientos`

| Clase | Responsabilidad | Métodos públicos clave | Colaboradores |
|---|---|---|---|
| [`MapekCyclicBehaviour`](../../agentes/src/main/java/Comportamientos/MapekCyclicBehaviour.java) | Comportamiento cíclico base que estructura la secuencia Monitor → Analyze → Plan → Execute con trazas. | `action()`, `monitor()`, `analyze(...)`, `plan(...)`, `execute(...)`, `onFailure(...)` | [`BDIAgent`](../../agentes/src/main/java/Agentes/BDIAgent.java), [`EntradaTraza`](../../agentes/src/main/java/Agentes/EntradaTraza.java) |
| [`RecibirConsultasBehaviour`](../../agentes/src/main/java/Comportamientos/RecibirConsultasBehaviour.java) | Comportamiento cíclico que extrae consultas O2A secuencialmente cuando el orientador está desocupado. | `action()` | [`AgenteOrientador`](../../agentes/src/main/java/Agentes/AgenteOrientador.java), [`Consulta`](../../agentes/src/main/java/Agentes/Consulta.java) |
| [`DescartarRespuestasTardias`](../../agentes/src/main/java/Comportamientos/DescartarRespuestasTardias.java) | Comportamiento cíclico que consume y desecha mensajes ACL de consultas ya expiradas o cerradas. | `action()` | [`AgenteOrientador`](../../agentes/src/main/java/Agentes/AgenteOrientador.java) |
| [`AtenderConsultaPerformer`](../../agentes/src/main/java/Comportamientos/AtenderConsultaPerformer.java) | Orquestador por pasos (máquina de estados 0..7) de una consulta estudiantil individual. | `action()`, `done()`, `onEnd()` | [`AgenteOrientador`](../../agentes/src/main/java/Agentes/AgenteOrientador.java), [`Consulta`](../../agentes/src/main/java/Agentes/Consulta.java), [`AlineacionBdis`](../../agentes/src/main/java/Aha/AlineacionBdis.java) |
| [`InformarModeloServer`](../../agentes/src/main/java/Comportamientos/InformarModeloServer.java) | Atiende `QUERY_REF` respondiendo con el modelo del usuario sin usar LLM, y `REQUEST` de reinicio de modelo en el hilo del agente. | `action()` | [`AgenteModeloEstudiante`](../../agentes/src/main/java/Agentes/AgenteModeloEstudiante.java) |
| [`RegistrarEstudioServer`](../../agentes/src/main/java/Comportamientos/RegistrarEstudioServer.java) | Ciclo MAPE-K determinista (sin LLM) que recibe `INFORM`, decide por regla AHA si registrar estudio o duda, y actualiza el modelo. | `monitor()`, `analyze(...)`, `plan(...)`, `execute(...)` | [`AgenteModeloEstudiante`](../../agentes/src/main/java/Agentes/AgenteModeloEstudiante.java), [`AlineacionBdis`](../../agentes/src/main/java/Aha/AlineacionBdis.java) |
| [`TutoriaServer`](../../agentes/src/main/java/Comportamientos/TutoriaServer.java) | Ciclo MAPE-K que atiende `REQUEST`, identifica el concepto (léxico primero o LLM, según `SMAE_TUTOR_IDENTIFICACION`), consulta RAG y redacta la respuesta adaptada. | `monitor()`, `analyze(...)`, `plan(...)`, `execute(...)` | [`AgenteTutor`](../../agentes/src/main/java/Agentes/AgenteTutor.java), [`RagClient`](../../agentes/src/main/java/Agentes/RagClient.java), [`LlmClient`](../../agentes/src/main/java/Agentes/LlmClient.java) |

### Paquete por defecto

| Clase | Responsabilidad | Métodos públicos clave | Colaboradores |
|---|---|---|---|
| [`Entorno`](../../agentes/src/main/java/Entorno.java) | Entrada de ejecución, plataforma JADE, pasarela HTTP C1, despachador FIFO y control de ciclo de vida. | `main(String[])`, `iniciar(Configuracion)`, `puertoHttp()`, `detener()`, `esperarTerminacion()`, `agentesListos()`, `validarConsulta(JsonNode)` | [`AgentContainer`](https://jade.tilab.com/), [`AgenteOrientador`](../../agentes/src/main/java/Agentes/AgenteOrientador.java), [`ModeloDominio`](../../agentes/src/main/java/Aha/ModeloDominio.java) |
| `Entorno.Configuracion` | Record inmutable con los parámetros de configuración y variables de entorno del sistema. | `desdeEntorno(Map)` | [`Entorno`](../../agentes/src/main/java/Entorno.java) |
| `Entorno.Validacion` | Record de validación de sintaxis para cuerpos de solicitud en `POST /consultas`. | `valida()`, `invalida(String)` | [`Entorno`](../../agentes/src/main/java/Entorno.java) |

## Los agentes

### 1. `AgenteOrientador`
- **Nombre local y servicio DF**: Nombre local `"orientador"`. Se registra en el Directorio Facilitador (DF) con tipo `"adaptacion"` y nombre de servicio `"SMAE-apoyo-estudiantil"`.
- **Comportamientos**:
  - `RecibirConsultasBehaviour` (cíclico para O2A).
  - `DescartarRespuestasTardias` (cíclico para purga de mensajes obsoletos).
  - `AtenderConsultaPerformer` (por pasos, adoptado dinámicamente ante cada consulta entrante).
- **Skills**: `RECOMENDAR_CONCEPTO|<id>`, `SUGERIR_PRERREQUISITO|<id>`, `RESPONDER`.
- **Performativas ACL**:
  - Envía: `QUERY_REF` (solicitando modelo a `modelo-estudiante`), `REQUEST` (solicitando tutoría a `tutor`, o el reinicio de un modelo a `modelo-estudiante`), `INFORM` (notificando estudio a `modelo-estudiante`).
  - Recibe: `INFORM` (respuestas de modelo y tutor), `FAILURE` (errores de agentes colaboradores).
- **LLM**: 2 llamadas por consulta (Analyze y Plan del paso 6).
- **Estado estructurado junto a beliefs**:
  - En memoria: `ContextoAgentes contexto`, `RecibirConsultasBehaviour receptor`, `volatile String conversacionActual`.
  - Reflejado en cadena `beliefs`: `Curso -> ...`, `Consulta en curso -> ...`, `Clasificación de enlaces -> ...`, `Historial de interacciones -> ...`.

### 2. `AgenteModeloEstudiante`
- **Nombre local y servicio DF**: Nombre local `"modelo-estudiante"`. Se registra en el DF con tipo `"modelo-usuario"` y nombre `"SMAE-apoyo-estudiantil"`.
- **Comportamientos**:
  - `InformarModeloServer` (cíclico determinista).
  - `RegistrarEstudioServer` (cíclico MAPE-K).
- **Skills**: `INFORMAR_MODELO`, `REGISTRAR_ESTUDIO|<id>`, `REGISTRAR_DUDA|<id>`.
- **Performativas ACL**:
  - Recibe: `QUERY_REF` (consulta de estado), `INFORM` (notificación de concepto abordado), `REQUEST` (reinicio del modelo de un estudiante).
  - Envía: `INFORM` (modelo de usuario en JSON con conocidos, visitados y log, o `{"studentId","reset":true}` tras un reinicio), `FAILURE` (ante argumentos inválidos).
- **LLM**: ninguna llamada. El registro aplica la regla AHA! determinista (`AlineacionBdis.decidirRegistro`).
- **Estado estructurado junto a beliefs**:
  - En memoria: `Map<String, ModeloUsuario> modelos` (un modelo por estudiante, con registro acotado a 20 entradas) y un `ConcurrentHashMap` de instantáneas inmutables para las lecturas HTTP.
  - En disco: `<SMAE_DATA_DIR>/modelos-estudiantes.json`, escrito tras cada registro y cada reinicio (`guardarModelos`) y leído en `setup()` (`cargarModelos`). Al cargar se descartan los conceptos que no existen en el dominio, y un archivo corrupto se renombra a `modelos-estudiantes.json.corrupt-<timestamp>`.
  - Reflejado en cadena `beliefs`: `Modelos de usuario -> N estudiantes`, `Estudiante en curso -> id: conoce [...], estudió [...]`, `Historial de interacciones -> ...`.

### 3. `AgenteTutor`
- **Nombre local y servicio DF**: Nombre local `"tutor"`. Se registra en el DF con tipo `"dominio"` y nombre `"SMAE-apoyo-estudiantil"`.
- **Comportamientos**:
  - `TutoriaServer` (cíclico MAPE-K). En modo `lexica-primero`, una coincidencia léxica `bueno` o `neutral` omite Analyze y Plan en el LLM; si la coincidencia léxica es `malo`, el tutor la confirma primero con el LLM (`IDENTIFICAR_CONCEPTO`, conservando la coincidencia léxica si el LLM falla o no devuelve un id válido). Si el concepto confirmado es `malo`, aplica bloqueo estricto: omite RAG y `answerLlm` y entrega una redirección determinista con los prerrequisitos faltantes (`sources: []`, `ragUsed: false`), regla que también rige cuando el LLM no está disponible (`respuestaDeterminista`).
- **Skills**: `IDENTIFICAR_CONCEPTO|<id>`.
- **Performativas ACL**:
  - Recibe: `REQUEST` (datos de la consulta, modelo de usuario, workspace y documentos).
  - Envía: `INFORM` (respuesta generada, determinista o redirección por bloqueo, fuentes RAG y traza), `FAILURE`.
- **LLM**: 1 llamada (la respuesta) si la identificación léxica encuentra un único concepto `bueno` o `neutral` en modo `lexica-primero`; 2 llamadas (Analyze y Plan, sin respuesta) si el concepto confirmado es `malo`; 3 en el resto de los casos (Analyze, Plan y respuesta, incluida una coincidencia léxica `malo` corregida por el LLM a `bueno` o `neutral`).
- **Estado estructurado junto a beliefs**:
  - En memoria: `ContextoAgentes contexto` (acceso a `ModeloDominio`, `MotorAdaptacion`, `RagClient`, `LlmClient` y el modo de identificación).
  - Reflejado en cadena `beliefs`: `Curso -> ...`, `Concepto identificado -> ...`, `Contexto RAG -> ...`, `Historial de interacciones -> ...`.

## Comportamientos

| Comportamiento | Tipo | Disparador | Acción |
|---|---|---|---|
| `MapekCyclicBehaviour` | Cíclico MAPE-K | Mensaje coincidente en `monitor()` | Orquesta Monitor → Analyze → Plan → Execute, recopila trazas de auditoría y captura excepciones en `onFailure`. |
| `RecibirConsultasBehaviour` | Cíclico JADE | Disponibilidad en cola O2A (`orientador.getO2AObject()`) | Si no hay consulta activa, extrae la petición, actualiza creencias y adopta `AtenderConsultaPerformer`. |
| `DescartarRespuestasTardias` | Cíclico JADE | Mensaje ACL con `conversationId` prefijado `"consulta-"` distinto al activo | Consume y descarta respuestas demoradas evitando interferencias en consultas subsiguientes. |
| `AtenderConsultaPerformer` | Por pasos (0..7) | Invocación desde `orientador.iniciarConsulta()` | Ejecuta el protocolo ACL de 8 pasos, comprueba la cancelación antes de cada paso, clasifica enlaces y completa la respuesta HTTP. Un reinicio de modelo solo usa los pasos 0 y 1. |
| `InformarModeloServer` | Cíclico determinista | Mensaje `QUERY_REF` o `REQUEST` de reinicio | Recupera el `ModeloUsuario` correspondiente y responde `INFORM` sin invocar LLM, o reinicia el modelo y confirma `reset: true`. |
| `RegistrarEstudioServer` | Cíclico MAPE-K | Mensaje `INFORM` con `conceptId` y `linkClass` | Aplica la regla clásica de AHA! sin LLM mediante `AlineacionBdis.decidirRegistro`: concepto `bueno` o `neutral` -> `REGISTRAR_ESTUDIO`; `malo` -> `REGISTRAR_DUDA`. Si falta la clase, la calcula con `MotorAdaptacion.clasificar`. |
| `TutoriaServer` | Cíclico MAPE-K | Mensaje `REQUEST` con la pregunta del estudiante | Identifica el concepto del dominio (confirmando con el LLM si una coincidencia léxica resulta `malo`). Si es `malo`, responde con una redirección determinista sin RAG ni LLM de respuesta; si no, consulta RAG en el gestor, resuelve fragmentos en la guía y redacta la respuesta adaptativa. |

```mermaid
stateDiagram-v2
    [*] --> Paso0_SolicitarModelo: O2A Consulta recibida
    Paso0_SolicitarModelo --> Paso1_RecibirModelo: Enviar QUERY_REF a modelo-estudiante (o REQUEST de reinicio)
    Paso1_RecibirModelo --> Paso7_Fin: Reinicio confirmado (solo reinicio de modelo)
    Paso1_RecibirModelo --> Paso2_SolicitarTutoria: Recibe INFORM (modelo previo)
    Paso2_SolicitarTutoria --> Paso3_RecibirTutoria: Enviar REQUEST a tutor
    Paso3_RecibirTutoria --> Paso4_InformarEstudio: Concepto identificado en dominio
    Paso3_RecibirTutoria --> Paso6_DecidirRecomendacion: Sin concepto identificado
    Paso4_InformarEstudio --> Paso5_RecibirRegistro: Enviar INFORM (concepto y clase previa)
    Paso5_RecibirRegistro --> Paso6_DecidirRecomendacion: Recibe INFORM (modelo actualizado)
    Paso6_DecidirRecomendacion --> Paso7_Fin: Clasificar enlaces, decidir recomendacion y completar HTTP
    Paso7_Fin --> [*]: onEnd() reinicia receptor O2A

    Paso0_SolicitarModelo --> Cancelacion: Timeout o cancelada
    Paso1_RecibirModelo --> Cancelacion: Timeout o cancelada
    Paso2_SolicitarTutoria --> Cancelacion: Timeout o cancelada
    Paso3_RecibirTutoria --> Cancelacion: Timeout o cancelada
    Paso4_InformarEstudio --> Cancelacion: Timeout o cancelada
    Paso5_RecibirRegistro --> Cancelacion: Timeout o cancelada
    Paso6_DecidirRecomendacion --> Cancelacion: Timeout o cancelada
    Cancelacion --> Paso7_Fin: Transicion a FIN y abandono
```

## `Entorno`

### Configuración y variables de entorno

El record interno `Entorno.Configuracion` lee el entorno del sistema en `desdeEntorno(Map)` y aplica estos valores predeterminados. Un valor vacío equivale a no definirlo. Las variables enteras deben ser enteros no negativos; si no, el arranque falla con un `IllegalArgumentException` que nombra la variable.

| Variable de entorno | Tipo | Valor predeterminado | Propósito |
|---|---|---|---|
| `SMAE_AGENTS_HOST` | String | `"127.0.0.1"` | Dirección IP de enlace para la pasarela HTTP C1. |
| `SMAE_AGENTS_PORT` | int | `8090` | Puerto TCP de la pasarela HTTP (usar `0` para asignación efímera en pruebas). |
| `SMAE_JADE_PORT` | int | `1099` | Puerto de escucha de la plataforma principal JADE. |
| `LLM_BASE_URL` | String | `"http://127.0.0.1:8000"` | Endpoint base del servicio vLLM compatible con la API de OpenAI. |
| `LLM_MODEL` | String | `"RedHatAI/Qwen3.5-4B-quantized.w4a16"` | Identificador del modelo servido por vLLM. |
| `SMAE_LLM_MAX_TOKENS_RESPUESTA` | int | `512` | Límite de tokens para la respuesta del tutor (fases MAPE-K usan 150). |
| `SMAE_MANAGER_URL` | String | `"http://127.0.0.1:3000"` | Dirección del gestor web para peticiones RAG (`POST /api/rag/search`). |
| `SMAE_APP_TOKEN` | String | `null` | Token portador opcional para autenticación con el gestor (`Authorization: Bearer`). |
| `SMAE_MAX_HISTORIAL` | int | `8` | Cantidad máxima de interacciones preservadas en el historial de creencias BDIS. |
| `SMAE_CONSULTA_TIMEOUT_MS` | long | `120000` (120 s) | Tiempo máximo de procesamiento por consulta antes de responder HTTP 504. |
| `SMAE_DOMINIO` | String | `null` | Ruta externa a un archivo JSON de curso; si es nulo, recurre al classpath. |
| `SMAE_DATA_DIR` | String | `"agentes/data"` | Directorio donde `AgenteModeloEstudiante` guarda y carga atómicamente `modelos-estudiantes.json` (los conceptos ausentes en el dominio se descartan al cargar y los archivos corruptos se renombran a `*.corrupt-<timestamp>`). |
| `SMAE_TUTOR_IDENTIFICACION` | String | `"lexica-primero"` | Estrategia de identificación de concepto del tutor: `"lexica-primero"` (cuando `AlineacionBdis.identificarLexico` encuentra un único concepto ganador, omite las llamadas LLM de `analyze` y `plan` registrándolo en la traza; si hay empate en el puntaje máximo o ninguna coincidencia, devuelve `null` y delega al LLM) o `"llm"` (ejecuta `analyze` y `plan` con el LLM en todas las consultas). Cualquier otro valor impide arrancar. Resultado: 3 llamadas al LLM por pregunta con coincidencia léxica única que no es `malo` (4 si ese ganador es `malo`, porque el tutor lo confirma con el LLM), 5 en otro caso (ver [BDIS + MAPE-K](../arquitectura/bdis-mapek.md), sección 8). Estos totales suponen que el orientador decide con el LLM; con `SMAE_DECISION_AHA=reglas-primero` hace 2 llamadas menos cuando la regla AHA decide. |
| `SMAE_DECISION_AHA` | String | `"reglas-primero"` | Modo de decisión del orientador: `"reglas-primero"` (cuando `AlineacionBdis.reglaRecomendacion` ya decide, omite las llamadas LLM de `analyze` y `plan` y lo registra en la traza con `regla AHA sin LLM`; si hay varios conceptos buenos para recomendar, decide el LLM) o `"llm"` (ejecuta `analyze` y `plan` con el LLM en todas las consultas). El modelo-estudiante registra siempre con `AlineacionBdis.decidirRegistro`, sin LLM, en ambos modos. Cualquier otro valor impide arrancar. Los constructores de `Configuracion` sin este parámetro, que usan las pruebas, quedan en `"llm"`. |

### Secuencia de arranque

`Entorno.main` lee la configuración con `Configuracion.desdeEntorno(System.getenv())`, registra un gancho de apagado y espera la terminación. Un `ErrorDominio` termina el proceso con código 2; cualquier otro error de arranque, con código 1.

El método estático `Entorno.iniciar(Configuracion)` ejecuta la siguiente secuencia estricta:

1. **Carga y validación del dominio**: Lee el JSON configurado mediante `ModeloDominio.cargar(ruta)`. Cualquier error de formato o inconsistencia detiene la ejecución inmediatamente (`ErrorDominio`).
2. **Configuración de plataforma JADE**: Configura `ProfileImpl` con `PLATFORM_ID=SMAE`, host principal y local `127.0.0.1`, el puerto `SMAE_JADE_PORT`, sin interfaz gráfica (`GUI=false`) y sin protocolos de transporte de mensajes externos (`NO_MTP=true`). Dirige `APDescription.txt` a `${java.io.tmpdir}/smae-jade/`.
3. **Inicialización de agentes**: Instancia e inicia `AgenteOrientador`, `AgenteModeloEstudiante` y `AgenteTutor` pasándoles la instancia compartida de `ContextoAgentes`.
4. **Enlace de la pasarela HTTP**: Se instancia `HttpServer` con ejecutor de hilos virtuales (`newVirtualThreadPerTaskExecutor()`) y se vincula a la ruta raíz. Se levanta al final para evitar retener puertos si la plataforma JADE falla al arrancar.

Si cualquier paso falla, `iniciar` llama a `detener()` antes de propagar el error.

### Manejadores de la pasarela y despachador

- **`GET /health`**: Responde 200 con `{"ok":true, "agents":[...], "domain":{...}}` si los tres agentes figuran en `registro`. Si alguno no ha completado su registro o el sistema se está deteniendo, responde 503 con `"ok":false`.
- **`GET /dominio`**: Responde 200 con `{"course": string, "parts": [{"id", "name", "concepts": [{"id", "name"}]}]}` reflejando la estructura de partes y conceptos del curso cargado.
- **`GET /estudiantes/{studentId}/modelo`**: Valida `studentId` contra `^[A-Za-z0-9_-]{3,80}$` (400 si no cumple) y verifica que los agentes estén listos (503 si no lo están). Lee la instantánea inmutable (`ModeloUsuario.Instantanea`) publicada en un `ConcurrentHashMap` por `AgenteModeloEstudiante` sin tocar jamás el estado mutable del agente. Para estudiantes desconocidos devuelve el modelo inicial. Responde 200 con `{"studentId", "concepts": [{"id", "name", "partId", "linkClass", "known", "missing"}], "known": [], "visited": [], "log": [{"conceptId", "action", "consultation"}]}`.
- **`DELETE /estudiantes/{studentId}/modelo`**: Valida `studentId` (400) y disponibilidad de agentes (503). Encola una solicitud `Consulta.reinicio(studentId)` en el mismo despachador FIFO mono-hilo que las consultas, la entrega por O2A al orientador y por ACL (`REQUEST`) a `modelo-estudiante`, que ejecuta el reinicio en su propio hilo y limpia tanto su mapa mutable como la instantánea publicada. Responde 200 con `{"studentId", "reset": true}` o 504 si supera `SMAE_CONSULTA_TIMEOUT_MS`.
- **`POST /consultas`**: Valida que el cuerpo no exceda 256 KB (`256 * 1024` bytes) y sea JSON, y aplica `Entorno.validarConsulta`. Cada regla incumplida responde 400 con `{"error"}`:
  - `studentId`: texto que coincida con `^[A-Za-z0-9_-]{3,80}$`.
  - `question`: texto de hasta 4000 caracteres que no quede vacío tras recortar espacios.
  - `workspaceId`: texto o `null` (vacío equivale a `null`).
  - `documentIds`: arreglo de hasta 200 textos no vacíos, o `null`.
  - `history`: arreglo de hasta 50 objetos `{"role":"user"|"assistant","content"}` con `content` no vacío de hasta 4000 caracteres, o `null`.

  Si los agentes están listos, encola la petición en el despachador FIFO; de lo contrario, responde 503. La respuesta incluye `partId` en `concept` y en cada elemento de `concepts[]`. Ante excesos de tiempo responde 504; si el servicio se está deteniendo, 503; ante un error interno de los agentes, 500.
- **Otras rutas y métodos**: un método no admitido responde 405 y una ruta desconocida, 404.
- **Despachador FIFO**: Ejecutor de un único hilo (`Executors.newSingleThreadExecutor`) con nombre `smae-despachador`. Asigna un número incremental a cada consulta (los reinicios no consumen número) y deposita tanto consultas como reinicios de modelo en el canal O2A del orientador (`orientador.putO2AObject(consulta, AgentController.ASYNC)`). Espera la resolución del `CompletableFuture`, o el vencimiento del plazo, antes de tomar la siguiente solicitud. Así garantiza el procesamiento en serie sin mezclar estados de sesión.

### Procedimiento de apagado

El método `detener()` asegura la liberación de recursos:
1. Marca el estado `detenido` de forma atómica (`compareAndSet`).
2. Notifica a las consultas pendientes con fallo `ServicioDetenido` (HTTP 503).
3. Detiene el servidor HTTP (`servidor.stop(1)`).
4. Apaga el despachador FIFO (`despachador.shutdownNow()`).
5. Solicita la terminación de cada agente (`controlador.kill()`) y aguarda hasta 5 segundos a que todos se retiren del registro de `Entorno` (cada agente llama a `retirarAgente` en `takeDown()`, después de salir del DF).
6. Invoca `contenedor.getPlatformController().kill()` para destruir la plataforma completa y limpiar hilos internos de JADE (AMS y DF).
7. Apaga el ejecutor de hilos virtuales HTTP (`hilosHttp.shutdownNow()`).
8. Si el directorio de datos es uno temporal de pruebas (nombre que empieza por `smae-datos-test-`), lo borra.
9. Desbloquea `esperarTerminacion()`.

## Formato del JSON de dominio

### Especificación de campos y validaciones

El modelo de curso exige un archivo JSON con la siguiente estructura:

- `curso` (string, obligatorio): Nombre del curso.
- `partes` (array de objetos, obligatorio y no vacío): Unidades temáticas del curso.
  - `id` (string, obligatorio): Identificador único que debe coincidir con `^[a-z0-9-]{1,40}$`.
  - `nombre` (string, obligatorio): Título visible de la parte.
  - `conceptos` (array de strings, obligatorio): Identificadores de los conceptos que pertenecen a la parte. Cada concepto del curso debe pertenecer exactamente a una parte (ni sin parte, ni en dos partes, ni con ids desconocidos).
- `conceptos` (array de objetos, obligatorio y no vacío): Lista de conceptos. Su orden es el orden del dominio: la regla determinista del orientador recomienda el primer concepto `bueno` en ese orden.
  - `id` (string, obligatorio): Identificador alfanumérico único (`[A-Za-z0-9_-]+`). No puede coincidir con palabras reservadas (`and`, `or`, `not`).
  - `nombre` (string, obligatorio): Título visible del concepto.
  - `requiere` (string, opcional): Expresión booleana con operadores `and`, `or`, `not` y paréntesis. Vacío indica que siempre es deseable.
  - `genera` (array de strings, opcional): Identificadores de conceptos que se marcan como conocidos cuando se registra su estudio (`REGISTRAR_ESTUDIO`).
  - `guia` (string, opcional): Orientación pedagógica que admite fragmentos condicionales `<!-- if EXPR -->...<!-- else -->...<!-- endif -->`.

Cualquier archivo sin `partes`, concepto sin parte o duplicado en dos partes, identificador de parte inválido o duplicado, referencia a conceptos inexistentes en `partes`, `requiere`, `genera` o `guia`, expresión booleana mal formada o marcador condicional desbalanceado arroja un `ErrorDominio` durante el inicio del sistema. Para utilizar un curso diferente, basta con definir la variable de entorno `SMAE_DOMINIO=/ruta/al/curso.json`.

### Extracto de `programacion-avanzada-ici2241.json`

```json
{
  "curso": "ICI 2241 Programación Avanzada",
  "partes": [
    {
      "id": "unidad-1",
      "nombre": "Unidad 1: Introducción",
      "conceptos": ["plataforma-java-compilacion"]
    },
    {
      "id": "unidad-2",
      "nombre": "Unidad 2: Clases",
      "conceptos": [
        "tipos-control-consola",
        "arreglos-matrices",
        "clases-atributos-visibilidad",
        "constructores-metodos-this",
        "objetos-referencias-memoria",
        "sobrecarga-metodos-constructores",
        "colecciones-jcf"
      ]
    },
    {
      "id": "unidad-3",
      "nombre": "Unidad 3: Relaciones",
      "conceptos": [
        "uml-clases-asociaciones",
        "herencia-super",
        "sobreescritura-polimorfismo",
        "clases-abstractas-interfaces",
        "excepciones-java"
      ]
    },
    {
      "id": "unidad-4",
      "nombre": "Unidad 4: Interfaces gráficas",
      "conceptos": ["swing-ventanas-eventos"]
    },
    {
      "id": "unidad-5",
      "nombre": "Unidad 5: Principios de diseño OO",
      "conceptos": ["niveles-encapsulamiento", "principio-abierto-cerrado", "liskov-inversion-dependencia"]
    },
    {
      "id": "unidad-6",
      "nombre": "Unidad 6: Patrones de diseño",
      "conceptos": [
        "grasp-basicos",
        "grasp-avanzados",
        "patron-mvc",
        "patrones-gof-creacionales",
        "patrones-gof-comportamiento"
      ]
    }
  ],
  "conceptos": [
    {
      "id": "plataforma-java-compilacion",
      "nombre": "Plataforma Java, bytecode y main",
      "requiere": "",
      "genera": ["plataforma-java-compilacion"],
      "guia": "Java es un lenguaje orientado a objetos y también una plataforma: ..."
    },
    {
      "id": "tipos-control-consola",
      "nombre": "Tipos, operadores, control de flujo y consola",
      "requiere": "plataforma-java-compilacion",
      "genera": ["tipos-control-consola"],
      "guia": "Presenta los tipos primitivos ... <!-- if plataforma-java-compilacion -->Escribe los ejemplos dentro del main que el estudiante ya sabe compilar y ejecutar.<!-- else -->Antes de profundizar, conviene repasar cómo se compila y ejecuta un programa con main, porque todos los ejemplos se escriben ahí.<!-- endif --> ..."
    }
  ]
}
```

El extracto abrevia las guías con `...` y muestra solo los dos primeros de los 22 conceptos. La cadena completa de requisitos entre la unidad 1 y la unidad 2, y cómo avanza un estudiante, están en [AHA!](../arquitectura/aha.md), sección 4.

## Pruebas automatizadas

### Cobertura de clases de prueba

El proyecto cuenta con 14 clases de prueba bajo JUnit 5 en `src/test/java/`, más dos utilidades en `Pruebas/`:

| Clase de prueba | Aspectos cubiertos |
|---|---|
| [`Aha.AnalizadorExpresionesTest`](../../agentes/src/test/java/Aha/AnalizadorExpresionesTest.java) | Parseo sintáctico de requisitos booleanos, precedencia de operadores, soporte de paréntesis, faltantes en polaridad positiva y detección de errores sintácticos. |
| [`Aha.PlantillaGuiaTest`](../../agentes/src/test/java/Aha/PlantillaGuiaTest.java) | Resolución de fragmentos condicionales `if/else/endif` simples y anidados contra el modelo de usuario, y marcadores desbalanceados. |
| [`Aha.ModeloDominioTest`](../../agentes/src/test/java/Aha/ModeloDominioTest.java) | Carga del curso ICI 2241 desde el classpath y desde un archivo, validación de partes y conceptos, referencias en `requiere`/`genera`/`guia` y excepciones `ErrorDominio`. |
| [`Aha.MotorAdaptacionTest`](../../agentes/src/test/java/Aha/MotorAdaptacionTest.java) | Clasificación de conceptos en `bueno`, `neutral` o `malo`, cálculo de prerrequisitos faltantes, mutaciones por estudio o duda, guía resuelta y registro de accesos acotado. |
| [`Aha.AlineacionBdisTest`](../../agentes/src/test/java/Aha/AlineacionBdisTest.java) | Extracción de comandos con `ComandoPlan` (incluidos los envueltos en Markdown), reglas deterministas del orientador, regla AHA! del registro, clasificación local sin clase recibida e identificación léxica con empates. |
| [`Agentes.BDIAgentTest`](../../agentes/src/test/java/Agentes/BDIAgentTest.java) | Mutación de creencias BDIS, reemplazo regex por segmentos, historial acotado (8 entradas por defecto) y prompt de conocimiento. |
| [`Agentes.LlmClientTest`](../../agentes/src/test/java/Agentes/LlmClientTest.java) | Construcción de payloads OpenAI-compatible, supresión de bloques `<think>`, presupuestos de tokens, `ERROR` ante fallos HTTP, corte por timeout y valores por defecto. |
| [`Agentes.RagClientTest`](../../agentes/src/test/java/Agentes/RagClientTest.java) | Contrato C2 (`POST /api/rag/search`), cabeceras `x-workspace-id` y token Bearer, envío de `partId`, `scope`/`strategy` en la traza y degradación ante caídas del gestor. |
| [`EntornoValidacionTest`](../../agentes/src/test/java/EntornoValidacionTest.java) | Validación de esquema C1 en `POST /consultas` (restricciones de `studentId`, límites de longitud, opcionalidad de workspace, `history` opcional) y configuración por defecto. |
| [`HistorialConversacionTutorTest`](../../agentes/src/test/java/HistorialConversacionTutorTest.java) | Inclusión del historial de conversación neutralizado en el prompt de respuesta del tutor sin afectar el modelo del estudiante. |
| [`EntornoCicloDeVidaTest`](../../agentes/src/test/java/EntornoCicloDeVidaTest.java) | Manejo de puertos ocupados (HTTP y JADE), respuestas 503 ante agentes ausentes, dominio inválido y reinicio limpio sin puertos bloqueados. |
| [`EntornoE2ETest`](../../agentes/src/test/java/EntornoE2ETest.java) | Integración extremo a extremo con servidores simulados: forma C1, evolución del modelo entre consultas, regla AHA! sin LLM, `GET /dominio`, lectura y reinicio del modelo, timeout 504, cancelación en el paso 6 y concurrencia FIFO. |
| [`TutorIdentificacionTest`](../../agentes/src/test/java/TutorIdentificacionTest.java) | Modos de identificación del tutor: 3 llamadas al LLM con coincidencia léxica no `malo` en `lexica-primero` (4 si el ganador es `malo`) y 5 sin ella o en modo `llm`. |
| [`PersistenciaModeloEstudianteTest`](../../agentes/src/test/java/PersistenciaModeloEstudianteTest.java) | Persistencia de `modelos-estudiantes.json` tras estudio, duda y reinicio; recarga al reiniciar `Entorno`; descarte de conceptos inexistentes y archivo corrupto. |

### Infraestructura de simulación y puertos libres

- **Servidores stub (`Pruebas/ServidorHttpStub.java`)**: Implementa un servidor HTTP ligero sobre `com.sun.net.httpserver.HttpServer` enlazado a `127.0.0.1` en un puerto efímero (`0`). Registra todas las solicitudes recibidas y responde con payloads preconfigurados para simular vLLM y el gestor RAG sin requerir procesos externos.
- **Utilidades de red (`Pruebas/Http.java`)**: Provee métodos auxiliares para consultas HTTP/1.1 (`get`, `post`, `delete`), sondeo de disponibilidad con espera activa (`esperarSalud`), reserva dinámica de puertos libres mediante `puertoLibre()` (que enlaza temporalmente un `ServerSocket(0)` en `127.0.0.1` para obtener un puerto disponible antes de asignarlo a JADE o la pasarela) y comprobación de puertos con `puertoDisponible(int)`.
- **Datos aislados**: las pruebas que persisten modelos usan un directorio temporal (`@TempDir`) o el directorio `smae-datos-test-<uuid>` que crea el constructor corto de `Entorno.Configuracion` y que `detener()` borra.

### Comandos de ejecución

```bash
# Ejecución completa de la suite de pruebas unitarias y de integración
mvn -f agentes/pom.xml test

# Puesta en marcha directa de la plataforma y pasarela en desarrollo
mvn -f agentes/pom.xml exec:java

# Desde la raíz, en segundo plano: compilar e iniciar, detener o ver el estado
./comandos.fish agentes
./comandos.fish agentes-stop
./comandos.fish agentes-status
```

El proyecto Maven compila con Java 25 (`maven.compiler.release`) y usa JADE 4.5.3 (desde JitPack), Jackson 2.18.2 y JUnit 5.11.3, según [`agentes/pom.xml`](../../agentes/pom.xml). La vista completa de tecnologías está en [stack.md](../arquitectura/stack.md).

## Guía de extensión

### Añadir una nueva habilidad (skill)

1. **Constante y contrato**: Declarar la constante del comando en [`Aha/AlineacionBdis.java`](../../agentes/src/main/java/Aha/AlineacionBdis.java) e incorporarla a la lista de habilidades permitidas del agente.
2. **Regla de alineación**: Definir las condiciones de validez y la alternativa determinista de contingencia dentro del método decisor correspondiente de `AlineacionBdis`.
3. **Declaración en el agente**: Registrar la firma y propósito del comando en el método `setSkills(...)` del agente en `Agentes/`.
4. **Instrucciones de planificación**: Actualizar el formato del comando que se pide al LLM. En el tutor está en `TutoriaServer.plan(...)`; en el orientador, en la llamada a `planWithLlm` de `AtenderConsultaPerformer.decidirRecomendacion`.
5. **Pruebas**: Incorporar casos de prueba en [`Aha/AlineacionBdisTest.java`](../../agentes/src/test/java/Aha/AlineacionBdisTest.java).

### Añadir un nuevo comportamiento (behaviour)

1. **Definición de clase**: Crear una clase que herede de `MapekCyclicBehaviour` (para ciclos cognitivos asistidos por LLM) o de `CyclicBehaviour` / `Behaviour` en el paquete `Comportamientos/`.
2. **Filtro de mensajes**: Configurar la plantilla de recepción con `ContenidoAcl.deConsulta(...)` especificando la performativa deseada.
3. **Acoplamiento**: Incorporar el comportamiento dentro del método `setup()` del agente correspondiente mediante `addBehaviour(...)`.
4. **Pruebas**: Crear pruebas unitarias o de integración en `src/test/java/` comprobando la recepción del mensaje y su efecto en las creencias.

### Añadir un nuevo agente

1. **Implementación base**: Crear la clase del agente en el paquete `Agentes/` extendiendo [`BDIAgent`](../../agentes/src/main/java/Agentes/BDIAgent.java).
2. **Ciclo de vida**:
   - En `setup()`: publicar el servicio en el DF (`DFService.register`), inscribir al agente en `ContextoAgentes.registro()` e inicializar creencias BDIS y comportamientos.
   - En `takeDown()`: retirar el servicio del DF (`DFService.deregister`) y notificar el retiro en el registro.
3. **Registro en Entorno**: Añadir el triplete `[nombre, rol, clase]` a la lista inmutable `Entorno.AGENTES`.
4. **Integración en la orquestación**: Si el agente interviene en el flujo de consulta, adaptar `AtenderConsultaPerformer` para incluir el intercambio ACL correspondiente.
5. **Pruebas**: Agregar comprobaciones de inicialización en `EntornoCicloDeVidaTest` y verificar el estado reportado en `GET /health`.

## Referencias

- Código fuente del núcleo de adaptación: [`agentes/src/main/java/Aha/`](../../agentes/src/main/java/Aha/)
- Implementación de agentes y clientes de infraestructura: [`agentes/src/main/java/Agentes/`](../../agentes/src/main/java/Agentes/)
- Comportamientos y orquestación MAPE-K: [`agentes/src/main/java/Comportamientos/`](../../agentes/src/main/java/Comportamientos/)
- Servidor central y pasarela HTTP C1: [`agentes/src/main/java/Entorno.java`](../../agentes/src/main/java/Entorno.java)
- Modelo de dominio predeterminado: [`agentes/src/main/resources/dominio/programacion-avanzada-ici2241.json`](../../agentes/src/main/resources/dominio/programacion-avanzada-ici2241.json)
- Suite de pruebas y servidores de prueba: [`agentes/src/test/java/`](../../agentes/src/test/java/)
