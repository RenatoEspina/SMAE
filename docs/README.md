# Documentación de SMAE

SMAE (Sistema Multi-Agente de apoyo Estudiantil) es un gestor de vLLM con RAG y tres agentes JADE de apoyo estudiantil. Los agentes se basan en la arquitectura BDIS + MAPE-K de Parte 5 y en AHA! (De Bra y Calvi). Este índice indica qué documento leer según lo que necesites.

## Por dónde empezar

| Si necesitas… | Lee |
|---|---|
| Levantar todo y usarlo | [README principal](../README.md), luego [Operación](operacion.md) |
| Entender cómo encajan las piezas | [Arquitectura del sistema](arquitectura/sistema.md) |
| Entender la adaptación al estudiante | [Arquitectura AHA](arquitectura/aha.md) |
| Entender cómo razona cada agente | [BDIS y MAPE-K](arquitectura/bdis-mapek.md) |
| Entender las tres interfaces web (chat, `/admin`, `/admin/estudiantes`) | [Interfaces gráficas](interfaz.md) |
| Modificar el gestor (Next.js) | [Dominios del gestor](dominios/gestor.md) |
| Modificar los agentes (Java/JADE) | [Dominios de los agentes](dominios/agentes.md) y [agentes/README.md](../agentes/README.md) |

## Arquitecturas

- [arquitectura/sistema.md](arquitectura/sistema.md): componentes, puertos y despliegue. También cubre los contratos HTTP C1, C2 y C3, la secuencia de una consulta, la concurrencia, los tiempos de espera y el comportamiento ante fallas.
- [arquitectura/aha.md](arquitectura/aha.md): el modelo AHA! (modelo de dominio, modelo de usuario y adaptación), cómo SMAE lo asigna a los tres agentes y en qué se aparta del artículo original.
- [arquitectura/bdis-mapek.md](arquitectura/bdis-mapek.md): el ciclo MAPE-K con LLM, la base de conocimiento BDIS, el formato de las creencias, las skills y la "Alineación BDIS".

## Dominios del código

- [dominios/gestor.md](dominios/gestor.md): los módulos del gestor (`lib/documents`, `lib/embeddings`, `lib/llm`, `lib/agents`, `lib/http`, rutas `app/api/*`, interfaz y pruebas).
- [dominios/agentes.md](dominios/agentes.md): los paquetes `Aha`, `Agentes` y `Comportamientos`, la clase `Entorno`, el formato del curso en JSON, las pruebas y cómo extender el sistema.

## Interfaces

- [interfaz.md](interfaz.md): las tres interfaces web (chat del estudiante con sesión por RUT, administración del modelo y los agentes, y administración de estudiantes y documentos), las rutas HTTP que usa cada una y la paleta blanca y azul.

## Operación

- [operacion.md](operacion.md): requisitos, arranque y detención, referencia de `comandos.fish`, variables de entorno, puertos, monitoreo, solución de problemas, pruebas y CI.

## Otros documentos

- [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md): limitaciones conocidas del gestor.
- [SCALING_MULTI_AGENT.md](SCALING_MULTI_AGENT.md): propuesta para escalar a más agentes.
- [Historial de la implementación](../odd/tasks/smae-student-support-agents.md): requisitos (S1–S7), contrato y bitácora de decisiones.
- [Historial de las tres interfaces y las sesiones por RUT](../odd/tasks/smae-guis-rut-sessions.md): requisitos (S1–S7), decisiones y evidencia.

## Glosario

| Término | Significado |
|---|---|
| `orientador` | Agente motor de adaptación (AHA): clasifica conceptos y recomienda el siguiente paso. |
| `modelo-estudiante` | Agente modelo de usuario (AHA): guarda qué conceptos conoce y cuáles ya estudió cada estudiante. |
| `tutor` | Agente modelo de dominio (AHA) con RAG: identifica el concepto y responde. |
| bueno / neutral / malo | Clases de enlace de AHA: recomendado, ya estudiado, o con prerrequisitos pendientes. |
| `requiere` / `genera` / `guia` | Campos de cada concepto del curso: prerrequisitos, conceptos que pasan a conocidos y guía con fragmentos condicionales. |
| BDIS | Beliefs, Desires, Intentions, Skills: la base de conocimiento de cada agente. |
| MAPE-K | Monitor, Analyze, Plan, Execute sobre una base de conocimiento (Knowledge). |
| Alineación BDIS | Validación determinista del plan del LLM, con regla de respaldo si el plan no es válido. |
| C1 / C2 / C3 | Contratos HTTP: gateway de agentes, búsqueda RAG del gestor y proxy de consultas del gestor. |
