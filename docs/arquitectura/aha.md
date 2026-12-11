# Arquitectura AHA! y su implementación en SMAE

Este documento explica la arquitectura AHA! (De Bra y Calvi, 1998), cómo se corresponde con los tres agentes de SMAE y dónde está cada mecanismo en el código. También indica en qué puntos SMAE extiende o se aparta del artículo, y cómo escribir un curso nuevo. Para el resto del sistema, véase [sistema.md](sistema.md) y [bdis-mapek.md](bdis-mapek.md).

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
| Modelo de dominio | Curso JSON ([programacion-avanzada-ici2241.json](../../agentes/src/main/resources/dominio/programacion-avanzada-ici2241.json)), [ModeloDominio.java](../../agentes/src/main/java/Aha/ModeloDominio.java) y [Parte.java](../../agentes/src/main/java/Aha/Parte.java) | `tutor` ([AgenteTutor.java](../../agentes/src/main/java/Agentes/AgenteTutor.java)) | Identifica el concepto de la pregunta y su parte (`partId`), recupera contexto por RAG/CAG acotado a la parte y responde con la guía resuelta. |
| Modelo de usuario | [ModeloUsuario.java](../../agentes/src/main/java/Aha/ModeloUsuario.java) | `modelo-estudiante` ([AgenteModeloEstudiante.java](../../agentes/src/main/java/Agentes/AgenteModeloEstudiante.java)) | Guarda un modelo por estudiante, lo actualiza o reinicia en su propio hilo y publica instantáneas inmutables (`ModeloUsuario.Instantanea`). |
| Modelo de adaptación y motor | [MotorAdaptacion.java](../../agentes/src/main/java/Aha/MotorAdaptacion.java), [PlantillaGuia.java](../../agentes/src/main/java/Aha/PlantillaGuia.java) y [AlineacionBdis.java](../../agentes/src/main/java/Aha/AlineacionBdis.java) | `orientador` ([AgenteOrientador.java](../../agentes/src/main/java/Agentes/AgenteOrientador.java)) | Clasifica los conceptos, decide la recomendación y valida los planes del LLM contra las reglas AHA. |

