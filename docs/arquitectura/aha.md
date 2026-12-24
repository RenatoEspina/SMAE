# Arquitectura AHA! y su implementación en SMAE

Este documento explica la arquitectura AHA! (De Bra y Calvi, 1998), cómo se corresponde con los tres agentes de SMAE y dónde está cada mecanismo en el código. También explica cómo avanza hoy un estudiante entre temas y unidades, en qué puntos SMAE extiende o se aparta del artículo y cómo escribir un curso nuevo.

Documentos relacionados: [sistema.md](sistema.md) (componentes y contratos), [bdis-mapek.md](bdis-mapek.md) (agentes, creencias y ciclo MAPE-K) y [estrategias.md](estrategias.md) (vista transversal de las estrategias del sistema).

## 1. AHA! en breve

La fuente usada es "AHA! An open Adaptive Hypermedia Architecture" (Paul De Bra y Licia Calvi, 1998), en su versión del taller HT'98: <https://www.contrib.andrew.cmu.edu/~plb/HT98_workshop/DeBra.html>. La sintaxis que se muestra abajo es la que registra el feature document ([L4](../../odd/tasks/smae-student-support-agents.md)); no se volvió a consultar la página al escribir este documento.

| Mecanismo de AHA! | Qué hace | Sintaxis original |
|---|---|---|
| Modelo de usuario booleano | Para cada usuario guarda pares (concepto, valor) con valor verdadero o falso: el concepto se conoce o no. | (sin sintaxis; es estado del servidor) |
| Requisitos de una página | Si la expresión es verdadera, los enlaces a la página son deseables. Admite `and`, `or` y `not`. | `<!-- requires EXPR -->` |
| Generación de conocimiento | Al leer la página, los conceptos indicados pasan a conocidos. | `<!-- generates C -->` |
| Fragmentos condicionales | Una parte del texto de la página se muestra o se omite según el modelo de usuario. | `<!-- if EXPR -->` … `<!-- else -->` … `<!-- endif -->` |
| Anotación y ocultación de enlaces | Los enlaces se muestran según su deseabilidad: bueno en azul, neutral en morado (ya leído) y malo en negro (requisito falso). | (presentación) |

Lo que el artículo de 1998 no define, según [L4](../../odd/tasks/smae-student-support-agents.md):

- Una jerarquía de conceptos.
- Conocimiento numérico: el modelo es solo booleano.
- Una regla para las lecturas no deseables, es decir, qué ocurre en el modelo si el usuario lee una página cuyo requisito es falso.

## 2. Correspondencia AHAM con SMAE

SMAE separa las responsabilidades de AHA! en tres modelos al estilo AHAM (dominio, usuario, adaptación) y asigna cada uno a un agente JADE. Es una decisión del proyecto: el usuario no nombró roles ([S4](../../odd/tasks/smae-student-support-agents.md)).

| Modelo AHAM | Código en `agentes/` | Agente JADE | Responsabilidad |
|---|---|---|---|
| Modelo de dominio | Curso JSON ([programacion-avanzada-ici2241.json](../../agentes/src/main/resources/dominio/programacion-avanzada-ici2241.json)), [ModeloDominio.java](../../agentes/src/main/java/Aha/ModeloDominio.java), [Parte.java](../../agentes/src/main/java/Aha/Parte.java) y [Concepto.java](../../agentes/src/main/java/Aha/Concepto.java) | `tutor` ([AgenteTutor.java](../../agentes/src/main/java/Agentes/AgenteTutor.java)) | Identifica el concepto de la pregunta y su parte (`partId`), pide al gestor contexto de documentos acotado a esa parte (contrato C2) y responde con la guía resuelta para el estudiante. |
| Modelo de usuario | [ModeloUsuario.java](../../agentes/src/main/java/Aha/ModeloUsuario.java) | `modelo-estudiante` ([AgenteModeloEstudiante.java](../../agentes/src/main/java/Agentes/AgenteModeloEstudiante.java)) | Guarda un modelo por estudiante, lo actualiza o reinicia en su propio hilo, lo persiste en disco y publica instantáneas inmutables (`ModeloUsuario.Instantanea`). |
| Modelo de adaptación y motor | [MotorAdaptacion.java](../../agentes/src/main/java/Aha/MotorAdaptacion.java), [PlantillaGuia.java](../../agentes/src/main/java/Aha/PlantillaGuia.java) y [AlineacionBdis.java](../../agentes/src/main/java/Aha/AlineacionBdis.java) | `orientador` ([AgenteOrientador.java](../../agentes/src/main/java/Agentes/AgenteOrientador.java)) | Clasifica los conceptos, decide la recomendación y valida los planes del LLM contra las reglas AHA. |

