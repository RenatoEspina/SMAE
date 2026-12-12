# Interfaces gráficas de SMAE

Este documento describe las tres interfaces web del Sistema Multi-Agente de apoyo Estudiantil (SMAE), su audiencia, mecanismos de autenticación, secciones funcionales, contratos HTTP consumidos y la paleta visual unificada.

## 1. Mapa de navegación y aislamiento

SMAE separa la experiencia del estudiante de las herramientas de administración técnica y académica. La vista estudiantil en `/` no expone enlaces hacia `/admin` ni detalles internos de los agentes o del ciclo MAPE-K.

```mermaid
flowchart LR
    subgraph Estudiante["Portal Estudiantil (Sesión por RUT)"]
        Login["/ (Formulario RUT)<br/>POST /api/session"]
        Chat["/ (Chat y Progreso)<br/>POST /api/student/consulta<br/>GET /api/student/progress"]
        Login -->|"Sesión activa (smae_session)"| Chat
        Chat -->|"DELETE /api/session"| Login
    end

    subgraph Administracion["Paneles de Administración (Bearer APP_TOKEN)"]
        AdminLLM["/admin<br/>LLM, Embeddings y Agentes"]
        AdminEst["/admin/estudiantes<br/>Estudiantes y Contenidos"]
        AdminLLM <-->|"Navegación interna"| AdminEst
    end
```

## 2. Resumen de las tres interfaces

| Ruta | Audiencia | Autenticación | Contenedor principal | Componentes de presentación |
|---|---|---|---|---|
| `/` | Estudiantes del curso | Cookie `HttpOnly` firmada (`smae_session`) iniciada con el RUT | [`app/page.tsx`](../app/page.tsx) | [`components/student/login-form.tsx`](../components/student/login-form.tsx), [`components/student/student-header.tsx`](../components/student/student-header.tsx), [`components/student/chat-answer.tsx`](../components/student/chat-answer.tsx), [`components/student/progress-panel.tsx`](../components/student/progress-panel.tsx) |
| `/admin` | Administradores técnicos y operadores | `Authorization: Bearer <APP_TOKEN>` mediante [`hooks/use-admin-token.ts`](../hooks/use-admin-token.ts) | [`app/admin/page.tsx`](../app/admin/page.tsx) | [`components/admin/status-cards.tsx`](../components/admin/status-cards.tsx), [`components/admin/commands-panel.tsx`](../components/admin/commands-panel.tsx), [`components/admin/admin-token-dialog.tsx`](../components/admin/admin-token-dialog.tsx), [`components/smae/*`](../components/smae/) |
| `/admin/estudiantes` | Docentes y administradores académicos | `Authorization: Bearer <APP_TOKEN>` mediante [`hooks/use-admin-token.ts`](../hooks/use-admin-token.ts) | [`app/admin/estudiantes/page.tsx`](../app/admin/estudiantes/page.tsx) ([`components/admin/students-container.tsx`](../components/admin/students-container.tsx), [`components/admin/course-contents-container.tsx`](../components/admin/course-contents-container.tsx)) | [`components/admin/students-table.tsx`](../components/admin/students-table.tsx), [`components/admin/course-contents.tsx`](../components/admin/course-contents.tsx), [`components/admin/admin-token-dialog.tsx`](../components/admin/admin-token-dialog.tsx) |

> [!NOTE]
> El inicio de sesión estudiantil permite ingresar solo con RUT para cuentas sin PIN (incluyendo los estudiantes de demostración) y admite un PIN opcional de 4 a 8 dígitos por estudiante (almacenado con PBKDF2-SHA-256), además de un límite de 5 intentos fallidos por RUT y 30 por dirección IP cada 10 minutos.

## 3. Detalle por interfaz

### 3.1. `/` — Chat y progreso del estudiante

- **Audiencia**: estudiantes inscritos y activos en el curso.
- **Autenticación**:
  - Al cargar la página se consulta `GET /api/session`.
  - Si no existe sesión activa, se presenta `StudentLoginForm` con ejemplo de formato (`12.345.678-5`), verificación preventiva de formato y dígito verificador en [`lib/ui/rut.ts`](../lib/ui/rut.ts) (que reutiliza las reglas del servidor de [`lib/students/rut.ts`](../lib/students/rut.ts)), y envío a `POST /api/session` (el servidor mantiene la autoridad final y sus mensajes de error se muestran íntegramente). Cuando el estudiante tiene PIN configurado, el servidor responde 401 con `pinRequired: true` y el formulario despliega el campo numérico de PIN (`type="password"`, `inputMode="numeric"`, `autoComplete="current-password"`).