```mermaid
flowchart LR
    subgraph Dominio["Modelo de dominio"]
        JSON["Curso JSON<br/>id, requiere, genera, guia"]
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

[AnalizadorExpresiones.java](../../agentes/src/main/java/Aha/AnalizadorExpresiones.java) es un analizador descendente recursivo. La gramática y la precedencia están en su Javadoc (líneas 9-15):

```text
expresion := terminoY ( "or" terminoY )*
terminoY  := factor ( "and" factor )*
factor    := "not" factor | "(" expresion ")" | ID
```

Por tanto `not` liga más fuerte que `and`, y `and` más fuerte que `or`: `variables and (condicionales or ciclos)` necesita los paréntesis para agrupar el `or`.

- Un texto nulo o en blanco equivale a verdadero ([líneas 38-41](../../agentes/src/main/java/Aha/AnalizadorExpresiones.java)).
- Las palabras clave se reconocen sin distinguir mayúsculas ([línea 21](../../agentes/src/main/java/Aha/AnalizadorExpresiones.java)). Los identificadores admiten letras, dígitos, `_` y `-`, y no pueden ser `and`, `or` ni `not` ([líneas 52-58](../../agentes/src/main/java/Aha/AnalizadorExpresiones.java)).
- Los errores (carácter inesperado, `)` sobrante, falta `)`, operando ausente) lanzan [ErrorDominio](../../agentes/src/main/java/Aha/ErrorDominio.java).

El resultado es un árbol de [Expresion.java](../../agentes/src/main/java/Aha/Expresion.java): `Verdadero`, `Ref`, `No`, `Y` y `O`. Cada nodo implementa `evaluar(Predicate<String> conocido)`, `recolectarReferencias` y `recolectarFaltantes`. Los faltantes solo recogen conceptos desconocidos en polaridad positiva: bajo un `not` la polaridad se invierte y no se listan ([líneas 57-75](../../agentes/src/main/java/Aha/Expresion.java)).

### 3.2 Clase de enlace y prerrequisitos faltantes

[ClaseEnlace.java](../../agentes/src/main/java/Aha/ClaseEnlace.java) define `BUENO`, `NEUTRAL` y `MALO`, con los valores de texto `bueno`, `neutral` y `malo` que usa el contrato C1. [MotorAdaptacion.clasificar](../../agentes/src/main/java/Aha/MotorAdaptacion.java) (líneas 25-31) aplica estas reglas:

| Condición | Clase | Color AHA |
|---|---|---|
| `requiere` verdadero y concepto no visitado | `bueno` | azul |
| `requiere` verdadero y concepto visitado | `neutral` | morado |
| `requiere` falso (esté o no visitado) | `malo` | negro |

Para un concepto `malo`, `faltantes` lista los prerrequisitos desconocidos en orden de aparición y sin repetidos; para los demás está vacía. El resultado es un [ConceptoClasificado](../../agentes/src/main/java/Aha/ConceptoClasificado.java) con la clase, si el concepto es conocido y los faltantes. `clasificarTodos` conserva el orden del dominio. La prueba [MotorAdaptacionTest](../../agentes/src/test/java/Aha/MotorAdaptacionTest.java) cubre las tres clases, que un concepto visitado con requisito falso sigue siendo `malo` (líneas 37-38) y la lista de faltantes (líneas 44-55).

El "conocido" y el "visitado" son conjuntos distintos en [ModeloUsuario](../../agentes/src/main/java/Aha/ModeloUsuario.java): `conocidos` es la superposición booleana de AHA y `visitados` es lo que permite distinguir `neutral` de `bueno`.

### 3.3 Aplicación de `genera`

[MotorAdaptacion.registrarEstudio](../../agentes/src/main/java/Aha/MotorAdaptacion.java) (líneas 37-43) marca el concepto como visitado y vuelve conocido cada id de su `genera`. Lo generado no se marca como visitado (prueba en [MotorAdaptacionTest](../../agentes/src/test/java/Aha/MotorAdaptacionTest.java), líneas 63-72). `registrarDuda` (líneas 45-48) solo marca el concepto como visitado.

### 3.4 Preprocesador de fragmentos

[PlantillaGuia.java](../../agentes/src/main/java/Aha/PlantillaGuia.java) analiza la guía una sola vez, al cargar el dominio, y la resuelve contra el modelo de usuario cuando el tutor la necesita.

- Los marcadores se detectan con la expresión regular de la [línea 21](../../agentes/src/main/java/Aha/PlantillaGuia.java): `<!-- if EXPR -->`, `<!-- else -->` y `<!-- endif -->`.
- Se construye un árbol de nodos `Texto` y `Condicional`. Una pila de fragmentos abiertos permite anidar ([líneas 59-91](../../agentes/src/main/java/Aha/PlantillaGuia.java)). `else` y `endif` pueden aparecer dentro de un `if` anidado, y la rama activa de cada nivel decide dónde se agrega el texto.
- `if` sin `else` es válido: la rama `sino` queda vacía.
- Cada condición pasa por `AnalizadorExpresiones`, con la misma gramática que `requiere`.
- `resolver(Predicate<String> conocido)` evalúa cada condición y concatena solo la rama elegida ([líneas 101-123](../../agentes/src/main/java/Aha/PlantillaGuia.java)); el resultado se recorta con `strip()`.

Errores de carga, todos `ErrorDominio` (líneas 72-93):

| Situación | Mensaje |
|---|---|
| `if` sin condición | `Fragmento condicional sin condición` |
| `else` sin `if` | `Marcador <!-- else --> sin <!-- if --> correspondiente` |
| segundo `else` en el mismo `if` | `Marcador <!-- else --> duplicado` |
| `endif` sin `if` | `Marcador <!-- endif --> sin <!-- if --> correspondiente` |
| `if` sin cerrar | `Falta <!-- endif --> para <!-- if ... -->` |

[PlantillaGuiaTest](../../agentes/src/test/java/Aha/PlantillaGuiaTest.java) prueba texto sin fragmentos, `if/else`, `if` sin `else` con condición compuesta, anidamiento y marcadores desbalanceados. La resolución ocurre en [TutoriaServer.java](../../agentes/src/main/java/Comportamientos/TutoriaServer.java) (línea 108), antes de construir el prompt para el LLM.

### 3.5 Registro de accesos acotado

`ModeloUsuario.registrarAcceso` agrega una entrada al final y descarta las más antiguas cuando se superan `MAX_REGISTRO = 20` ([ModeloUsuario.java](../../agentes/src/main/java/Aha/ModeloUsuario.java), líneas 17 y 56-61). [RegistrarEstudioServer](../../agentes/src/main/java/Comportamientos/RegistrarEstudioServer.java) escribe `Consulta N: <comando>` en cada registro. La prueba `elRegistroDeAccesosEstaAcotado` verifica que con 25 entradas quedan 20, de la 6 a la 25.

Este límite es del registro del modelo de usuario. El historial de las creencias BDIS tiene su propio límite, `SMAE_MAX_HISTORIAL` (por defecto 8), descrito en [bdis-mapek.md](bdis-mapek.md).

### 3.6 Ejemplo real: curso `programacion-avanzada-ici2241`

Concepto `tipos-control-consola` de [programacion-avanzada-ici2241.json](../../agentes/src/main/resources/dominio/programacion-avanzada-ici2241.json):

```json
{
  "id": "tipos-control-consola",
  "nombre": "Tipos, operadores, control de flujo y consola",
  "requiere": "plataforma-java-compilacion",
  "genera": ["tipos-control-consola"],
  "guia": "Presenta los tipos primitivos ... <!-- if plataforma-java-compilacion -->Escribe los ejemplos dentro del main que el estudiante ya sabe compilar y ejecutar.<!-- else -->Antes de profundizar, conviene repasar cómo se compila y ejecuta un programa con main, porque todos los ejemplos se escriben ahí.<!-- endif --> Ilustra con 10 / 4 ..."
}
```

Otros conceptos del mismo curso combinan prerrequisitos con `and`: por ejemplo `colecciones-jcf` requiere `arreglos-matrices and objetos-referencias-memoria` y `herencia-super` requiere `clases-atributos-visibilidad and constructores-metodos-this and uml-clases-asociaciones`.

**Traza de un estudiante** (concepto `tipos-control-consola`, estudiante nuevo, `REGISTRAR_ESTUDIO` en cada paso):

| Paso | Evento | `plataforma-java-compilacion` | `tipos-control-consola` | Modelo (conoce / estudió) |
|---|---|---|---|---|
| 0 | Estudiante nuevo | `bueno` | `malo`, faltante `plataforma-java-compilacion` | vacío / vacío |
| 1 | Consulta sobre `plataforma-java-compilacion` (era `bueno`): `REGISTRAR_ESTUDIO` aplica `genera` | `neutral` | `bueno` | `plataforma-java-compilacion` / `plataforma-java-compilacion` |
| 2 | Consulta sobre `tipos-control-consola` (era `bueno`): `REGISTRAR_ESTUDIO` | `neutral` | `neutral` | `plataforma-java-compilacion, tipos-control-consola` / `plataforma-java-compilacion, tipos-control-consola` |

En el paso 0 la guía de `tipos-control-consola` se resuelve con la rama `else` («conviene repasar cómo se compila y ejecuta un programa con main»); desde el paso 1 usa la rama `if`. La traza es consecuencia directa de `clasificar` (líneas 25-31) y `registrarEstudio`, y está cubierta en `EntornoE2ETest` y con conceptos genéricos `a` y `b` en [MotorAdaptacionTest](../../agentes/src/test/java/Aha/MotorAdaptacionTest.java) (líneas 26-42 y 63-72).

**Variante con duda.** Si el estudiante pregunta por `tipos-control-consola` sin conocer `plataforma-java-compilacion`, el concepto es `malo` y se registra como `REGISTRAR_DUDA` ([AlineacionBdis.decidirRegistro](../../agentes/src/main/java/Aha/AlineacionBdis.java)): `tipos-control-consola` queda visitado pero no conocido, y sigue `malo` (prueba en líneas 37-38 de `MotorAdaptacionTest`). Si luego estudia `plataforma-java-compilacion`, `tipos-control-consola` pasa a `neutral` porque su requisito se cumple y está visitado, aunque no sea conocido, y por eso `arreglos-matrices` (que requiere `tipos-control-consola`) seguiría `malo`. Esta variante se deduce del código de `clasificar`; no hay una prueba específica de la secuencia completa.

## 4. Extensiones y desviaciones respecto a AHA!

| Aspecto | AHA! 1998 | SMAE | Motivo |
|---|---|---|---|
| Unidad de lectura | Página de hipermedia con enlaces | Consulta a un tutor LLM; el "enlace" es un concepto del curso | El sistema es conversacional y no sirve HTML. |
| Fragmentos condicionales | El servidor los resuelve al servir la página | Se resuelven antes de que el texto llegue al LLM ([TutoriaServer.java](../../agentes/src/main/java/Comportamientos/TutoriaServer.java), línea 108) | El LLM solo recibe la variante que corresponde al estudiante. |
| Lectura de un concepto no deseable | No definida | `REGISTRAR_ESTUDIO` o `REGISTRAR_DUDA` | Ver abajo. |
| Recomendación | Solo anotación de enlaces (guía indirecta) | Habilidades `RECOMENDAR_CONCEPTO` y `SUGERIR_PRERREQUISITO` (guía directa) | Una conversación permite proponer el siguiente paso. |
| Organización por partes | Espacio plano de conceptos | Agrupación obligatoria en `partes` (`unidad-1` a `unidad-6`), manteniendo booleano el modelo de requisitos | Permite organizar el progreso por unidad y acotar la búsqueda documental en C2 (`partId`) sin alterar la evaluación booleana de `requiere`. |
| Consulta y reinicio de modelo vía HTTP | Estado interno del servidor | `GET /dominio`, `GET /estudiantes/{studentId}/modelo` (instantánea inmutable) y `DELETE /estudiantes/{studentId}/modelo` (serializado por O2A/ACL) | La interfaz del estudiante y la administración consultan el avance por parte y reinician el modelo sin condiciones de carrera. |
| Conocimiento numérico | No existe | No existe | SMAE mantiene el modelo booleano. |

**Lecturas no deseables.** El artículo no define actualización para ellas. SMAE lo resuelve así, y es una suposición declarada ([S4](../../odd/tasks/smae-student-support-agents.md)):

- Se aplica la regla clásica de AHA!: toda pregunta sobre un tema disponible cuenta como estudiada. La decisión es determinista y no usa LLM: [AlineacionBdis.decidirRegistro](../../agentes/src/main/java/Aha/AlineacionBdis.java) devuelve `REGISTRAR_ESTUDIO|id` para un concepto `bueno` o `neutral` y `REGISTRAR_DUDA|id` para uno `malo`.
- `REGISTRAR_ESTUDIO` marca el concepto como visitado y aplica `genera`; `REGISTRAR_DUDA` solo lo marca como visitado. Un concepto sin prerrequisitos (`bueno`) nunca queda solo como duda.
- Si el mensaje del orientador no trae la clase de enlace o es desconocida, `modelo-estudiante` la calcula localmente con `MotorAdaptacion.clasificar` antes de registrar.

**Recomendación como guía directa.** [AlineacionBdis.decidirRecomendacion](../../agentes/src/main/java/Aha/AlineacionBdis.java) (líneas 58-103) valida el plan del `orientador`:

- `RECOMENDAR_CONCEPTO|id` exige que el concepto sea `bueno`.
- `SUGERIR_PRERREQUISITO|id` exige que el id sea un faltante del concepto de la pregunta y que sea `bueno`.
- `RESPONDER` siempre es válido.
- Si el plan no cumple, el respaldo es un faltante `bueno` cuando el concepto de la pregunta es `malo`; si no, el primer concepto `bueno` en el orden del dominio; si no hay, `RESPONDER`.

## 5. Cómo lo muestra la interfaz

[concept-map.tsx](../../components/smae/concept-map.tsx) recibe la lista `concepts` del contrato C1 y dibuja un elemento por concepto con la clase CSS `concept-link is-<linkClass>`; el concepto de la consulta actual añade `is-current`. Para un concepto `malo` con faltantes, muestra los prerrequisitos que faltan. Las etiquetas visibles están en `LINK_CLASS_LABELS` ([lib/ui/agents-view.ts](../../lib/ui/agents-view.ts), líneas 19-23).

| `linkClass` | Etiqueta | Color en [app/globals.css](../../app/globals.css) (líneas 884-900) |
|---|---|---|
| `bueno` | recomendado | azul (`#8fb4ff`) |
| `neutral` | ya estudiado | morado (`#c7a3f5`) |
| `malo` | aún no recomendado | gris oscuro (`#a3aaa5` sobre fondo `#0d0f0e`), como equivalente del negro de AHA en un tema oscuro |