```mermaid
flowchart LR
    subgraph Dominio["Modelo de dominio"]
        JSON["Curso JSON<br/>partes y conceptos<br/>id, requiere, genera, guia"]
        MD["Aha/ModeloDominio"]
        T["agente tutor"]
        JSON --> MD --> T
    end
    subgraph Usuario["Modelo de usuario"]
        MU["Aha/ModeloUsuario<br/>conocidos, visitados, registro"]
        ME["agente modelo-estudiante"]
        MU --- ME
    end
    subgraph Adaptacion["Adaptación"]
        MA["Aha/MotorAdaptacion<br/>PlantillaGuia, AlineacionBdis"]
        O["agente orientador"]
        MA --- O
    end
    O -- "clasifica con" --> MU
    O -- "consulta de concepto" --> T
    O -- "INFORM de estudio" --> ME
    T -- "guía resuelta contra" --> MU
```

El flujo completo de una consulta (HTTP, O2A, ACL) se describe en [sistema.md](sistema.md). Los agentes, sus creencias y su ciclo MAPE-K están en [bdis-mapek.md](bdis-mapek.md).

## 3. Cada mecanismo en el código

### 3.1 Expresiones de requisitos

[AnalizadorExpresiones.java](../../agentes/src/main/java/Aha/AnalizadorExpresiones.java) es un analizador descendente recursivo. La gramática y la precedencia están en el Javadoc de la clase:

```text
expresion := terminoY ( "or" terminoY )*
terminoY  := factor ( "and" factor )*
factor    := "not" factor | "(" expresion ")" | ID
```

Por tanto `not` liga más fuerte que `and`, y `and` más fuerte que `or`: `variables and (condicionales or ciclos)` necesita los paréntesis para agrupar el `or`.

- Un texto nulo o en blanco equivale a verdadero (`AnalizadorExpresiones.analizar` devuelve `Expresion.Verdadero`).
- Las palabras clave se reconocen sin distinguir mayúsculas (`Token.es`). Los identificadores admiten letras, dígitos, `_` y `-`, y no pueden ser `and`, `or` ni `not` (`AnalizadorExpresiones.esIdentificadorValido`).
- Los errores (carácter inesperado, token sobrante, falta `)`, operando ausente) lanzan [ErrorDominio](../../agentes/src/main/java/Aha/ErrorDominio.java) con el prefijo `Expresión de requisitos mal formada`.

El resultado es un árbol de [Expresion.java](../../agentes/src/main/java/Aha/Expresion.java): `Verdadero`, `Ref`, `No`, `Y` y `O`. Cada nodo implementa `evaluar(Predicate<String> conocido)`, `recolectarReferencias` y `recolectarFaltantes`. Los faltantes solo recogen conceptos desconocidos en polaridad positiva: `Expresion.No` invierte la polaridad, así que los conceptos negados no se listan (`Ref.recolectarFaltantes` y `No.recolectarFaltantes`).

### 3.2 Clase de enlace y prerrequisitos faltantes

[ClaseEnlace.java](../../agentes/src/main/java/Aha/ClaseEnlace.java) define `BUENO`, `NEUTRAL` y `MALO`, con los valores de texto `bueno`, `neutral` y `malo` que usa el contrato C1. `MotorAdaptacion.clasificar` aplica estas reglas:

| Condición | Clase | Color AHA |
|---|---|---|
| `requiere` verdadero y concepto no visitado | `bueno` | azul |
| `requiere` verdadero y concepto visitado | `neutral` | morado |
| `requiere` falso (esté o no visitado) | `malo` | negro |

Para un concepto `malo`, `faltantes` lista los prerrequisitos desconocidos en orden de aparición y sin repetidos; para los demás está vacía. El resultado es un [ConceptoClasificado](../../agentes/src/main/java/Aha/ConceptoClasificado.java) con la clase, si el concepto es conocido y los faltantes. `clasificarTodos` conserva el orden del dominio.

[MotorAdaptacionTest](../../agentes/src/test/java/Aha/MotorAdaptacionTest.java) cubre estas reglas:

- `clasesDeEnlaceBuenoNeutralMalo`: las tres clases, y que un concepto visitado con requisito falso sigue siendo `malo`.
- `conceptoMaloListaSusPrerrequisitosFaltantes`: la lista de faltantes.
- `clasificarTodosRespetaElOrdenDelDominio`: el orden del dominio.

"Conocido" y "visitado" son conjuntos distintos en [ModeloUsuario](../../agentes/src/main/java/Aha/ModeloUsuario.java): `conocidos` es la superposición booleana de AHA, y `visitados` es lo que permite distinguir `neutral` de `bueno`.

### 3.3 Aplicación de `genera`

