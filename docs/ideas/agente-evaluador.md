# Idea: agente evaluador de avance por unidad y por umbral

> **Estado:** **Propuesta, no implementada**.
> **Registrada:** 2026-12-21.
> **Origen:** petición del responsable del proyecto: un agente que evalúe el avance por módulo y el avance por umbral (un tema crítico).
> **Relacionado:** el bloqueo estricto de los temas `malo` se está implementando en la tarea T1 de [`odd/tasks/smae-strict-blocking.md`](../../odd/tasks/smae-strict-blocking.md). Este documento solo propone el agente nuevo.

## Propósito

Hoy el panel "Tu progreso" muestra el estado de cada tema (Recomendado, Estudiado, Bloqueado), pero no dice cuánto ha avanzado el estudiante en cada unidad ni si ya domina lo imprescindible para seguir.

Se propone un cuarto agente JADE, `evaluador` (tipo DF `evaluacion`), que calcula:

- el **avance por unidad**: qué porcentaje de los conceptos de la unidad ha estudiado el estudiante;
- el **avance por umbral**: si el estudiante alcanzó el mínimo de la unidad, que exige además haber estudiado sus **conceptos críticos**.

El agente es **determinista**: no usa LLM ni RAG. Solo lee el modelo del estudiante y el dominio del curso.

## Cómo encaja en la arquitectura

- **Registro.** Se agrega a `Entorno.AGENTES` (`agentes/src/main/java/Entorno.java:62-65`), de modo que `/health` pase a informar 4/4, y a `DEFAULT_AGENTS` en `components/admin/status-cards.tsx:30-34`.
- **Descubrimiento.** Se registra en el DF con el tipo `evaluacion` y el comportamiento `EvaluarAvanceServer`. El orientador lo encuentra por el DF, igual que al tutor y al modelo-estudiante.
- **Paso nuevo en el orientador.** `AtenderConsultaPerformer` lo invoca después de registrar el estudio (el paso 6 actual, un `INFORM` con el modelo actualizado) y antes de la recomendación MAPE-K.
- **Contrato C1.** La respuesta de la consulta gana un campo opcional `evaluation`.
- **Ruta nueva en la pasarela.** `GET /estudiantes/{id}/evaluacion`.
- **Interfaz.** El panel "Tu progreso" del estudiante muestra, por unidad, una barra de avance, un estado y los conceptos críticos pendientes.

## Diagrama de mensajes

Los números siguen el orden del protocolo ACL. Los mensajes 7 y 8 y el nodo `evaluador` son nuevos; el resto ya existe. En el mensaje 4, cuando el concepto está bloqueado, el tutor responde con una redirección fija, sin LLM ni RAG.