- **Secciones con sesión iniciada**:
  1. **Encabezado (`StudentHeader`)**: identifica la plataforma `SMAE`, el nombre completo del estudiante, su RUT formateado con puntos (`rutDisplay`) y el botón **Cerrar sesión** (`DELETE /api/session`).
  2. **Área de consultas académicas**: carga y restaura el historial del estudiante desde `GET /api/student/history`, ofrece el botón **Nueva conversación** (`DELETE /api/student/history`) y envía las preguntas a `POST /api/student/consulta`. Mientras una consulta está en curso (`StudentWaitingIndicator`), muestra `"Preparando tu respuesta…"` y, pasados 15 segundos, `"Esto puede tardar hasta un par de minutos."`. Por cada respuesta (`StudentChatAnswer`) despliega:
     - El texto pedagógico formateado mediante un subconjunto seguro de Markdown ([`components/student/markdown-content.tsx`](../components/student/markdown-content.tsx): bloques de código con fuente monoespaciada y desplazamiento horizontal, código en línea, negrita, cursiva, listas y párrafos, sin `dangerouslySetInnerHTML`).
     - La tarjeta de recomendación (`"Te recomendamos estudiar: <nombre>"` junto con su justificación y el botón **Preguntar sobre este tema**, que envía `"Explícame <nombre>"`).
     - Las fuentes documentales consultadas (píldoras desplegables con clic o teclado que muestran el fragmento `snippet`).
  3. **Panel "Tu progreso" (`StudentProgressPanel`)**: obtiene el avance inicial desde `GET /api/student/progress`, muestra el resumen `{known}/{total} temas vistos` y lo actualiza automáticamente con el campo `progress` de cada consulta. Si el avance no se puede obtener (por ejemplo, con los agentes detenidos), muestra el mensaje del servidor en vez de quedarse cargando. Agrupa los conceptos por parte del curso y traduce las clases AHA! a lenguaje estudiantil mediante [`lib/ui/student-view.ts`](../lib/ui/student-view.ts):
     - `bueno` → **Recomendado** (botón interactivo que envía `"Explícame <nombre>"`, deshabilitado mientras hay una consulta en curso)
     - `neutral` → **Estudiado**
     - `malo` → **Bloqueado** (indicando `Requiere: …` con los nombres de los prerrequisitos pendientes)
- **Aislamiento de la vista**: la interfaz estudiantil omite selectores de modo o de modelo, carga de archivos, diálogos de token, nombres internos de agentes, trazas MAPE-K y enlaces hacia `/admin`. El título de la pestaña y la descripción ([`app/layout.tsx`](../app/layout.tsx)) tampoco nombran a los agentes ni al LLM; las páginas `/admin*` usan su propio título desde [`app/admin/layout.tsx`](../app/admin/layout.tsx).

### 3.2. `/admin` — Administración de LLM y agentes

- **Audiencia**: administradores encargados de supervisar la infraestructura de inferencia y el sistema multiagente.
- **Autenticación**: clave `APP_TOKEN` almacenada en el navegador (`llm-bridge.app-token`, en `localStorage` y `sessionStorage`) a través del hook [`useAdminToken`](../hooks/use-admin-token.ts) y enviada en la cabecera `Authorization: Bearer`. Si se cambia `APP_TOKEN` en `.env.local`, el gestor sigue esperando la clave anterior hasta reiniciar `npm run dev` (ver [`operacion.md`](operacion.md), sección 7, problema 9).
- **Secciones**:
  1. **Estado del sistema (`AdminStatusCards`)**: combina `GET /api/config`, `GET /api/health` y `GET /api/admin/course` para presentar cuatro tarjetas:
     - Motor generativo (`vLLM` u `Ollama`) y su modelo configurado.
     - Servicio de embeddings y su disponibilidad real.
     - Pasarela JADE con el estado individual de los tres agentes y sus roles (`orientador` · `adaptacion`, `modelo-estudiante` · `modelo-usuario`, `tutor` · `dominio`).
     - Resumen del curso activo (partes, cantidad de conceptos y documentos PDF).
  2. **Comandos operativos (`AdminCommandsPanel`)**: lista copiable con `./comandos.fish vllm | agentes | agentes-stop | agentes-status | status | stop`, aclarando que el gestor web corre dentro de `workerd` y no puede iniciar ni detener procesos del sistema anfitrión. La carga masiva de PDF (`./comandos.fish material`) no figura en el panel; se documenta en [`operacion.md`](operacion.md) (sección 8).
  3. **Probar modelo**: formulario que invoca `POST /api/chat` con `mode: "none"` y muestra la respuesta junto con las métricas de inferencia (modelo, latencia, tokens generados, tokens por segundo y motivo de término).
  4. **Probar consulta de agentes**: formulario que invoca `POST /api/agents/consulta` con `studentId: "admin-prueba"`, presentando la respuesta, la acción pedagógica, el mapa conceptual AHA! ([`ConceptMap`](../components/smae/concept-map.tsx)), las citas ([`SourcePills`](../components/smae/source-pills.tsx)) y la traza completa ([`MapekTrace`](../components/smae/mapek-trace.tsx)).
  5. **Navegación**: enlace directo hacia `/admin/estudiantes`.