`MotorAdaptacion.registrarEstudio` marca el concepto como visitado y vuelve conocido cada id de su `genera`. Lo generado no se marca como visitado (prueba `registrarEstudioMarcaVisitadoYAplicaGenera`). `MotorAdaptacion.registrarDuda` solo marca el concepto como visitado (prueba `registrarDudaMarcaVisitadoSinGenerarConocimiento`).

### 3.4 Preprocesador de fragmentos

[PlantillaGuia.java](../../agentes/src/main/java/Aha/PlantillaGuia.java) analiza la guía una sola vez, al cargar el dominio, y la resuelve contra el modelo de usuario cuando el tutor la necesita.

- Los marcadores se detectan con la expresión regular `PlantillaGuia.MARCADOR`: `<!-- if EXPR -->`, `<!-- else -->` y `<!-- endif -->`.
- `PlantillaGuia.analizar` construye un árbol de nodos `Texto` y `Condicional`. Una pila de fragmentos abiertos (`Marco`) permite anidar. `else` y `endif` se aplican al `if` abierto más interno.
- `if` sin `else` es válido: la rama `sino` queda vacía.
- Cada condición pasa por `AnalizadorExpresiones`, con la misma gramática que `requiere`.
- `PlantillaGuia.resolver(Predicate<String> conocido)` evalúa cada condición y concatena solo la rama elegida; el resultado se recorta con `strip()`.

Errores de carga, todos `ErrorDominio` lanzados por `PlantillaGuia.analizar`:

| Situación | Mensaje (inicio) |
|---|---|
| `if` sin condición | `Fragmento condicional sin condición` |
| `else` sin `if` | `Marcador <!-- else --> sin <!-- if --> correspondiente` |
| segundo `else` en el mismo `if` | `Marcador <!-- else --> duplicado en <!-- if ... -->` |
| `endif` sin `if` | `Marcador <!-- endif --> sin <!-- if --> correspondiente` |
| `if` sin cerrar | `Falta <!-- endif --> para <!-- if ... -->` |

[PlantillaGuiaTest](../../agentes/src/test/java/Aha/PlantillaGuiaTest.java) prueba texto sin fragmentos, `if/else`, `if` sin `else` con condición compuesta, anidamiento y marcadores desbalanceados. La resolución ocurre en `TutoriaServer.execute` (vía `MotorAdaptacion.resolverGuia`), antes de construir el prompt de respuesta del LLM ([TutoriaServer.java](../../agentes/src/main/java/Comportamientos/TutoriaServer.java)).

### 3.5 Registro de accesos acotado

`ModeloUsuario.registrarAcceso` agrega una entrada al final del registro y descarta las más antiguas cuando se supera `ModeloUsuario.MAX_REGISTRO = 20`. Si la entrada tiene la forma `Consulta N: REGISTRAR_ESTUDIO|id` o `Consulta N: REGISTRAR_DUDA|id`, también la guarda como `EntradaAcceso(conceptId, action, consultation)`, con el mismo límite de 20.

- [RegistrarEstudioServer](../../agentes/src/main/java/Comportamientos/RegistrarEstudioServer.java) escribe `Consulta N: <comando>` en cada registro.
- Las entradas estructuradas forman el campo `log` de `GET /estudiantes/{studentId}/modelo` y del archivo de persistencia (ver [bdis-mapek.md](bdis-mapek.md)).
- La prueba `MotorAdaptacionTest.elRegistroDeAccesosEstaAcotado` verifica que con 25 entradas quedan 20, de la 6 a la 25.

Este límite es del registro del modelo de usuario. El historial de las creencias BDIS tiene su propio límite, `SMAE_MAX_HISTORIAL` (por defecto 8), descrito en [bdis-mapek.md](bdis-mapek.md).

### 3.6 Registro del estudio: regla AHA! determinista

El registro de una pregunta en el modelo de usuario no usa el LLM. Aplica la regla clásica de AHA!: toda lectura de un tema disponible cuenta como estudiada.

| Clase del concepto antes de registrar | Decisión de `AlineacionBdis.decidirRegistro(ClaseEnlace, String id)` | Efecto en el modelo |
|---|---|---|
| `bueno` o `neutral` | `REGISTRAR_ESTUDIO\|<id>` | `MotorAdaptacion.registrarEstudio`: visitado y aplica `genera` |
| `malo` | `REGISTRAR_DUDA\|<id>` | `MotorAdaptacion.registrarDuda`: solo visitado |

