# Limitaciones aceptadas y errores conocidos

Registro central de problemas del proyecto. Separa dos categorías:

- **Limitaciones aceptadas:** decisiones deliberadas del alcance actual. No se consideran errores prioritarios mientras el perfil de investigación siga siendo el mismo.
- **Errores conocidos:** comportamientos incorrectos, inseguros o engañosos que deben corregirse, aunque no bloqueen el flujo principal actual.

Cuando una limitación aceptada pase a formar parte del alcance soportado, debe retirarse de la primera sección y tratarse como requisito funcional. Cuando un error se corrija con su regresión, debe moverse a [Correcciones recientes](#correcciones-recientes-relacionadas).

**Alcance:** este registro cubre el gestor de SMAE (gestor web, documentos RAG/CAG y arranque con `comandos.fish`), la conexión de los agentes con el LLM y la progresión pedagógica que hoy aplican los agentes. Las reglas internas de los agentes se describen en [arquitectura/aha.md](arquitectura/aha.md) y [arquitectura/bdis-mapek.md](arquitectura/bdis-mapek.md).

## Limitaciones aceptadas

### Gestor y documentos

#### Cambio del modelo de embeddings con un índice existente

Cada documento guarda en D1 el proveedor, el modelo y la dimensión de embeddings con que se indexó (columnas `embedding_provider`, `embedding_model` y `embedding_dimension` de `documents`), y cada fragmento guarda su vector en `document_chunks`. El flujo actual presupone que el modelo de embeddings no cambia durante la vida del índice.

Cambiar `EMBEDDING_MODEL`, sus prefijos o el proveedor después de indexar deja los vectores antiguos en el índice:

- si la dimensión cambia, la similitud coseno no se calcula para esos fragmentos (`cosineSimilarity` en `lib/documents/retrieval.ts` devuelve `null`) y solo participan en el ranking léxico;
- si la dimensión coincide, se comparan vectores de modelos distintos y la similitud deja de tener sentido.

`./comandos.fish material` solo reindexa documentos guardados **sin** embeddings (`embeddingModel: null`), no los indexados con otro modelo.

**Práctica aceptada actualmente:** después de cambiar la configuración de embeddings, eliminar los PDF desde `/admin/estudiantes` («Contenidos del curso») y volver a cargarlos con `./comandos.fish material`. Una política automática de reindexado o invalidación queda fuera de la prioridad inmediata.

#### Proveedores generativos: solo vLLM y Ollama

`LLM_PROVIDER` solo acepta `vllm` u `ollama`; con otro valor, `getLlmConfig` (`lib/llm/config.ts`) lanza un error de configuración. El gestor conserva un proveedor para Ollama y una abstracción OpenAI-compatible, pero las pruebas, CAG con prefix caching y la operación normal se priorizan para vLLM. No se considera prioridad inmediata garantizar equivalencia funcional completa entre vLLM y otros engines.

Los agentes dependen además de rasgos propios de vLLM. `LlmClient` (`agentes/src/main/java/Agentes/LlmClient.java`) siempre llama a `LLM_BASE_URL` + `/v1/chat/completions`, no envía cabecera `Authorization` y añade `chat_template_kwargs` (`enable_thinking: false`), un campo de la plantilla de chat de vLLM y Qwen3.5. Para usar un proveedor alojado y propietario haría falta, como mínimo:

- soporte de clave de API en `LlmClient`;
- una ruta de chat configurable;
- dejar de enviar `chat_template_kwargs` a proveedores que no lo admiten.

#### Configuración específica del equipo de investigación y variantes en macOS (`vllm-metal`)

`docker-compose.yml` contiene parámetros deliberadamente ajustados al entorno de investigación en Linux (NVIDIA CUDA), incluyendo límites de VRAM, CPU (`cpuset`) y runtime NVIDIA.

En macOS (Apple Silicon), la generación utiliza `vllm-metal` (backend MLX) en lugar de Docker con CUDA, con las siguientes consideraciones operativas y limitaciones conocidas del ecosistema `vllm-metal`:

- El checkpoint `compressed-tensors` usado en Linux (`RedHatAI/Qwen3.5-4B-quantized.w4a16`) no está documentado para `vllm-metal`, por lo que el despliegue en macOS utiliza conversiones en formato MLX (`mlx-community/Qwen3.5-9B-MLX-4bit` por defecto o `mlx-community/Qwen3.5-4B-MLX-4bit`).
- Partes de `vllm-metal` siguen marcadas como experimentales (entre ellas *prefix caching*, soporte multimodal y *pooling* para embeddings). Por ello, `./comandos.fish vllm` exporta `VLLM_METAL_MULTIMODAL_MODE=text-only` por defecto en macOS (salvo que el usuario ya la haya definido), los embeddings continúan servidos por Ollama nativo (`qwen3-embedding:4b`) y el rendimiento de CAG con caché de prefijos en macOS depende del estado de esa funcionalidad en `vllm-metal`.
- `brew services` rechaza ejecutarse dentro de `tmux` en macOS, por lo que `comandos.fish` inicia y detiene `ollama serve` por su cuenta mediante `.smae/ollama.pid` para operar dentro de `tmux` por SSH; si Ollama ya estaba activo fuera de SMAE (por ejemplo, iniciado fuera de `tmux` con `brew services start ollama`), el script lo reutiliza y `stop` / `down` lo dejan en ejecución.

La generalización y optimización para otro hardware se pospone hasta que la arquitectura funcional esté estabilizada.

Como primer paso, el modo eager y los límites de lote se pueden sobrescribir por variables de entorno, y el README documenta un perfil sugerido para GPUs de 8 GB sin cambiar los valores por defecto.

#### La VRAM limita las generaciones simultáneas

vLLM atiende una sola secuencia a la vez (`--max-num-seqs 1`) porque varias generaciones simultáneas compiten por la VRAM de una GPU de portátil. Un diseño multiagente debe ejecutar a sus especialistas en serie sobre un único modelo base. Por la misma razón, `./comandos.fish material --gpu` detiene vLLM mientras calcula embeddings en la GPU: durante esa carga el chat no está disponible.

#### Persistencia local de un solo proceso

Documentos, fragmentos con sus vectores, estudiantes, sesiones, estrategia RAG/CAG e historial de chat persisten en la base D1 local del servidor de desarrollo (`.wrangler/state`). Siguen en memoria y se pierden al reiniciar el gestor:

- la caché de contexto CAG;
- los contadores de intentos fallidos de ingreso por RUT y por IP;
- la caché del dominio del curso (60 segundos).

Si el binding `DB` no está disponible, todo el almacenamiento usa el adaptador en memoria y un reinicio borra el índice. Este esquema se acepta para el prototipo local, pero no sería apropiado para múltiples réplicas ni para una biblioteca documental compartida.

#### Presupuesto de contexto basado en caracteres

RAG y CAG limitan actualmente el contexto mediante cantidad de caracteres y no mediante tokens del tokenizer real.

Se acepta como aproximación para el perfil actual. Debe reemplazarse por presupuesto de tokens antes de realizar pruebas de contexto extensas o comparar modelos con tokenizadores muy distintos.

#### Historial conversacional después de cambiar documentos

Las respuestas anteriores permanecen en el historial aunque se hayan obtenido con un PDF que después se elimina, o con otra estrategia (`rag` o `cag`). El chat del estudiante envía a los agentes los últimos 6 mensajes de su historial, y `/api/chat` acepta un historial propio.

Por ahora se considera un comportamiento conversacional aceptado: el modelo puede recordar información que ya apareció explícitamente en la conversación. Los documentos cargados controlan el **nuevo contexto recuperado**, no borran el contenido textual de turnos anteriores. El estudiante puede empezar de cero con **Nueva conversación**.

Si en el futuro se necesita aislamiento estricto por corpus, deberá versionarse el contexto de la conversación o reiniciarse el historial al cambiar los documentos.

### Progresión pedagógica

#### Un tema pasa a «conocido» al preguntar por él

El modelo del estudiante solo cambia cuando el estudiante pregunta. Si la pregunta trata un concepto disponible (clase `bueno` o `neutral`), `modelo-estudiante` registra `REGISTRAR_ESTUDIO` y marca como conocidos los conceptos de su `genera` (`AlineacionBdis.decidirRegistro`); en el dominio actual, cada concepto se incluye a sí mismo en `genera`. Si el concepto está bloqueado (`malo`), solo se registra como duda (`REGISTRAR_DUDA`).

No hay ejercicios, evaluaciones ni otra confirmación de comprensión: una sola pregunta sobre un tema disponible basta para que cuente como visto y desbloquee los temas que lo requieren. Se acepta para el prototipo actual.

- Regla y modelo de usuario: [arquitectura/aha.md](arquitectura/aha.md).
- Propuesta abierta, **no implementada**, para avanzar por unidades: [ideas/chat-por-modulo.md](ideas/chat-por-modulo.md).

## Errores conocidos pendientes

No hay errores conocidos pendientes en el gestor.

## Correcciones recientes relacionadas

Los siguientes problemas ya no se consideran errores conocidos porque cuentan con corrección y, salvo que se indique, con regresión.

### Corregidos el 2026-12-11

- **Carga de PDF de más de 1 MB:** vinext aplica `experimental.serverActions.bodySizeLimit` a todo POST multipart sin id de acción, y su valor por defecto de 1 MB devolvía `413` en `POST /api/admin/documents`. `next.config.ts` lo fija en `"12mb"`. Sin prueba automatizada.
- **Embeddings perdidos en PDF largos:** `EMBEDDING_TIMEOUT_MS` se aplica a cada lote de `EMBEDDING_BATCH_SIZE` fragmentos (`embedTexts`) y no al documento completo (`tests/documents-embedding-timeout.test.mjs`).
- **Reindexado de PDF sin embeddings:** `GET /api/admin/documents` informa `embeddingsEnabled` y el `embeddingModel` de cada documento, y `./comandos.fish material` vuelve a subir los documentos con `embeddingModel: null` (`tests/course-material-loader.test.mjs`).

### Corregidos el 2026-11-05

- **GW-01:** `HOST` y `PORT` de `.env.local` llegan al servidor de desarrollo de Vite (`loadEnv`); las variables del proceso siguen teniendo prioridad.
- **GW-02:** `/api/health` informa la disponibilidad real de los embeddings sin cambiar su código de estado; la UI distingue *habilitados*, *disponibles* y *no disponibles*.
- **GW-03:** con RAG o CAG y ningún documento seleccionado, la UI pedía seleccionar al menos uno. Esa interfaz de selección ya no existe: `/admin` prueba el modelo con `mode: "none"` y la estrategia del curso se elige en `/admin/estudiantes`.

### Anteriores

- una selección explícita `documentIds: []` ya no utiliza todos los documentos por accidente;
- RAG solo publica fuentes cuyos chunks realmente entraron al contexto;
- RAG sin candidatos ya no afirma en el `system` prompt que se recuperaron fragmentos relevantes;
- la API evita procesar un nuevo PDF cuando el workspace ya alcanzó el límite de documentos;
- `./comandos.fish vllm` reescribe `LLM_MODEL` en `.env.local` sin dejarlo legible por otros usuarios: conserva el modo del archivo existente, crea uno nuevo con 0600 (`umask 077`) y, si es un symlink, reescribe su destino.
