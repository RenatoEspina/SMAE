# Idea: un chat por módulo

> **Estado:** idea en evaluación, **no implementada**.
> **Registrada:** 2026-12-11.
> **Origen:** propuesta del responsable del proyecto, a partir de las dudas sobre cómo se avanza entre unidades.

## Problema actual

Hoy el estudiante usa **un solo chat** para todo el curso. El panel derecho ("Tu progreso") solo muestra los temas, agrupados por unidad, con su estado: Recomendado, Estudiado o Bloqueado. Las unidades no se pueden abrir.

- **Avance.** Se avanza tema por tema. Un tema pasa a "conocido" cuando el estudiante pregunta por él mientras está disponible (regla AHA! clásica), y eso desbloquea los temas que lo tienen como prerrequisito.
- **No mide comprensión.** Preguntar no demuestra saber, así que el bloqueo agrega fricción sin medir nada.
- **Choca con el calendario.** Un estudiante que llega a SMAE en la semana 8 encuentra bloqueados temas que ya vio en clases.
- **Identificación ambigua.** El tutor debe identificar el tema entre los 22 conceptos del curso. Las preguntas ambiguas pueden asociarse a un tema de otra unidad.

## Propuesta

Cada unidad del panel derecho se vuelve **clicable** y abre **su propio chat**:

1. **Entrar a una unidad.** El estudiante hace clic en "Unidad 3: Relaciones" y entra a una conversación dedicada a esa unidad, con su propio historial.
2. **Agentes acotados a la unidad.**
   - El **tutor** identifica el tema solo entre los conceptos de esa unidad. Hay menos ambigüedad y menos llamadas al LLM.
   - La recuperación RAG usa solo los PDF de esa unidad (`partId`). Esto ya existe: hoy depende de que el tema se identifique bien.
   - El **orientador** recomienda el siguiente tema dentro de la unidad.
   - El prompt del tutor puede incluir el contexto de la unidad, como su objetivo y sus temas, para respuestas más específicas.
3. **Panel derecho.** Muestra los temas de la unidad actual y un botón para volver a la lista de unidades.

## Encaje con la arquitectura actual

- **Ya existe:**
  - las partes (`partes[]`) del dominio `programacion-avanzada-ici2241.json`;
  - los PDF cargados por unidad (`material-curso/unidad-N/`, `./comandos.fish material`);
  - el RAG filtrado por `partId` (`app/api/rag/search/route.ts`).
- **Habría que agregar:**
  - el historial de conversación por **estudiante y unidad**, no solo por estudiante;
  - el `partId` en la consulta del estudiante (`/api/student/consulta`), para que el tutor restrinja la identificación;
  - las rutas o la vista de chat por unidad en la interfaz.

## Preguntas abiertas

- **Preguntas de otra unidad.** Si el estudiante pregunta algo de otra unidad dentro de un chat de unidad, ¿se responde con aviso o se sugiere cambiar de chat?
- **Cómo se habilitan las unidades.** Alternativas discutidas el 2026-12-11:
  - **Desbloqueo desde admin.** El profesor abre unidades para todo el curso según la planificación semanal. Dentro de una unidad abierta, todo queda accesible y los prerrequisitos AHA! pasan a ser recomendaciones.
  - **Todo abierto.** Sin bloqueos; AHA! solo anota los temas como recomendados o no recomendados, como la anotación de enlaces clásica de AHA!.
  - **Mini-test por unidad.**
    - "Conocido" se gana respondiendo 3 a 5 preguntas de corrección automática (alternativas o "¿qué imprime este código?"), elegidas según las dudas registradas del estudiante.
    - Conviene generarlas de antemano a partir de los PDF y que el profesor las revise, porque un modelo de 4B no corrige bien respuestas abiertas.
- **"Nueva conversación".** ¿Reinicia solo el chat de la unidad o también el progreso?