- **Clase de entrada.** El orientador envía la clase del concepto, calculada con el modelo previo a la pregunta (`AtenderConsultaPerformer.informarEstudio`). `AlineacionBdis.claseDeRegistro` la usa si es válida. Si falta o es desconocida, la calcula con `MotorAdaptacion.clasificar` sobre el modelo actual.
- **Analyze y Plan sin LLM.** `RegistrarEstudioServer.analyze` y `RegistrarEstudioServer.plan` devuelven el mismo texto determinista, por ejemplo `Regla AHA: concepto bueno -> REGISTRAR_ESTUDIO|<id>`. `execute` aplica la decisión, agrega la entrada al registro de accesos, persiste los modelos y responde `INFORM` con el modelo actualizado.
- **Decisión nunca ajustada.** Como no hay plan del LLM que corregir, `Decision.ajustada` es siempre `false` en el registro.
- **Llamadas al LLM.** Con esta regla, una pregunta hace 3 llamadas al LLM en el modo de identificación `lexica-primero` (cuando la identificación léxica encuentra un único concepto ganador que no es `malo`) y 5 en el modo `llm` (o en `lexica-primero` sin ganador único). Si ese ganador es `malo`, el tutor lo confirma con el LLM (analyze y plan) y la consulta hace 4 llamadas en total, sin respuesta LLM. Estos totales suponen que el orientador decide con el LLM (`SMAE_DECISION_AHA=llm`, o `reglas-primero` con varios conceptos buenos para elegir); cuando la regla AHA decide, el orientador no llama al LLM y la consulta hace 2 llamadas menos. El detalle está en [bdis-mapek.md](bdis-mapek.md), sección 8.

Pruebas: `AlineacionBdisTest` (`registroDeConceptoBuenoONeutralEsEstudio`, `registroDeConceptoMaloEsDudaSinGenerarConocimiento`, `sinClaseOConClaseDesconocidaSeClasificaLocalmente`), `EntornoE2ETest.elRegistroSigueLaReglaAhaSinLlamarAlLlm` y `TutorIdentificacionTest`.

### 3.7 Ejemplo real: concepto `tipos-control-consola`

Concepto `tipos-control-consola` de [programacion-avanzada-ici2241.json](../../agentes/src/main/resources/dominio/programacion-avanzada-ici2241.json) (guía abreviada con `...`):

```json
{
  "id": "tipos-control-consola",
  "nombre": "Tipos, operadores, control de flujo y consola",
  "requiere": "plataforma-java-compilacion",
  "genera": ["tipos-control-consola"],
  "guia": "Presenta los tipos primitivos ... <!-- if plataforma-java-compilacion -->Escribe los ejemplos dentro del main que el estudiante ya sabe compilar y ejecutar.<!-- else -->Antes de profundizar, conviene repasar cómo se compila y ejecuta un programa con main, porque todos los ejemplos se escriben ahí.<!-- endif --> ..."
}
```

Mientras el estudiante no conoce `plataforma-java-compilacion`, la guía se resuelve con la rama `else`; después, con la rama `if`. `EntornoE2ETest.consultaCompletaYModeloDeUsuarioQuePersiste` verifica que el prompt del tutor recibe la rama `if` y ningún marcador `<!--`.

Otros conceptos del mismo curso combinan prerrequisitos con `and`: por ejemplo `colecciones-jcf` requiere `arreglos-matrices and objetos-referencias-memoria`, y `herencia-super` requiere `clases-atributos-visibilidad and constructores-metodos-this and uml-clases-asociaciones`.

## 4. Cómo avanza hoy un estudiante entre temas y unidades

**En resumen:** las unidades no se desbloquean; cada concepto sí. Un concepto se habilita cuando su `requiere` es verdadero, y pasa a "conocido" cuando el estudiante pregunta por él mientras está disponible (`bueno` o `neutral`).

### 4.1 Las reglas

- **Las unidades solo agrupan.** Las `partes` del dominio (`unidad-1` a `unidad-6`) ordenan los conceptos en el panel y acotan la búsqueda de documentos (`partId`). Ningún código evalúa una unidad como bloqueada o completada.
- **El bloqueo es por concepto.** Un concepto es `malo` mientras su `requiere` sea falso con los conceptos que el estudiante conoce.
- **Preguntar es estudiar.** Cuando el tutor identifica el concepto de una pregunta y ese concepto era `bueno` o `neutral`, se registra `REGISTRAR_ESTUDIO`. Se aplica su `genera` y el concepto pasa a conocido (sección 3.6).
- **Conocer desbloquea dependientes.** Con el modelo actualizado, el orientador vuelve a clasificar todo el curso (`MotorAdaptacion.clasificarTodos`). Los conceptos cuyo `requiere` ahora se cumple pasan de `malo` a `bueno`, y el orientador recomienda uno (`AlineacionBdis.decidirRecomendacion`).
- **Preguntar por un concepto bloqueado no lo desbloquea ni recibe explicación.** Si el estudiante pregunta por un concepto `malo`, el tutor no lo explica, omite la búsqueda RAG y no llama al LLM de respuesta: devuelve una redirección determinista que indica que el tema sigue bloqueado, nombra los prerrequisitos faltantes y remite a la recomendación inferior (`sources` queda vacío y `ragUsed` en `false`). Antes de bloquear una coincidencia léxica `malo`, el tutor la confirma con la identificación por LLM (`IDENTIFICAR_CONCEPTO`); si el LLM no está disponible o no devuelve un id válido, se mantiene la coincidencia léxica. El registro sigue siendo `REGISTRAR_DUDA` (el concepto queda visitado pero no conocido) y el orientador continúa sugiriendo un prerrequisito faltante (`SUGERIR_PRERREQUISITO`). AHA! clásico solo anota u oculta enlaces; el bloqueo estricto es una regla propia de SMAE.