Otros componentes de la misma carpeta: [agent-result.tsx](../../components/smae/agent-result.tsx), [agents-status-pill.tsx](../../components/smae/agents-status-pill.tsx), [mapek-trace.tsx](../../components/smae/mapek-trace.tsx) y [source-pills.tsx](../../components/smae/source-pills.tsx). Las pruebas de interfaz que fijan las tres clases están en [tests/agents-ui.test.mjs](../../tests/agents-ui.test.mjs) (líneas 151-153).

## 6. Cómo escribir un curso nuevo

El curso es un JSON con `curso` (texto obligatorio), `partes` (arreglo no vacío) y `conceptos` (arreglo no vacío). Se selecciona con `SMAE_DOMINIO` (ruta de archivo); sin ella se usa el curso de ejemplo del classpath.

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
| `genera` | no | Arreglo de ids existentes de texto no vacío. |
| `guia` | no | Texto con fragmentos `if/else/endif` balanceados y cuyas condiciones solo citan ids existentes. |

Recomendaciones para que el curso funcione:

- Deja al menos un concepto con `requiere` vacío: es la entrada del curso, y sin él todos los conceptos empiezan `malo`.
- Haz que cada concepto se genere a sí mismo (`"genera": ["su-id"]`), como en el curso de ejemplo. Sin eso, estudiarlo no lo vuelve conocido y los conceptos que lo requieren quedan `malo` para siempre.
- Usa `genera` para agrupar: un concepto puede volver conocidos otros (en el test, `b` genera `b` y `c`).
- Usa paréntesis cuando mezcles `and` y `or`, porque `and` liga más fuerte.
- Prefiere requisitos con ids positivos. Un `not x` se cumple al inicio, y sus conceptos no aparecen en `faltantes` porque la polaridad negada no se lista.

