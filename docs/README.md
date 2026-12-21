# Documentación de SMAE

SMAE (Sistema Multi-Agente de apoyo Estudiantil) es un gestor de vLLM con RAG y tres agentes JADE de apoyo estudiantil. Los agentes se basan en la arquitectura BDIS + MAPE-K de Parte 5 y en AHA! (De Bra y Calvi). El curso por defecto es ICI 2241 Programación Avanzada. Este índice indica qué documento leer según lo que necesites.

## Por dónde empezar

| Si necesitas… | Lee |
|---|---|
| Levantar todo y usarlo | [README principal](../README.md), luego [Operación](operacion.md) |
| Saber qué tecnologías y versiones usa el proyecto | [Tecnologías utilizadas](arquitectura/stack.md) |
| Entender las estrategias (RAG, CAG, AHA!, tiempos de espera, seguridad) | [Estrategias del sistema](arquitectura/estrategias.md) |
| Entender cómo encajan las piezas | [Arquitectura del sistema](arquitectura/sistema.md) |
| Ver cómo se comunican los módulos y los agentes, y qué datos intercambian | [Diagramas de comunicación](arquitectura/diagramas.md) |
| Ejecutar SMAE en macOS (Apple Silicon por SSH) | [Rama `feat/smae-macos-ollama`](ramas/feat-smae-macos-ollama.md), luego [Operación, sección 10](operacion.md#10-operación-en-macos-apple-silicon-por-ssh) |
| Entender la adaptación al estudiante | [Arquitectura AHA](arquitectura/aha.md) |
| Entender cómo razona cada agente | [BDIS y MAPE-K](arquitectura/bdis-mapek.md) |
| Entender las tres interfaces web (chat, `/admin`, `/admin/estudiantes`) | [Interfaces gráficas](interfaz.md) |
| Modificar el gestor (Next.js) | [Dominios del gestor](dominios/gestor.md) |
| Modificar los agentes (Java/JADE) | [Dominios de los agentes](dominios/agentes.md) y [agentes/README.md](../agentes/README.md) |

## Arquitecturas

- [arquitectura/sistema.md](arquitectura/sistema.md): componentes, puertos y despliegue. También cubre los contratos HTTP C1, C2 y C3, la secuencia de una consulta, la concurrencia, los tiempos de espera y el comportamiento ante fallas.
- [arquitectura/diagramas.md](arquitectura/diagramas.md): 14 diagramas de comunicación: procesos y puertos, despliegue en Linux y macOS, mapa de módulos, mensajes ACL entre los agentes con su contenido, MAPE-K dentro de un agente, y los flujos de consulta, sesión, progreso, carga de material, RAG, administración y salud, con dónde vive cada dato.
- [arquitectura/stack.md](arquitectura/stack.md): cada tecnología con su versión, dónde se configura y por qué se eligió. Incluye el hardware, los parámetros de vLLM y mediciones de referencia.
- [arquitectura/estrategias.md](arquitectura/estrategias.md): resumen de cada estrategia (RAG híbrido con RRF, CAG, identificación del concepto, regla AHA de registro, "Alineación BDIS", defensas contra inyección, tiempos de espera, embeddings, material por unidad y seguridad) con enlaces al código.
- [arquitectura/aha.md](arquitectura/aha.md): el modelo AHA! (modelo de dominio, modelo de usuario y adaptación), cómo SMAE lo asigna a los tres agentes y en qué se aparta del artículo original.
- [arquitectura/bdis-mapek.md](arquitectura/bdis-mapek.md): el ciclo MAPE-K con LLM, la base de conocimiento BDIS, el formato de las creencias, las skills y la "Alineación BDIS".

## Dominios del código

- [dominios/gestor.md](dominios/gestor.md): los módulos del gestor (`lib/documents`, `lib/embeddings`, `lib/llm`, `lib/agents`, `lib/http`, rutas `app/api/*`, interfaz y pruebas).
- [dominios/agentes.md](dominios/agentes.md): los paquetes `Aha`, `Agentes` y `Comportamientos`, la clase `Entorno`, el formato del curso en JSON, las pruebas y cómo extender el sistema.

## Interfaces

- [interfaz.md](interfaz.md): las tres interfaces web (chat del estudiante con sesión por RUT, administración del modelo y los agentes, y administración de estudiantes y documentos), las rutas HTTP que usa cada una y la paleta blanca y azul.

## Operación

- [operacion.md](operacion.md): requisitos, arranque y detención, referencia de `comandos.fish`, variables de entorno, puertos, monitoreo, solución de problemas, carga del material del curso, pruebas y CI.

## Ramas

- [ramas/feat-smae-macos-ollama.md](ramas/feat-smae-macos-ollama.md): la rama que ejecuta SMAE de forma nativa en macOS con `vllm-metal` y Ollama; qué cambia frente a Linux, commits, diseño del modo Darwin de `comandos.fish`, pruebas y pendientes.

## Ideas en evaluación

Propuestas registradas que **no están implementadas**:

- [ideas/chat-por-modulo.md](ideas/chat-por-modulo.md): un chat por unidad del curso, con el tutor y el RAG acotados a esa unidad, y alternativas a la forma actual de desbloquear temas.

## Otros documentos

- [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md): limitaciones conocidas del gestor.
- [SCALING_MULTI_AGENT.md](SCALING_MULTI_AGENT.md): propuesta para escalar a más agentes.

### Historial de las funcionalidades

- [Implementación de los agentes](../odd/tasks/smae-student-support-agents.md): requisitos (S1–S7), contrato y bitácora de decisiones.
- [Las tres interfaces y las sesiones por RUT](../odd/tasks/smae-guis-rut-sessions.md): requisitos (S1–S7), decisiones y evidencia.
- [Persistencia, inicio de sesión y chat](../odd/tasks/smae-persistence-login-chat.md): persistencia en D1, inicio de sesión por RUT más seguro, chat con historial y menos llamadas al LLM por consulta.
- [Dominio del curso ICI 2241](../odd/tasks/smae-ici2241-domain.md): el curso real con sus seis unidades y 22 conceptos.
- [Actualización de la documentación](../odd/tasks/smae-docs-refresh.md): revisión completa de los documentos contra el código.
- [SMAE en macOS](../odd/tasks/smae-macos-port.md): modo Darwin de `comandos.fish` con `vllm-metal` y Ollama nativo, operado por SSH.

## Glosario

| Término | Significado |
|---|---|
| `orientador` | Agente motor de adaptación (AHA): clasifica conceptos y recomienda el siguiente paso. |
| `modelo-estudiante` | Agente modelo de usuario (AHA): guarda qué conceptos conoce y cuáles visitó cada estudiante. |
| `tutor` | Agente modelo de dominio (AHA) con RAG: identifica el concepto y responde. |
| bueno / neutral / malo | Clases de enlace de AHA: recomendado, ya estudiado, o con prerrequisitos pendientes. La interfaz las muestra como Recomendado, Estudiado y Bloqueado. |
| conocido / visitado | Los dos conjuntos del modelo del estudiante. Un concepto es **conocido** cuando lo agregó el `genera` de un concepto estudiado, y **visitado** cuando el estudiante ya preguntó por él. |
| `requiere` / `genera` / `guia` | Campos de cada concepto del curso: prerrequisitos, conceptos que pasan a conocidos y guía con fragmentos condicionales. |
| Regla AHA de registro | Regla determinista, sin LLM: preguntar por un concepto `bueno` o `neutral` registra un estudio y aplica `genera`; uno `malo` solo se registra como duda. |
| Parte (`partId`) | Unidad del curso (`unidad-1` … `unidad-6`). Cada concepto y cada PDF pertenecen a una parte. |
| RAG | Retrieval-Augmented Generation: se recuperan los fragmentos de PDF más relevantes para cada pregunta y se agregan al prompt. |
| RRF | Reciprocal Rank Fusion: combina el ranking léxico y el semántico del RAG según la posición de cada fragmento en ambos. |
| CAG | Cache-Augmented Generation: se carga un contexto documental estable, sin depender de la pregunta, para que vLLM reutilice su prefijo. |
| BDIS | Beliefs, Desires, Intentions, Skills: la base de conocimiento de cada agente. |
| MAPE-K | Monitor, Analyze, Plan, Execute sobre una base de conocimiento (Knowledge). |
| Alineación BDIS | Validación determinista del plan del LLM, con regla de respaldo si el plan no es válido. |
| C1 / C2 / C3 | Contratos HTTP: gateway de agentes, búsqueda RAG del gestor y proxy de consultas del gestor. |