### 3.3. `/admin/estudiantes` — Administración de estudiantes y contenidos del curso

- **Audiencia**: equipo docente y administración académica.
- **Autenticación**: comparte el mecanismo `Authorization: Bearer <APP_TOKEN>` mediante [`useAdminToken`](../hooks/use-admin-token.ts).
- **Arquitectura de contenedores**: [`app/admin/estudiantes/page.tsx`](../app/admin/estudiantes/page.tsx) compone dos contenedores independientes ([`StudentsContainer`](../components/admin/students-container.tsx) y [`CourseContentsContainer`](../components/admin/course-contents-container.tsx)) que administran su propio estado y peticiones.
- **Secciones**:
  1. **Formulario y tabla de estudiantes (`StudentsContainer` / `StudentsTable`)**:
     - Lista los estudiantes desde `GET /api/admin/students` mostrando RUT con puntos, nombre, correo electrónico, indicador de PIN (`Con PIN` / `Sin PIN`) y estado (`Activo` / `Inactivo`). Si `GET /api/admin/students` falla con un código distinto de `401`, muestra una alerta con el código HTTP y el botón **Reintentar** en lugar de una tabla vacía.
     - Permite crear estudiantes (`POST /api/admin/students`), importar archivos CSV con el botón **Importar CSV** (`POST /api/admin/students/import`, mostrando la cantidad de estudiantes creados y el detalle de filas omitidas), editar sus datos, asignar o quitar PIN (`Quitar PIN`) o activar/desactivar su cuenta (`PATCH /api/admin/students/{rut}`), y eliminarlos con un paso de confirmación explícito (`DELETE /api/admin/students/{rut}`).
     - Por cada estudiante ofrece **Ver progreso** (`GET /api/admin/students/{rut}/progress`, desplegando el avance por parte del curso) y **Reiniciar progreso** con confirmación (`DELETE /api/admin/students/{rut}/progress`).
  2. **Contenidos del curso (`CourseContentsContainer` / `CourseContentsPanel`)**:
     - Selector de estrategia de conocimiento documental (**RAG** o **CAG**) sincronizado con `GET` y `PUT /api/admin/knowledge`, acompañado de una explicación de una línea para cada estrategia ([`lib/ui/knowledge-status.ts`](../lib/ui/knowledge-status.ts)).
     - Formulario de carga de documentos PDF con selector `<select>` de parte del curso (`POST /api/admin/documents`, `multipart/form-data` con `file` y `partId`). La carga necesita los agentes en marcha, porque el gestor valida la parte contra `GET /dominio`.
     - Tarjetas por cada parte del curso (`GET /api/admin/course`) con sus conceptos asociados, conteo de PDF y listado de documentos cargados (`GET /api/admin/documents`, con páginas y fragmentos de cada uno) con botón de eliminación (`DELETE /api/admin/documents/{id}`). Si `GET /api/admin/course`, `GET /api/admin/documents` o `GET /api/admin/knowledge` fallan con un código distinto de `401`, muestra una alerta con el código HTTP y el botón **Reintentar** en lugar de una grilla vacía.
  3. **Navegación**: enlace de retorno hacia `/admin`.

## 4. Rutas HTTP consumidas por cada GUI