`ModeloDominio` valida todo al arrancar, y cualquier error impide iniciar los agentes ([ModeloDominio.desdeJson](../../agentes/src/main/java/Aha/ModeloDominio.java), líneas 72-140):

- JSON válido, objeto con `curso`, `partes` no vacío y `conceptos` no vacío.
- Ids de parte que coincidan con `^[a-z0-9-]{1,40}$`, sin duplicados, y partición exacta de los conceptos (ningún concepto sin parte, ninguno en dos partes y ningún id desconocido en una parte).
- Ids de concepto con formato válido y sin duplicados.
- `nombre` obligatorio, y `requiere` y `guia` de tipo texto.
- Sintaxis de `requiere` y de cada condición de fragmento.
- Todos los ids citados en `requiere`, en los fragmentos de `guia` y en `genera` existen en el dominio.

Cubre estos casos [ModeloDominioTest](../../agentes/src/test/java/Aha/ModeloDominioTest.java).

**Errores que `ModeloDominio` no detecta**, porque no hay ese código de validación en el archivo:

- Ciclos de requisitos (`a requiere b`, `b requiere a`): ambos quedan `malo` para siempre.
- Conceptos inalcanzables, por ejemplo uno que requiere un concepto que ningún otro genera ni tiene `requiere` vacío.
- Un concepto que se requiere a sí mismo.
- Un concepto cuyo `genera` no incluye su propio id, y los dependientes que lo necesitan.
- Expresiones insatisfacibles, como `a and not a`.