```mermaid
flowchart LR
    ENT["Entorno<br/>despachador FIFO"]
    O2A["O2A putO2AObject<br/>Consulta: studentId, question,<br/>workspaceId, documentIds, history<br/>o Consulta.reinicio"]
    C1["CompletableFuture<br/>JSON de respuesta C1<br/>(nuevo: evaluation)"]

    subgraph PlataformaJADE["Plataforma JADE"]
        ORI["orientador<br/>tipo adaptacion<br/>AtenderConsultaPerformer"]
        M1["1. QUERY_REF<br/>consultation, studentId"]
        M2["2. INFORM<br/>studentId, known, visited,<br/>log, trace"]
        M3["3. REQUEST<br/>consultation, studentId, question,<br/>workspaceId, documentIds,<br/>known, visited, history"]
        M4["4. INFORM<br/>answer, conceptId, sources,<br/>ragUsed, trace<br/>(nuevo: si el concepto es malo,<br/>redirección sin LLM ni RAG)"]
        M5["5. INFORM<br/>consultation, studentId,<br/>conceptId, linkClass"]
        M6["6. INFORM<br/>modelo actualizado,<br/>registro, trace"]
        M7["7. REQUEST (nuevo)<br/>consultation, studentId, known"]
        M8["8. INFORM (nuevo)<br/>units[]: progress, state,<br/>criticalPending; courseThreshold"]
        R1["REQUEST de reinicio<br/>action REINICIAR_MODELO,<br/>studentId"]
        R2["INFORM studentId, reset<br/>true"]
        TUT["tutor<br/>tipo dominio<br/>TutoriaServer"]
        MOD["modelo-estudiante<br/>tipo modelo-usuario<br/>InformarModeloServer<br/>RegistrarEstudioServer"]
        EVA["evaluador<br/>tipo evaluacion<br/>EvaluarAvanceServer"]
    end

    DF[("DF<br/>SMAE-apoyo-estudiantil")]

    ENT --- O2A --> ORI
    ENT ~~~ C1
    C1 --- ORI
    C1 --> ENT
    ORI --- M1 --> MOD
    ORI ~~~ M2
    M2 --- MOD
    M2 --> ORI
    ORI --- M3 --> TUT
    ORI ~~~ M4
    M4 --- TUT
    M4 --> ORI
    ORI --- M5 --> MOD
    ORI ~~~ M6
    M6 --- MOD
    M6 --> ORI
    ORI --- M7 --> EVA
    ORI ~~~ M8
    M8 --- EVA
    M8 --> ORI
    ORI --- R1 --> MOD
    ORI ~~~ R2
    R2 --- MOD
    R2 --> ORI

    ORI -.->|"busca agentes"| DF
    TUT -.->|"se registra"| DF
    MOD -.->|"se registra"| DF
    EVA -.->|"se registra"| DF

    classDef msg fill:#d3d3d3,stroke:none,color:#000
    class O2A,C1,M1,M2,M3,M4,M5,M6,M7,M8,R1,R2 msg
    style PlataformaJADE fill:#fdf2fc,stroke:#d8a8e0
```

Versión en imagen: [agente-evaluador-diagrama.png](agente-evaluador-diagrama.png).

## Umbrales propuestos

Los valores son una propuesta inicial y se pueden ajustar con el profesor.

**Avance de unidad** = conceptos estudiados de la unidad / conceptos de la unidad.

**Estados de una unidad:**

| Estado | Condición |
|---|---|
| Sin iniciar | 0 % de avance. |
| En curso | Más de 0 % de avance. |
| Umbral alcanzado | Al menos 60 % de avance (redondeado hacia arriba) **y** todos los conceptos críticos de la unidad estudiados. |
| Completada | 100 % de avance. |

**Avance por umbral del curso** = unidades con el umbral alcanzado / 6.

El 60 % es configurable con la variable `SMAE_UMBRAL_UNIDAD` (valor predeterminado: `60`).

### Conceptos críticos

Se marcan con un campo nuevo `critico: true` en `agentes/src/main/resources/dominio/programacion-avanzada-ici2241.json`. Los conteos se verificaron contra ese archivo.

| Unidad | Conceptos | Mínimo al 60 % (hacia arriba) | Conceptos críticos |
|---|---|---|---|
| U1 | 1 | 1 | `plataforma-java-compilacion` |
| U2 | 7 | 5 | `clases-atributos-visibilidad`, `constructores-metodos-this` |
| U3 | 5 | 3 | `herencia-super`, `clases-abstractas-interfaces` |
| U4 | 1 | 1 | `swing-ventanas-eventos` |
| U5 | 3 | 2 | `niveles-encapsulamiento` |
| U6 | 5 | 3 | `grasp-basicos`, `patron-mvc` |

## Alcance de esta fase

- **El umbral solo informa.** El bloqueo sigue siendo por concepto, mediante `requiere`. Una fase 2 podría usar el umbral para habilitar la unidad siguiente.
- **Límite conocido.** "Estudiado" significa hoy "preguntó por el tema mientras estaba disponible". No mide comprensión. Una verificación de comprensión (ejercicios con corrección automática) sería una fase posterior; ver [un chat por módulo](chat-por-modulo.md), que discute los mini-tests por unidad.

## Preguntas abiertas

- **Críticos.** ¿El profesor confirma la lista de conceptos críticos de cada unidad?
- **Umbral.** ¿Basta el 60 % para todas las unidades, o conviene un valor distinto por unidad?
- **Fase 2.** ¿El umbral alcanzado debe habilitar la unidad siguiente o seguir siendo solo informativo?
