# SMAE: agentes de apoyo estudiantil (JADE + BDIS + MAPE-K + AHA)

Tres agentes JADE responden las preguntas de un estudiante sobre un curso y le recomiendan qué estudiar después. La estructura de agentes viene de la Parte 5 (BDIS + MAPE-K + vLLM). La adaptación sigue la arquitectura **AHA! An Open Adaptive Hypermedia Architecture** de Paul De Bra y Licia Calvi (taller de HT'98). El gestor (raíz del repositorio) habla con los agentes por HTTP mediante una pasarela que vive en `Entorno`.

## Inicio rápido

1. Inicia vLLM y el gestor (ver el README de la raíz), o deja que los agentes usen sus respuestas deterministas si no están disponibles.
2. Inicia los agentes:
   ```bash
   mvn -f agentes/pom.xml exec:java
   ```
   o, desde la raíz, `./comandos.fish agentes` (compila e inicia en segundo plano; `agentes-stop` los detiene y `agentes-status` muestra su estado).
3. Verifica que los tres agentes estén registrados:
   ```bash
   curl -s http://127.0.0.1:8090/health
   ```
4. Envía una consulta:
   ```bash
   curl -s -X POST http://127.0.0.1:8090/consultas -H 'Content-Type: application/json' \
     -d '{"studentId":"est-01","question":"¿Qué es el bytecode de Java?","workspaceId":null,"documentIds":null}'
   ```

Pruebas: `mvn -q -f agentes/pom.xml test`. Incluyen pruebas unitarias del núcleo AHA y de los clientes, y pruebas de integración que levantan JADE y la pasarela contra un LLM y un gestor simulados. La lista está en [docs/dominios/agentes.md](../docs/dominios/agentes.md).

Requisitos: Java 25 y Maven. JADE 4.5.3 se descarga desde JitPack (ver `pom.xml`).

## Variables de entorno

| Variable | Por defecto | Uso |
|----------|-------------|-----|
| `SMAE_AGENTS_HOST` | `127.0.0.1` | Interfaz de la pasarela HTTP |
| `SMAE_AGENTS_PORT` | `8090` | Puerto de la pasarela HTTP |
| `SMAE_JADE_PORT` | `1099` | Puerto local de la plataforma JADE (sin MTP ni GUI) |
| `LLM_BASE_URL` | `http://127.0.0.1:8000` | vLLM OpenAI-compatible (la misma variable que el gestor) |
| `LLM_MODEL` | `RedHatAI/Qwen3.5-4B-quantized.w4a16` | Modelo servido por vLLM |
| `SMAE_LLM_MAX_TOKENS_RESPUESTA` | `512` | Tokens de la respuesta del tutor (analyze y plan usan 150, como en Parte 5) |
| `SMAE_MANAGER_URL` | `http://127.0.0.1:3000` | Gestor que expone `POST /api/rag/search` |
| `SMAE_APP_TOKEN` | sin valor | Se envía como `Authorization: Bearer` al gestor si está definido (si no está definida, `./comandos.fish agentes` usa `APP_TOKEN` de `.env.local`) |
| `SMAE_MAX_HISTORIAL` | `8` | Entradas del historial que conserva cada BELIEFS |
| `SMAE_CONSULTA_TIMEOUT_MS` | `120000` | Tiempo máximo por consulta antes de responder 504 |
| `SMAE_DOMINIO` | sin valor: curso del classpath `dominio/programacion-avanzada-ici2241.json` | Ruta a otro archivo JSON de curso |
| `SMAE_DATA_DIR` | `agentes/data` | Directorio donde `modelo-estudiante` persiste `modelos-estudiantes.json` |
| `SMAE_TUTOR_IDENTIFICACION` | `lexica-primero` | Modo de identificación de concepto del tutor (`lexica-primero` omite `analyze` y `plan` con el LLM si `AlineacionBdis.identificarLexico` encuentra un único concepto ganador; ante empate en el puntaje máximo o sin coincidencia devuelve `null` y delega al LLM; `llm` siempre invoca al LLM). Otro valor impide arrancar. |
| `SMAE_DECISION_AHA` | `reglas-primero` | Modo de decisión del orientador (`reglas-primero` omite `analyze` y `plan` con el LLM cuando la regla AHA ya decide: prerrequisito bueno de un concepto malo o ningún concepto bueno; `llm` siempre invoca al LLM). El modelo-estudiante registra siempre con la regla AHA, sin LLM. Otro valor impide arrancar. |

Las variables enteras deben ser enteros no negativos (`SMAE_AGENTS_PORT=0` asigna un puerto libre). `./comandos.fish agentes` toma de `.env.local` las variables de esta tabla que no estén definidas en el entorno.

- JADE escribe su `APDescription.txt` en `${java.io.tmpdir}/smae-jade/`, fuera del repositorio.
- Los modelos de los estudiantes sobreviven a reinicios: se guardan tras cada registro y cada reinicio de modelo, y se cargan al arrancar. `agentes/data/` está en `.gitignore`.
- Las llamadas al LLM tienen un tiempo máximo de 60 s y las del RAG de 30 s. Si el LLM o el gestor fallan, ningún agente se detiene: se aplica la regla determinista y la traza lo explica.

## Mapeo AHA → agentes

AHA separa tres modelos. Cada agente implementa uno:

| Agente (nombre local) | Clase | Modelo AHA | Qué hace |
|-----------------------|-------|------------|----------|
| `orientador` | `AgenteOrientador` | Motor de adaptación | Recibe la consulta por O2A, coordina a los otros dos, clasifica los conceptos y decide la recomendación |
| `modelo-estudiante` | `AgenteModeloEstudiante` | Modelo de usuario | Guarda por estudiante qué conceptos conoce (superposición booleana), cuáles estudió y un registro de accesos acotado |
| `tutor` | `AgenteTutor` | Modelo de dominio + RAG | Identifica el concepto de la pregunta, recupera contexto de los documentos del estudiante y responde con presentación adaptativa |

El núcleo AHA es Java puro, sin JADE, y está en el paquete `Aha` (con pruebas unitarias):

| Pieza AHA | Clase |
|-----------|-------|
| Expresiones booleanas de requisitos (`and`, `or`, `not`, paréntesis) | `AnalizadorExpresiones`, `Expresion` |
| Modelo de dominio y partes del curso desde JSON | `ModeloDominio`, `Parte`, `Concepto` |
| Modelo de usuario e instantáneas inmutables | `ModeloUsuario` |
| Clases de enlace, `genera`, guía adaptada | `MotorAdaptacion`, `ClaseEnlace` |
| Fragmentos condicionales | `PlantillaGuia` |
| Validación del plan del LLM y regla determinista | `AlineacionBdis`, `ComandoPlan` |

### Clases de enlace

| Clase | Regla | Color en AHA | Efecto en SMAE |
|-------|-------|--------------|----------------|
| `bueno` | `requiere` verdadero y concepto no estudiado | azul | Se puede recomendar |
| `neutral` | `requiere` verdadero y concepto ya estudiado | morado | No se recomienda otra vez |
| `malo` | `requiere` falso | negro | Se listan los prerrequisitos faltantes (`missing`) |

Los prerrequisitos faltantes son los conceptos de `requiere` que el estudiante no conoce y que no aparecen negados.

### Requisitos, `genera` y fragmentos condicionales

- **`requiere`**: expresión booleana sobre ids de concepto, por ejemplo `arreglos-matrices and objetos-referencias-memoria` o `a and (b or c)`. Precedencia: `not`, luego `and`, luego `or`. Vacía significa siempre deseable.
- **`genera`**: ids que pasan a conocidos cuando el estudiante estudia el concepto (`REGISTRAR_ESTUDIO`). `REGISTRAR_DUDA` marca el concepto como estudiado sin generar conocimiento.
- **Fragmentos**: la `guia` puede contener `<!-- if EXPR -->…<!-- else -->…<!-- endif -->`, anidables. Se resuelven contra el modelo del estudiante antes de que la guía llegue al LLM.

Supuesto propio: el artículo de 1998 no define qué ocurre al leer una página no deseable. SMAE registra esa lectura como `REGISTRAR_DUDA` (estudiado, sin conocimiento nuevo).

### Cómo avanza el estudiante

Las unidades (`partes`) solo agrupan conceptos; el bloqueo es por concepto, según su `requiere`. Un concepto pasa a conocido cuando el estudiante pregunta por él mientras está disponible (`bueno` o `neutral`): se aplica su `genera` y se desbloquean los conceptos que dependen de él. El detalle, con la cadena real de la unidad 1 a la unidad 2 y sus límites pedagógicos, está en [docs/arquitectura/aha.md](../docs/arquitectura/aha.md), sección 4.

## Skills y regla determinista ("Alineación BDIS")

Como en la Parte 5, el LLM propone un comando `SKILL|arg` y EXECUTE lo valida contra las creencias y las reglas AHA. La excepción es el registro de `modelo-estudiante`, que aplica la regla clásica de AHA! sin LLM (concepto `bueno` o `neutral` -> `REGISTRAR_ESTUDIO`; `malo` -> `REGISTRAR_DUDA`). Si el plan no es válido (texto libre, `ERROR`, un id fuera del conjunto permitido), se aplica la regla determinista y se imprime `[agente | Alineación BDIS]`.

| Agente | Skill | Válido si | Regla determinista |
|--------|-------|-----------|--------------------|
| orientador | `RECOMENDAR_CONCEPTO\|id` | `id` es `bueno` | Si el concepto de la pregunta es `malo`, sugerir un prerrequisito faltante `bueno`; si no, recomendar el primer concepto `bueno` en el orden del dominio; si no hay, `RESPONDER` |
| orientador | `SUGERIR_PRERREQUISITO\|id` | `id` es un prerrequisito faltante del concepto de la pregunta y es `bueno` | (la misma) |
| orientador | `RESPONDER` | siempre | (la misma) |
| modelo-estudiante | `INFORMAR_MODELO` | consulta determinista, sin LLM | — |
| modelo-estudiante | `REGISTRAR_ESTUDIO\|id` | Sin LLM: regla AHA, concepto `bueno` o `neutral` | — |
| modelo-estudiante | `REGISTRAR_DUDA\|id` | Sin LLM: regla AHA, concepto `malo` | — |
| tutor | `IDENTIFICAR_CONCEPTO\|id` | `id` pertenece al dominio | Coincidencia léxica entre la pregunta y el id o el nombre de cada concepto; ante empate en el puntaje máximo o sin coincidencia devuelve `null` (`concept: null`) |

Si el LLM no responde, el tutor entrega la guía resuelta del curso, los prerrequisitos faltantes y, si hay RAG, fragmentos de los documentos.

Llamadas al LLM por pregunta: 3 en modo `lexica-primero` cuando la identificación léxica encuentra un único concepto (respuesta del tutor, más Analyze y Plan del orientador), y 5 en modo `llm` o sin ganador léxico único (se suman Analyze y Plan del tutor). El registro de `modelo-estudiante` no llama al LLM. Detalle en [docs/arquitectura/bdis-mapek.md](../docs/arquitectura/bdis-mapek.md), sección 8.

## Creencias BDIS

Cada agente mantiene BELIEFS, DESIRES, INTENTIONS y SKILLS como en la Parte 5 (`BDIAgent`), y registra en consola cada mutación.

- Los segmentos se separan con `" | "` y usan entradas `Clave -> valor`.
- `Historial de interacciones -> ninguna` se reemplaza en la primera mutación y luego se agregan entradas al final.
- El estado estructurado (modelos, clasificación, concepto identificado) vive junto al string y se refleja en él por reemplazo regex (`updateBeliefSegment`), como `updatePriceInBeliefs` en la Parte 5.
- Diferencia necesaria: el servicio corre indefinidamente, así que el historial conserva solo las últimas `SMAE_MAX_HISTORIAL` entradas.
- El contexto de iteración del mercado se reemplaza por un contexto de sesión: "Atiendes la consulta número N de esta ejecución".

Ejemplo de las creencias del orientador tras la segunda consulta de un estudiante (derivado del código y de las preguntas de `EntornoE2ETest`; abreviado con `…`):

```text
Curso -> ICI 2241 Programación Avanzada (22 conceptos) | Consulta en curso -> ninguna
| Clasificación de enlaces -> est-flujo: plataforma-java-compilacion: neutral; tipos-control-consola: neutral;
  arreglos-matrices: bueno; clases-atributos-visibilidad: bueno; constructores-metodos-this: malo (faltan [clases-atributos-visibilidad]); …
| Historial de interacciones -> Consulta 1 recibida de Entorno (O2A) para 'est-flujo'
| Consulta 1: 'est-flujo' pregunta «¿Qué es el bytecode de Java?» | Consulta 1 ('est-flujo'): RECOMENDAR_CONCEPTO (tipos-control-consola) | …
```

## Flujo de una consulta (ACL)

`Entorno` entrega cada consulta al orientador por O2A. `AtenderConsultaPerformer` la coordina con el patrón de pasos de `RequestPerformer`:

1. El orientador busca a los otros agentes en el DF y envía `QUERY_REF` a `modelo-estudiante`, que responde `INFORM` con el modelo del estudiante (`INFORMAR_MODELO`).
2. El orientador envía `REQUEST` al `tutor` con la pregunta, el modelo, el espacio de trabajo y los documentos. El tutor ejecuta su ciclo MAPE-K: identifica el concepto, llama al RAG del gestor y responde `INFORM` con la respuesta, el concepto, las fuentes y su traza.
3. Si hay concepto, el orientador envía `INFORM` a `modelo-estudiante` con el concepto estudiado y su clase de enlace previa. `modelo-estudiante` ejecuta su ciclo MAPE-K con la regla AHA!, sin LLM (`REGISTRAR_ESTUDIO` o `REGISTRAR_DUDA`), guarda los modelos y devuelve el modelo actualizado.
4. El orientador clasifica todos los conceptos con el modelo actualizado y ejecuta analyze → plan → execute para decidir la recomendación.
5. El orientador une las trazas de los tres agentes y completa la consulta.

Reglas de robustez:

- El contenido ACL es JSON (Jackson).
- Cada consulta usa su propio `conversation-id` y cada pregunta su `reply-with`/`in-reply-to`.
- Si una consulta vence, el orientador la abandona y `DescartarRespuestasTardias` descarta sus respuestas tardías. Si vence antes de que el orientador informe el estudio (paso 3 de esta lista), el estudio no se registra.
- El orientador toma la siguiente consulta solo al terminar la actual.

## Contrato C1 (pasarela HTTP)

| Ruta | Respuesta |
|------|-----------|
| `GET /health` | 200 `{"ok":true,"agents":[{"name","role","ready"}…],"domain":{"course","concepts"}}`; 503 con `"ok":false` mientras falte un agente |
| `GET /dominio` | 200 `{"course","parts":[{"id","name","concepts":[{"id","name"}]}]}` |
| `GET /estudiantes/{studentId}/modelo` | 200 `{"studentId","concepts":[{"id","name","partId","linkClass","known","missing"}],"known":[],"visited":[],"log":[{"conceptId","action","consultation"}]}`; 400 si `studentId` no cumple `^[A-Za-z0-9_-]{3,80}$`; 503 si los agentes no están listos |
| `DELETE /estudiantes/{studentId}/modelo` | 200 `{"studentId","reset":true}`; 400 si `studentId` es inválido; 503 si los agentes no están listos; 504 si supera `SMAE_CONSULTA_TIMEOUT_MS` |
| `POST /consultas` | 200 con la respuesta completa; 400 `{"error"}` si el cuerpo es inválido; 503 si los agentes no están listos; 504 si se supera `SMAE_CONSULTA_TIMEOUT_MS` |

Cuerpo de `POST /consultas` (como máximo 256 KB): `studentId` (`^[A-Za-z0-9_-]{3,80}$`), `question` (1 a 4000 caracteres), `workspaceId` (texto o `null`; `null` significa sin RAG), `documentIds` (arreglo de hasta 200 textos o `null`) e `history` opcional (hasta 50 elementos `[{"role":"user"|"assistant","content":"..."}]`, o `null`). Cuando `history` viene presente, el tutor añade una sección `"Conversación previa"` neutralizada en su prompt de respuesta y nunca la usa para el modelo del estudiante ni para identificar el concepto.

Respuesta 200 de `POST /consultas`: `answer`, `concept` (`{id,name,partId}` o `null`), `action` (`RECOMENDAR_CONCEPTO`, `SUGERIR_PRERREQUISITO` o `RESPONDER`), `recommendation` (`{conceptId,name,reason}` o `null`), `concepts` (`id`, `name`, `partId`, `linkClass`, `known`, `missing`), `sources` (las fuentes del RAG), `ragUsed`, `trace` (`agent`, `phase` en `monitor|analyze|plan|execute`, `text`) y `consultation` (número de consulta de esta ejecución).

Las lecturas de `GET /estudiantes/{studentId}/modelo` provienen de una instantánea inmutable (`ModeloUsuario.Instantanea`) que `AgenteModeloEstudiante` publica tras cada cambio; los hilos HTTP nunca tocan las colecciones mutables del agente. Un estudiante desconocido recibe el modelo inicial. El reinicio (`DELETE /estudiantes/{studentId}/modelo`) se encola en el mismo despachador FIFO mono-hilo que las consultas, se entrega por O2A/ACL y se ejecuta en el propio hilo de `modelo-estudiante`.

Las consultas se procesan de una en una, en orden FIFO. El tutor consume el contrato C2 del gestor: `POST ${SMAE_MANAGER_URL}/api/rag/search` con la cabecera `x-workspace-id`. Cuando identifica un concepto, envía `partId` en el cuerpo de C2 (sin concepto no envía `partId`); si la respuesta de C2 incluye `scope` y `strategy`, la entrada de traza RAG los indica (por ejemplo, `RAG (part unidad-1, rag)`).

## Cambiar el curso

1. Copia `src/main/resources/dominio/programacion-avanzada-ici2241.json` y edítalo:
   ```json
   {
     "curso": "Mi curso",
     "partes": [
       {"id": "unidad-1", "nombre": "Unidad 1: Introducción", "conceptos": ["intro", "tema2"]}
     ],
     "conceptos": [
       {"id": "intro", "nombre": "Introducción", "requiere": "", "genera": ["intro"], "guia": "…"},
       {"id": "tema2", "nombre": "Tema 2", "requiere": "intro", "genera": ["tema2"],
        "guia": "<!-- if intro -->Como ya viste la introducción…<!-- else -->Repasa la introducción.<!-- endif -->"}
     ]
   }
   ```
2. Inicia los agentes con `SMAE_DOMINIO=/ruta/mi-curso.json`.

El orden de `conceptos` es el orden del dominio, y la regla determinista lo usa para elegir el primer concepto `bueno`. Al cargar se valida todo: la presencia de `partes`, que cada `id` de parte cumpla `^[a-z0-9-]{1,40}$` sin duplicados, que cada concepto pertenezca exactamente a una parte, que ninguna parte cite conceptos inexistentes, además de ids de concepto duplicados o inválidos, expresiones mal formadas, conceptos desconocidos en `requiere`, `genera` o la guía, y fragmentos desbalanceados. Cualquier inconsistencia impide iniciar con un mensaje claro en español.

## Créditos

- Paul De Bra y Licia Calvi, *AHA! An Open Adaptive Hypermedia Architecture*, taller de hipermedia adaptativa de HT'98: https://www.contrib.andrew.cmu.edu/~plb/HT98_workshop/DeBra.html
- Estructura BDIS + MAPE-K + vLLM de la Parte 5 (`RenatoEspina/Parte-5-mi-implementacion`).
