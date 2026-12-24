# Limitaciones aceptadas y errores conocidos

Registro central de problemas del proyecto. Separa dos categorías:

- **Limitaciones aceptadas:** decisiones deliberadas del alcance actual. No se consideran errores prioritarios mientras el perfil de investigación siga siendo el mismo.
- **Errores conocidos:** comportamientos incorrectos, inseguros o engañosos que deben corregirse, aunque no bloqueen el flujo principal actual.

Cuando una limitación aceptada pase a formar parte del alcance soportado, debe retirarse de la primera sección y tratarse como requisito funcional. Cuando un error se corrija con su regresión, debe moverse a [Correcciones recientes](#correcciones-recientes-relacionadas).

**Alcance:** este registro cubre el gestor de SMAE: gateway web, documentos RAG/CAG y arranque con `comandos.fish`.

## Limitaciones aceptadas

### Gateway y documentos

#### Cambio del modelo de embeddings con un índice existente

Los documentos mantienen sus vectores en memoria junto con metadatos del proveedor, modelo y dimensión usados al indexarlos. El flujo actual presupone que el modelo de embeddings no cambia durante la vida del índice.

Cambiar `EMBEDDING_MODEL`, sus prefijos o el proveedor después de haber indexado documentos puede dejar vectores antiguos en memoria.

**Práctica aceptada actualmente:** reiniciar el gateway y volver a cargar los PDF después de cambiar la configuración de embeddings. Una política automática de reindexado o invalidación queda fuera de la prioridad inmediata.

#### Engines generativos alternativos

El gateway conserva un proveedor para Ollama y una abstracción OpenAI-compatible, pero las pruebas, CAG con prefix caching y la operación normal se priorizan para vLLM.

No se considera prioridad inmediata garantizar equivalencia funcional completa entre vLLM y otros engines.

#### Configuración específica del equipo de investigación

`docker-compose.yml` contiene parámetros deliberadamente ajustados al entorno de investigación, incluyendo límites de VRAM, CPU y runtime NVIDIA.

La generalización y optimización para hardware distinto se pospone hasta que la arquitectura funcional esté estabilizada.

Como primer paso, el modo eager y los límites de lote se pueden sobrescribir por variables de entorno, y el README documenta un perfil sugerido para GPUs de 8 GB sin cambiar los valores por defecto.

#### La VRAM limita las generaciones simultáneas

vLLM atiende una sola secuencia a la vez (`--max-num-seqs 1`) porque varias generaciones simultáneas compiten por la VRAM de una GPU de portátil. Un diseño multiagente debe ejecutar a sus especialistas en serie sobre un único modelo base.

#### Persistencia documental

Los PDF, chunks, embeddings y cachés RAG/CAG viven actualmente en memoria. Reiniciar el gateway elimina el índice.

Este comportamiento se acepta para el MVP local, aunque no sería apropiado para múltiples réplicas, serverless o una biblioteca documental persistente.

#### Presupuesto de contexto basado en caracteres

RAG y CAG limitan actualmente el contexto mediante cantidad de caracteres y no mediante tokens del tokenizer real.

Se acepta como aproximación para el perfil actual. Debe reemplazarse por presupuesto de tokens antes de realizar pruebas de contexto extensas o comparar modelos con tokenizadores muy distintos.

#### Historial conversacional después de cambiar documentos

Las respuestas anteriores permanecen en el historial aunque hayan sido obtenidas con ayuda de un PDF que posteriormente se desmarque o aunque el modo cambie a `none`.

Por ahora se considera un comportamiento conversacional aceptado: el modelo puede recordar información que ya apareció explícitamente en la conversación. La selección documental controla el **nuevo contexto recuperado**, no borra el contenido textual de turnos anteriores.

Si en el futuro se necesita aislamiento estricto por corpus, deberá versionarse el contexto de la conversación o reiniciarse el historial al cambiar de selección documental.

## Errores conocidos pendientes

No hay errores conocidos pendientes en el gestor.

## Correcciones recientes relacionadas

Los siguientes problemas ya no se consideran errores conocidos porque cuentan con corrección y regresión.

### Corregidos el 2026-11-05

- **GW-01:** `HOST` y `PORT` de `.env.local` llegan al servidor de desarrollo de Vite (`loadEnv`); las variables del proceso siguen teniendo prioridad.
- **GW-02:** `/api/health` informa la disponibilidad real de los embeddings sin cambiar su código de estado; la UI distingue *habilitados*, *disponibles* y *no disponibles*.
- **GW-03:** con RAG o CAG y ningún documento seleccionado, la UI pide seleccionar al menos uno.

### Anteriores

- una selección explícita `documentIds: []` ya no utiliza todos los documentos por accidente;
- RAG solo publica fuentes cuyos chunks realmente entraron al contexto;
- RAG sin candidatos ya no afirma en el `system` prompt que se recuperaron fragmentos relevantes;
- la API evita procesar un nuevo PDF cuando el workspace ya alcanzó el límite de documentos;
- `./comandos.fish vllm` reescribe `LLM_MODEL` en `.env.local` sin dejarlo legible por otros usuarios: conserva el modo del archivo existente, crea uno nuevo con 0600 (`umask 077`) y, si es un symlink, reescribe su destino.