### 4.2 Lo que ve el estudiante

El panel "Tu progreso" de la vista del estudiante agrupa los conceptos por unidad. Usa las etiquetas `STUDENT_PROGRESS_LABELS` de [lib/ui/student-view.ts](../../lib/ui/student-view.ts):

| `linkClass` | Etiqueta | Significado | Comportamiento en el panel ([progress-panel.tsx](../../components/student/progress-panel.tsx)) |
|---|---|---|---|
| `bueno` | Recomendado | Requisitos cumplidos y aún no visitado | Es un botón: al pulsarlo se envía la pregunta `Explícame <nombre del tema>` (`handleAskTopic` en [app/page.tsx](../../app/page.tsx)). |
| `neutral` | Estudiado | Requisitos cumplidos y ya visitado | Texto. |
| `malo` | Bloqueado | Requisito falso | Texto, con `Requiere: <temas faltantes>`. |

El resumen `{known}/{total} temas vistos` cuenta los conceptos conocidos (`buildStudentProgress` en [lib/course/progress.ts](../../lib/course/progress.ts)), no los visitados.

### 4.3 Ejemplo real: de la unidad 1 a la unidad 2

Cadena de requisitos del curso por defecto, leída de [programacion-avanzada-ici2241.json](../../agentes/src/main/resources/dominio/programacion-avanzada-ici2241.json):

```text
unidad-1  plataforma-java-compilacion        requiere: (vacío)
unidad-2  tipos-control-consola              requiere: plataforma-java-compilacion
          arreglos-matrices                  requiere: tipos-control-consola
          clases-atributos-visibilidad       requiere: tipos-control-consola
          constructores-metodos-this         requiere: clases-atributos-visibilidad
          objetos-referencias-memoria        requiere: constructores-metodos-this
          sobrecarga-metodos-constructores   requiere: constructores-metodos-this
          colecciones-jcf                    requiere: arreglos-matrices and objetos-referencias-memoria
unidad-3  uml-clases-asociaciones            requiere: constructores-metodos-this and sobrecarga-metodos-constructores
```

Cada concepto del curso se genera a sí mismo (`"genera": ["<su id>"]`). Recorrido de un estudiante nuevo:

1. **Inicio.** Solo `plataforma-java-compilacion` es `bueno`: es el único concepto con `requiere` vacío. Los otros 21 conceptos son `malo`.
2. **Unidad 1.** El estudiante pregunta por la plataforma Java (por ejemplo, «¿Qué es el bytecode de Java?»). Se registra `REGISTRAR_ESTUDIO`, el concepto pasa a conocido y queda `neutral` ("Estudiado").
3. **Paso a la unidad 2.** `tipos-control-consola` pasa a `bueno` porque su requisito ya se cumple. No hay un paso de unidad: la unidad 2 "se abre" solo porque uno de sus conceptos depende de uno de la unidad 1.
4. **Dentro de la unidad 2.** Al preguntar por `tipos-control-consola`, pasan a `bueno` `arreglos-matrices` y `clases-atributos-visibilidad`, y así sucesivamente.
5. **Hacia la unidad 3.** `uml-clases-asociaciones` queda disponible al conocer `constructores-metodos-this` y `sobrecarga-metodos-constructores`, aunque `arreglos-matrices` y `colecciones-jcf` de la unidad 2 sigan sin estudiarse.

Estado del modelo en los pasos 1 a 4 (`REGISTRAR_ESTUDIO` en cada pregunta):

| Momento | `plataforma-java-compilacion` | `tipos-control-consola` | `arreglos-matrices` | Conoce / visitó |
|---|---|---|---|---|
| Estudiante nuevo | `bueno` | `malo`, falta `plataforma-java-compilacion` | `malo`, falta `tipos-control-consola` | vacío / vacío |
| Tras preguntar por `plataforma-java-compilacion` (era `bueno`) | `neutral` | `bueno` | `malo`, falta `tipos-control-consola` | `plataforma-java-compilacion` / `plataforma-java-compilacion` |
| Tras preguntar por `tipos-control-consola` (era `bueno`) | `neutral` | `neutral` | `bueno` | los dos / los dos |