Si el curso cambia, conviene revisar a mano el grafo de `requiere` y `genera` y comprobar que desde un estudiante nuevo se puede llegar a cada concepto.

## Referencias

- Feature document: [odd/tasks/smae-student-support-agents.md](../../odd/tasks/smae-student-support-agents.md) (S4, S5, L4).
- Código AHA en [agentes/src/main/java/Aha/](../../agentes/src/main/java/Aha/): `AnalizadorExpresiones`, `Expresion`, `ClaseEnlace`, `ConceptoClasificado`, `ModeloDominio`, `Parte`, `Concepto`, `ModeloUsuario`, `MotorAdaptacion`, `PlantillaGuia`, `AlineacionBdis`, `ErrorDominio`.
- Comportamientos: [RegistrarEstudioServer.java](../../agentes/src/main/java/Comportamientos/RegistrarEstudioServer.java), [TutoriaServer.java](../../agentes/src/main/java/Comportamientos/TutoriaServer.java), [AtenderConsultaPerformer.java](../../agentes/src/main/java/Comportamientos/AtenderConsultaPerformer.java).
- Pruebas: [agentes/src/test/java/Aha/](../../agentes/src/test/java/Aha/).
- Interfaz: [components/smae/](../../components/smae/), [app/globals.css](../../app/globals.css), [lib/ui/agents-view.ts](../../lib/ui/agents-view.ts).
- Artículo: De Bra, P. y Calvi, L. (1998), "AHA! An open Adaptive Hypermedia Architecture", taller HT'98, <https://www.contrib.andrew.cmu.edu/~plb/HT98_workshop/DeBra.html>.

## Pendiente / no verificado

- La página del artículo no se volvió a consultar; la sintaxis original y las ausencias se toman de L4 del feature document.
- La traza malo, bueno, neutral y su variante con duda se verificaron leyendo `clasificar`, `registrarEstudio` y `decidirRegistro`, y las pruebas con conceptos genéricos. No se ejecutó una prueba con los ids exactos del curso de ejemplo.
- Los colores de la interfaz no se comprobaron en un navegador (pendiente del usuario según el feature document).