| Interfaz | Método y ruta | Propósito |
|---|---|---|
| `/` | `GET /api/session` | Comprobar si existe una sesión estudiantil activa al cargar |
| `/` | `POST /api/session` | Iniciar sesión enviando `{ rut, pin? }` |
| `/` | `DELETE /api/session` | Cerrar la sesión actual y limpiar la cookie `smae_session` |
| `/` | `GET /api/student/progress` | Obtener el estado inicial del panel "Tu progreso" por parte |
| `/` | `GET /api/student/history` | Restaurar el historial de conversación del estudiante |
| `/` | `DELETE /api/student/history` | Limpiar el historial de conversación (`Nueva conversación`) |
| `/` | `POST /api/student/consulta` | Enviar una pregunta académica y recibir respuesta, recomendación, fuentes y progreso actualizado |
| `/admin` | `GET /api/config` (con la clave) | Saber si se requiere clave y, con autorización, leer proveedor LLM, modelo y embeddings |
| `/admin` | `GET /api/health` | Sondear disponibilidad de vLLM, embeddings y pasarela de agentes |
| `/admin` | `GET /api/admin/course` | Obtener estructura de partes, conceptos y conteo de documentos del curso |
| `/admin` | `POST /api/chat` | Probar generación directa del modelo con `mode: "none"` |
| `/admin` | `POST /api/agents/consulta` | Ejecutar consulta de diagnóstico con `studentId: "admin-prueba"` y traza MAPE-K |
| `/admin/estudiantes` | `GET /api/admin/students` | Listar estudiantes registrados |
| `/admin/estudiantes` | `POST /api/admin/students` | Registrar un nuevo estudiante (con PIN opcional) |
| `/admin/estudiantes` | `POST /api/admin/students/import` | Importar estudiantes masivamente desde un archivo CSV |
| `/admin/estudiantes` | `PATCH /api/admin/students/{rut}` | Editar nombre, correo, PIN o estado activo de un estudiante |
| `/admin/estudiantes` | `DELETE /api/admin/students/{rut}` | Eliminar un estudiante previa confirmación |
| `/admin/estudiantes` | `GET /api/admin/students/{rut}/progress` | Inspeccionar el progreso de un estudiante por parte del curso |
| `/admin/estudiantes` | `DELETE /api/admin/students/{rut}/progress` | Reiniciar el modelo de usuario AHA! del estudiante previa confirmación |
| `/admin/estudiantes` | `GET /api/admin/course` | Consultar partes del curso, conceptos y totales de documentos |
| `/admin/estudiantes` | `GET /api/admin/documents` | Listar los PDF indexados del curso |
| `/admin/estudiantes` | `POST /api/admin/documents` | Subir e indexar un PDF asociado a una parte (`file` + `partId`) |
| `/admin/estudiantes` | `DELETE /api/admin/documents/{id}` | Quitar un documento PDF del almacén del curso |
| `/admin/estudiantes` | `GET /api/admin/knowledge` | Consultar la estrategia documental activa (`rag` o `cag`) |
| `/admin/estudiantes` | `PUT /api/admin/knowledge` | Actualizar la estrategia documental del curso (`rag` o `cag`) |

## 5. Paleta visual y tema (`app/globals.css`)

Las tres interfaces comparten una paleta clara en blanco y azul definida mediante variables CSS en [`app/globals.css`](../app/globals.css), diseñada con alto contraste de lectura:

| Token CSS | Valor | Uso principal |
|---|---|---|
| `--background` | `#f8fafc` | Fondo general de la aplicación y paneles laterales |
| `--card` / `--popover` | `#ffffff` | Superficies principales, tarjetas, tablas y diálogos |
| `--foreground` | `#0f172a` | Texto primario de alto contraste |
| `--primary` | `#1d4ed8` | Botones principales, encabezados activos, indicadores e insignias recomendadas |
| `--primary-foreground` | `#ffffff` | Texto sobre botones y elementos primarios |
| `--secondary` | `#eff6ff` | Superficies azul claro para tarjetas destacadas, recomendaciones y cabeceras secundarias |
| `--secondary-foreground` | `#1e3a8a` | Texto azul oscuro sobre fondos secundarios |
| `--accent` | `#dbeafe` | Realces suaves, bordes activos y etiquetas |
| `--muted` / `--muted-foreground` | `#f1f5f9` / `#475569` | Fondos neutros y textos descriptivos o metadatos |
| `--destructive` | `#dc2626` | Alertas de error y confirmaciones de eliminación o reinicio |
| `--border` / `--ring` | `#cbd5e1` / `#2563eb` | Bordes de contenedores, controles de formulario y anillos de foco accesible |