`EntornoE2ETest.consultaCompletaYModeloDeUsuarioQuePersiste` verifica las clases de las dos últimas filas para el estudiante `est-flujo`, con las preguntas «¿Qué es el bytecode de Java?» y «¿Qué tipos primitivos existen?».

**Variante con duda.** Si el estudiante pregunta por `tipos-control-consola` sin conocer `plataforma-java-compilacion`, el concepto es `malo` y se registra `REGISTRAR_DUDA`. `tipos-control-consola` queda visitado pero no conocido, sigue `malo`, y el orientador sugiere `plataforma-java-compilacion`. Lo verifica `EntornoE2ETest.unaConsultaLentaDevuelve504YLaSiguienteRespondeSinMezclarse`.

Si después estudia `plataforma-java-compilacion`, `tipos-control-consola` pasa a `neutral` ("Estudiado") porque su requisito se cumple y ya está visitado, aunque no es conocido. Por eso `arreglos-matrices` sigue `malo`. Además, el orientador no recomienda conceptos `neutral` y el panel no los muestra como botón. El concepto pasa a conocido solo si el estudiante vuelve a preguntar por él por su cuenta: entonces es `neutral` y se registra `REGISTRAR_ESTUDIO`. Esta continuación se deduce de `clasificar`, `decidirRecomendacion` y `progress-panel.tsx`; no hay una prueba de la secuencia completa.

### 4.4 Limitación pedagógica conocida

- **Preguntar no es saber.** Un tema pasa a "conocido" por haber preguntado por él, no por demostrar que se entiende. El bloqueo agrega fricción sin medir comprensión.
- **Ignora el calendario del curso.** El avance solo depende de las preguntas hechas en SMAE. Un estudiante que empieza a usarlo a mitad de semestre encuentra bloqueados temas que ya vio en clases.

La idea abierta [Un chat por módulo](../ideas/chat-por-modulo.md) propone alternativas (chat por unidad, desbloqueo desde administración, todo abierto o mini-test por unidad). **No está implementada.**

## 5. Extensiones y desviaciones respecto a AHA!

| Aspecto | AHA! 1998 | SMAE | Motivo |
|---|---|---|---|
| Unidad de lectura | Página de hipermedia con enlaces | Consulta a un tutor LLM; el "enlace" es un concepto del curso | El sistema es conversacional y no sirve HTML. |
| Fragmentos condicionales | El servidor los resuelve al servir la página | Se resuelven en `TutoriaServer.execute`, antes de que el texto llegue al LLM | El LLM solo recibe la variante que corresponde al estudiante. |
| Lectura de un concepto no deseable | No definida (solo anota enlaces) | Bloqueo estricto en el tutor (redirección determinista sin RAG ni LLM de respuesta) y `REGISTRAR_DUDA` | Evita explicar temas sin prerrequisitos cumplidos sin alterar el registro de duda ni la sugerencia del orientador. |
| Recomendación | Solo anotación de enlaces (guía indirecta) | Habilidades `RECOMENDAR_CONCEPTO` y `SUGERIR_PRERREQUISITO` (guía directa) | Una conversación permite proponer el siguiente paso. |
| Organización por partes | Espacio plano de conceptos | Agrupación obligatoria en `partes` (`unidad-1` a `unidad-6`); el modelo de requisitos sigue siendo booleano y por concepto | Permite mostrar el progreso por unidad y acotar la búsqueda documental en C2 (`partId`) sin alterar la evaluación de `requiere`. |
| Consulta y reinicio del modelo vía HTTP | Estado interno del servidor | `GET /dominio`, `GET /estudiantes/{studentId}/modelo` (instantánea inmutable) y `DELETE /estudiantes/{studentId}/modelo` (serializado por O2A/ACL) | La interfaz del estudiante y la administración consultan el avance por parte y reinician el modelo sin condiciones de carrera. |
| Persistencia del modelo de usuario | Estado del servidor | `modelos-estudiantes.json` en `SMAE_DATA_DIR` | El avance sobrevive a reinicios de los agentes. |
| Conocimiento numérico | No existe | No existe | SMAE mantiene el modelo booleano. |

**Lecturas no deseables.** El artículo no define actualización para ellas. SMAE lo resuelve con la regla de la sección 3.6, y es una suposición declarada ([S4](../../odd/tasks/smae-student-support-agents.md)):

- Toda pregunta sobre un tema disponible (`bueno` o `neutral`) cuenta como estudiada: `REGISTRAR_ESTUDIO`.
- Una pregunta sobre un tema `malo` solo lo marca como visitado: `REGISTRAR_DUDA`. Un concepto sin prerrequisitos (siempre disponible) nunca queda solo como duda.

**Recomendación como guía directa.** `AlineacionBdis.decidirRecomendacion` valida el plan del `orientador`:

- `RECOMENDAR_CONCEPTO|id` exige que el concepto sea `bueno`.
- `SUGERIR_PRERREQUISITO|id` exige que el id sea un faltante del concepto de la pregunta y que sea `bueno`.
- `RESPONDER` siempre es válido.
- Si el plan no cumple, el respaldo es un faltante `bueno` cuando el concepto de la pregunta es `malo`; si no, el primer concepto `bueno` en el orden del dominio; si no hay, `RESPONDER`.

## 6. Cómo lo muestra la interfaz

Hay dos vistas de las clases de enlace. Ambas reciben `linkClass` del contrato C1 y usan colores claros (azul, morado y gris) definidos en [app/globals.css](../../app/globals.css).

| Vista | Componente | Etiquetas (`bueno` / `neutral` / `malo`) | Clases CSS |
|---|---|---|---|
| Estudiante: panel "Tu progreso" | [progress-panel.tsx](../../components/student/progress-panel.tsx) | Recomendado / Estudiado / Bloqueado (`STUDENT_PROGRESS_LABELS`, [lib/ui/student-view.ts](../../lib/ui/student-view.ts)) | `.student-progress-item.is-<linkClass>` |
| Administración: resultado de una consulta a los agentes | [concept-map.tsx](../../components/smae/concept-map.tsx), dentro de [agent-result.tsx](../../components/smae/agent-result.tsx) | recomendado / ya estudiado / aún no recomendado (`LINK_CLASS_LABELS`, [lib/ui/agents-view.ts](../../lib/ui/agents-view.ts)) | `.concept-link.is-<linkClass>`; el concepto de la consulta añade `is-current` |

Colores de texto de `.concept-link`: `bueno` azul (`#1d4ed8`), `neutral` morado (`#5b21b6`) y `malo` gris pizarra oscuro (`#1e293b`), como equivalente del negro de AHA. Ambas vistas muestran los prerrequisitos que faltan a un concepto `malo`.

Otros componentes de [components/smae/](../../components/smae/): [agents-status-pill.tsx](../../components/smae/agents-status-pill.tsx), [mapek-trace.tsx](../../components/smae/mapek-trace.tsx) y [source-pills.tsx](../../components/smae/source-pills.tsx).

Pruebas de interfaz:

- [tests/agents-ui.test.mjs](../../tests/agents-ui.test.mjs), prueba «el mapa AHA usa las clases de enlace y lista los prerrequisitos faltantes»: fija las tres clases del mapa.
- [tests/ui-student-chat.test.mjs](../../tests/ui-student-chat.test.mjs), prueba «el panel Tu progreso agrupa por parte y usa las etiquetas Recomendado, Estudiado y Bloqueado con Requiere»: fija las etiquetas del panel.

## 7. Cómo escribir un curso nuevo

El curso es un JSON con `curso` (texto obligatorio), `partes` (arreglo no vacío) y `conceptos` (arreglo no vacío). Se selecciona con `SMAE_DOMINIO` (ruta de archivo). Sin esa variable se usa el curso por defecto del classpath, `dominio/programacion-avanzada-ici2241.json` (`ModeloDominio.RECURSO_POR_DEFECTO`).

Cada elemento de `partes` tiene:

| Campo | Obligatorio | Regla |
|---|---|---|
| `id` | sí | Coincide con `^[a-z0-9-]{1,40}$`; único entre las partes. |
| `nombre` | sí | Texto no vacío. |
| `conceptos` | sí | Arreglo de ids de conceptos existentes. Cada concepto del curso debe pertenecer exactamente a una parte. |

Cada elemento de `conceptos` tiene:

| Campo | Obligatorio | Regla |
|---|---|---|
| `id` | sí | Letras, dígitos, `_` y `-`; no puede ser `and`, `or` ni `not`; único. |
| `nombre` | sí | Texto no vacío. |
| `requiere` | no | Expresión AHA sobre ids existentes. Vacío significa siempre deseable. |
| `genera` | no | Arreglo de ids existentes, como textos no vacíos. |
| `guia` | no | Texto con fragmentos `if/else/endif` balanceados y cuyas condiciones solo citan ids existentes. |

Recomendaciones para que el curso funcione:

- Deja al menos un concepto con `requiere` vacío: es la entrada del curso, y sin él todos los conceptos empiezan `malo`.
- Haz que cada concepto se genere a sí mismo (`"genera": ["su-id"]`), como en el curso por defecto. Sin eso, estudiarlo no lo vuelve conocido y los conceptos que lo requieren quedan `malo` para siempre.
- Usa `genera` para agrupar: un concepto puede volver conocidos otros (en `MotorAdaptacionTest`, `b` genera `b` y `c`).
- Usa paréntesis cuando mezcles `and` y `or`, porque `and` liga más fuerte.
- Prefiere requisitos con ids positivos. Un `not x` se cumple al inicio, y sus conceptos no aparecen en `faltantes` porque la polaridad negada no se lista.
- El orden de `conceptos` importa: la regla determinista del orientador recomienda el primer concepto `bueno` en ese orden.

`ModeloDominio.desdeJson` valida todo al arrancar, y cualquier error impide iniciar los agentes (`Entorno.main` termina con código 2):

- JSON válido; un objeto con `curso`, `conceptos` no vacío y `partes` no vacío.
- Ids de concepto con formato válido y sin duplicados.
- `nombre` obligatorio, y `requiere` y `guia` de tipo texto.
- Sintaxis de `requiere` y de cada condición de fragmento.
- Todos los ids citados en `requiere`, en los fragmentos de `guia` y en `genera` existen en el dominio.
- Ids de parte que coincidan con `^[a-z0-9-]{1,40}$`, sin duplicados, y partición exacta de los conceptos: ningún concepto sin parte, ninguno en dos partes y ningún id desconocido en una parte.

Cubre estos casos [ModeloDominioTest](../../agentes/src/test/java/Aha/ModeloDominioTest.java).

**Errores que `ModeloDominio` no detecta**, porque no hay ese código de validación:

- Ciclos de requisitos (`a requiere b`, `b requiere a`): ambos quedan `malo` para siempre.
- Conceptos inalcanzables, por ejemplo uno que requiere un concepto que ningún otro genera ni tiene `requiere` vacío.
- Un concepto que se requiere a sí mismo.
- Un concepto cuyo `genera` no incluye su propio id, y los dependientes que lo necesitan.
- Expresiones insatisfacibles, como `a and not a`.

Si el curso cambia, conviene revisar a mano el grafo de `requiere` y `genera` y comprobar que desde un estudiante nuevo se puede llegar a cada concepto.

## Referencias

- Feature document: [odd/tasks/smae-student-support-agents.md](../../odd/tasks/smae-student-support-agents.md) (S4, S5, L4).
- Código AHA en [agentes/src/main/java/Aha/](../../agentes/src/main/java/Aha/): `AnalizadorExpresiones`, `Expresion`, `ClaseEnlace`, `ConceptoClasificado`, `ModeloDominio`, `Parte`, `Concepto`, `ModeloUsuario`, `MotorAdaptacion`, `PlantillaGuia`, `AlineacionBdis`, `ComandoPlan`, `ErrorDominio`.
- Comportamientos: [RegistrarEstudioServer.java](../../agentes/src/main/java/Comportamientos/RegistrarEstudioServer.java), [TutoriaServer.java](../../agentes/src/main/java/Comportamientos/TutoriaServer.java), [AtenderConsultaPerformer.java](../../agentes/src/main/java/Comportamientos/AtenderConsultaPerformer.java).
- Pruebas: [agentes/src/test/java/Aha/](../../agentes/src/test/java/Aha/), [EntornoE2ETest.java](../../agentes/src/test/java/EntornoE2ETest.java), [TutorIdentificacionTest.java](../../agentes/src/test/java/TutorIdentificacionTest.java).
- Interfaz: [components/smae/](../../components/smae/), [components/student/progress-panel.tsx](../../components/student/progress-panel.tsx), [app/globals.css](../../app/globals.css), [lib/ui/agents-view.ts](../../lib/ui/agents-view.ts), [lib/ui/student-view.ts](../../lib/ui/student-view.ts).
- Idea abierta, no implementada: [docs/ideas/chat-por-modulo.md](../ideas/chat-por-modulo.md).
- Artículo: De Bra, P. y Calvi, L. (1998), "AHA! An open Adaptive Hypermedia Architecture", taller HT'98, <https://www.contrib.andrew.cmu.edu/~plb/HT98_workshop/DeBra.html>.

## Pendiente / no verificado

- La página del artículo no se volvió a consultar; la sintaxis original y las ausencias se toman de L4 del feature document.
- La continuación de la variante con duda (el concepto queda `neutral` sin ser conocido y solo se vuelve conocido si el estudiante pregunta de nuevo) se dedujo del código; no hay una prueba de la secuencia completa.
- Los colores de la interfaz no se comprobaron en un navegador; se leyeron de `app/globals.css`.
