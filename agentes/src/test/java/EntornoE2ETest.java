import Pruebas.Http;
import Pruebas.ServidorHttpStub;
import Pruebas.ServidorHttpStub.Respuesta;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Prueba de extremo a extremo: JADE + pasarela C1 en el mismo proceso, contra un LLM y un gestor simulados.
 */
class EntornoE2ETest {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final long TIMEOUT_MS = 5000;
    private static final String RESPUESTA_TUTOR = "Respuesta del tutor (LLM simulado).";
    private static final String CUERPO_C2 = """
            {"context":"[1] Apuntes.pdf p.3: javac compila cada archivo .java a bytecode.",
             "sources":[{"documentId":"doc-1","documentName":"Apuntes.pdf","page":3,"chunkId":"c-7",
                         "snippet":"javac compila cada archivo .java a bytecode.","score":0.91,"lexicalScore":0.4}],
             "embeddingUsed":true,"truncated":false,"strategy":"rag","scope":"part","partId":"unidad-1"}""";
    private static final Set<String> CAMPOS_C1 = Set.of("answer", "concept", "action", "recommendation", "concepts",
            "sources", "ragUsed", "trace", "consultation");

    /** Mientras tenga un latch, el LLM simulado espera a que la prueba lo libere. */
    private static final AtomicReference<CountDownLatch> COMPUERTA = new AtomicReference<>();
    private static final AtomicReference<CountDownLatch> COMPUERTA_REGISTRO = new AtomicReference<>();
    private static final AtomicReference<CountDownLatch> COMP_REGISTRO_ENTRO = new AtomicReference<>();
    private static final List<String> PROMPTS_TUTOR = new CopyOnWriteArrayList<>();

    private static ServidorHttpStub llm;
    private static ServidorHttpStub gestor;
    private static Entorno entorno;
    private static String base;

    @BeforeAll
    static void iniciar() throws Exception {
        llm = ServidorHttpStub.iniciar(EntornoE2ETest::responderLlm);
        gestor = ServidorHttpStub.iniciar(s -> "/api/rag/search".equals(s.ruta())
                ? Respuesta.json(CUERPO_C2) : new Respuesta(404, "{\"error\":\"no encontrado\"}"));
        Entorno.Configuracion cfg = new Entorno.Configuracion("127.0.0.1", 0, Http.puertoLibre(), llm.url(), "modelo-simulado",
                512, gestor.url(), "token-prueba", 8, TIMEOUT_MS, null);
        entorno = Entorno.iniciar(cfg);
        base = "http://127.0.0.1:" + entorno.puertoHttp();
        Http.esperarSalud(base, Duration.ofSeconds(30));
    }

    @AfterAll
    static void detener() {
        liberarCompuerta();
        liberarCompuertaRegistro();
        if (entorno != null) {
            entorno.detener();
        }
        if (llm != null) {
            llm.close();
        }
        if (gestor != null) {
            gestor.close();
        }
    }

    private static void liberarCompuertaRegistro() {
        CountDownLatch c = COMPUERTA_REGISTRO.getAndSet(null);
        if (c != null) {
            c.countDown();
        }
    }

    @Test
    void saludInformaLosTresAgentesYElDominio() throws Exception {
        HttpResponse<String> r = get("/health");
        assertEquals(200, r.statusCode(), r.body());
        JsonNode salud = MAPPER.readTree(r.body());
        assertTrue(salud.path("ok").asBoolean());
        List<String> agentes = new ArrayList<>();
        for (JsonNode a : salud.path("agents")) {
            agentes.add(a.path("name").asText() + ":" + a.path("role").asText());
            assertTrue(a.path("ready").asBoolean(), a.toString());
        }
        assertEquals(List.of("orientador:adaptacion", "modelo-estudiante:modelo-usuario", "tutor:dominio"), agentes);
        assertEquals("ICI 2241 Programación Avanzada", salud.path("domain").path("course").asText());
        assertEquals(22, salud.path("domain").path("concepts").asInt());
    }

    @Test
    void consultaCompletaYModeloDeUsuarioQuePersiste() throws Exception {
        int solicitudesGestor = gestor.solicitudes().size();
        HttpResponse<String> r1 = post("/consultas",
                "{\"studentId\":\"est-flujo\",\"question\":\"¿Qué es el bytecode de Java?\",\"workspaceId\":\"ws-1\",\"documentIds\":[\"doc-1\"]}");
        assertEquals(200, r1.statusCode(), r1.body());
        JsonNode c1 = MAPPER.readTree(r1.body());
        verificarFormaC1(c1);

        assertEquals(RESPUESTA_TUTOR, c1.path("answer").asText());
        assertEquals("plataforma-java-compilacion", c1.path("concept").path("id").asText());
        assertEquals("Plataforma Java, bytecode y main", c1.path("concept").path("name").asText());
        assertEquals("unidad-1", c1.path("concept").path("partId").asText());
        assertEquals("RECOMENDAR_CONCEPTO", c1.path("action").asText());
        assertEquals("tipos-control-consola", c1.path("recommendation").path("conceptId").asText());
        assertEquals("Tipos, operadores, control de flujo y consola", c1.path("recommendation").path("name").asText());
        // La razón llega al estudiante: lenguaje de estudio, sin la jerga de AHA (bueno/azul)
        assertEquals("'Tipos, operadores, control de flujo y consola' es el siguiente tema recomendado: ya cumples sus prerrequisitos y aún no lo estudias.",
                c1.path("recommendation").path("reason").asText());
        assertTrue(c1.path("ragUsed").asBoolean());
        assertEquals(MAPPER.readTree("[{\"documentId\":\"doc-1\",\"documentName\":\"Apuntes.pdf\",\"page\":3,\"chunkId\":\"c-7\","
                + "\"snippet\":\"javac compila cada archivo .java a bytecode.\",\"score\":0.91}]"), c1.path("sources"));
        verificarConcepto(c1, "plataforma-java-compilacion", "neutral", true, List.of());
        verificarConcepto(c1, "tipos-control-consola", "bueno", false, List.of());
        verificarConcepto(c1, "arreglos-matrices", "malo", false, List.of("tipos-control-consola"));
        assertEquals(Set.of("orientador", "modelo-estudiante", "tutor"), agentesEnTraza(c1));
        assertTrue(hayTraza(c1, "tutor", "execute", "RAG: 1 fuente"), c1.path("trace").toString());
        assertTrue(hayTraza(c1, "tutor", "execute", "RAG (part unidad-1, rag)"), c1.path("trace").toString());
        assertTrue(hayTraza(c1, "orientador", "plan", "RECOMENDAR_CONCEPTO|tipos-control-consola"));

        // Contrato C2 hacia el gestor
        ServidorHttpStub.Solicitud rag = gestor.solicitudes().get(solicitudesGestor);
        assertEquals("ws-1", rag.cabecera("x-workspace-id"));
        assertEquals("Bearer token-prueba", rag.cabecera("authorization"));
        JsonNode cuerpoRag = MAPPER.readTree(rag.cuerpo());
        assertEquals("¿Qué es el bytecode de Java?", cuerpoRag.path("query").asText());
        assertEquals("doc-1", cuerpoRag.path("documentIds").get(0).asText());
        assertEquals("unidad-1", cuerpoRag.path("partId").asText());

        HttpResponse<String> r2 = post("/consultas", "{\"studentId\":\"est-flujo\",\"question\":\"¿Qué tipos primitivos existen?\",\"workspaceId\":null}");
        assertEquals(200, r2.statusCode(), r2.body());
        JsonNode c2 = MAPPER.readTree(r2.body());
        verificarFormaC1(c2);
        assertEquals(c1.path("consultation").asInt() + 1, c2.path("consultation").asInt());
        assertEquals("tipos-control-consola", c2.path("concept").path("id").asText());

        // El modelo de usuario cambió y persiste entre consultas
        assertTrue(hayTraza(c2, "modelo-estudiante", "execute", "INFORMAR_MODELO|est-flujo: conoce [plataforma-java-compilacion]"), c2.path("trace").toString());
        verificarConcepto(c2, "plataforma-java-compilacion", "neutral", true, List.of());
        verificarConcepto(c2, "tipos-control-consola", "neutral", true, List.of());
        verificarConcepto(c2, "arreglos-matrices", "bueno", false, List.of());

        // El LLM insistió en 'tipos-control-consola' (ya neutral): la Alineación BDIS recomienda el primer concepto bueno
        assertEquals("RECOMENDAR_CONCEPTO", c2.path("action").asText());
        assertEquals("arreglos-matrices", c2.path("recommendation").path("conceptId").asText());
        assertTrue(hayTraza(c2, "orientador", "execute", "Alineación BDIS"), c2.path("trace").toString());

        assertFalse(c2.path("ragUsed").asBoolean());
        assertEquals(0, c2.path("sources").size());
        assertTrue(hayTraza(c2, "tutor", "execute", "workspaceId null"), c2.path("trace").toString());

        // La guía llegó al LLM con sus fragmentos resueltos contra el modelo (ya conoce plataforma-java-compilacion)
        String prompt = PROMPTS_TUTOR.stream().filter(p -> p.contains("¿Qué tipos primitivos existen?")).reduce((a, b) -> b).orElseThrow();
        assertTrue(prompt.contains("Escribe los ejemplos dentro del main que el estudiante ya sabe compilar"), prompt);
        assertFalse(prompt.contains("Antes de profundizar"), prompt);
        assertFalse(prompt.contains("<!--"), prompt);
    }

    @Test
    void elRegistroSigueLaReglaAhaSinLlamarAlLlm() throws Exception {
        int antes = llm.solicitudes().size();
        HttpResponse<String> r = post("/consultas", "{\"studentId\":\"est-aha\",\"question\":\"Explícame Plataforma Java, bytecode y main\"}");
        assertEquals(200, r.statusCode(), r.body());
        JsonNode c = MAPPER.readTree(r.body());
        // Concepto bueno: se registra el estudio aunque un LLM propusiera duda, y el concepto queda conocido
        verificarConcepto(c, "plataforma-java-compilacion", "neutral", true, List.of());
        assertTrue(hayTraza(c, "modelo-estudiante", "execute", "REGISTRAR_ESTUDIO|plataforma-java-compilacion"), c.path("trace").toString());
        assertTrue(hayTraza(c, "modelo-estudiante", "analyze", "Regla AHA: concepto bueno -> REGISTRAR_ESTUDIO|plataforma-java-compilacion"), c.path("trace").toString());
        assertTrue(hayTraza(c, "modelo-estudiante", "plan", "Regla AHA: concepto bueno -> REGISTRAR_ESTUDIO|plataforma-java-compilacion"), c.path("trace").toString());
        // Ninguna petición al LLM corresponde al ciclo de registro
        for (var solicitud : llm.solicitudes().subList(antes, llm.solicitudes().size())) {
            assertFalse(solicitud.cuerpo().contains("Decide si el estudio de"), solicitud.cuerpo());
            assertFalse(solicitud.cuerpo().contains("Usa únicamente tus skills REGISTRAR_ESTUDIO"), solicitud.cuerpo());
        }
    }

    @Test
    void unaConsultaLentaDevuelve504YLaSiguienteRespondeSinMezclarse() throws Exception {
        COMPUERTA.set(new CountDownLatch(1));
        long inicio = System.nanoTime();
        HttpResponse<String> lenta;
        try {
            lenta = post("/consultas", "{\"studentId\":\"est-lento\",\"question\":\"¿Qué es el bytecode de Java?\"}");
        } finally {
            liberarCompuerta();
        }
        assertEquals(504, lenta.statusCode(), lenta.body());
        assertTrue(MAPPER.readTree(lenta.body()).path("error").isTextual());
        assertTrue(Duration.ofNanos(System.nanoTime() - inicio).toMillis() >= TIMEOUT_MS - 250);

        HttpResponse<String> siguiente = post("/consultas", "{\"studentId\":\"est-lento\",\"question\":\"¿Qué tipos primitivos existen?\"}");
        assertEquals(200, siguiente.statusCode(), siguiente.body());
        JsonNode c = MAPPER.readTree(siguiente.body());
        verificarFormaC1(c);
        assertEquals("tipos-control-consola", c.path("concept").path("id").asText(), "la respuesta tardía de la consulta anterior no se filtra");
        assertTrue(c.path("answer").asText().contains("todavía está bloqueado"), c.path("answer").asText());
        assertTrue(c.path("answer").asText().contains("Plataforma Java, bytecode y main"), c.path("answer").asText());
        assertFalse(c.path("ragUsed").asBoolean());
        assertEquals(0, c.path("sources").size());

        // La consulta abandonada no registró estudio: plataforma-java-compilacion sigue bueno y desconocido
        verificarConcepto(c, "plataforma-java-compilacion", "bueno", false, List.of());
        // tipos-control-consola era malo: se registró como duda (visitado sin conocimiento) y sigue siendo malo
        verificarConcepto(c, "tipos-control-consola", "malo", false, List.of("plataforma-java-compilacion"));
        assertTrue(hayTraza(c, "modelo-estudiante", "execute", "REGISTRAR_DUDA|tipos-control-consola"), c.path("trace").toString());
        assertEquals("SUGERIR_PRERREQUISITO", c.path("action").asText());
        assertEquals("plataforma-java-compilacion", c.path("recommendation").path("conceptId").asText());
        assertEquals("Para entender 'Tipos, operadores, control de flujo y consola' te conviene estudiar antes 'Plataforma Java, bytecode y main': ya cumples lo necesario para abordarlo.",
                c.path("recommendation").path("reason").asText());
    }

    @Test
    void consultaCanceladaNoHacePeticionesLlmEnPaso6() throws Exception {
        java.lang.reflect.Field fRegistro = Entorno.class.getDeclaredField("registro");
        fRegistro.setAccessible(true);
        @SuppressWarnings("unchecked")
        java.util.Map<String, Agentes.BDIAgent> agentes = (java.util.Map<String, Agentes.BDIAgent>) fRegistro.get(entorno);
        Agentes.AgenteOrientador orientador = (Agentes.AgenteOrientador) agentes.get("orientador");
        assertNotNull(orientador);

        Agentes.Consulta consulta = new Agentes.Consulta("est-canc-paso6", "¿Qué es el bytecode de Java?", null, null);
        consulta.asignarNumero(999);
        consulta.cancelar();
        assertTrue(consulta.estaCancelada());

        Comportamientos.AtenderConsultaPerformer performer = new Comportamientos.AtenderConsultaPerformer(orientador, consulta);
        java.lang.reflect.Field fMod = Comportamientos.AtenderConsultaPerformer.class.getDeclaredField("modeloActual");
        fMod.setAccessible(true);
        fMod.set(performer, new Aha.ModeloUsuario("est-canc-paso6"));

        int solicitudesAntes = llm.solicitudes().size();
        java.lang.reflect.Method m = Comportamientos.AtenderConsultaPerformer.class.getDeclaredMethod("decidirRecomendacion");
        m.setAccessible(true);
        m.invoke(performer);

        long solicitudesPaso6 = llm.solicitudes().size() - solicitudesAntes;
        assertEquals(0, solicitudesPaso6, "Una consulta cancelada no debe realizar peticiones LLM en el paso 6");
        assertTrue(performer.done(), "El performer debe marcarse como finalizado tras abandonar");
    }

    @Test
    void tutorSinConceptoNoEnviaPartIdEnC2() throws Exception {
        int antes = gestor.solicitudes().size();
        HttpResponse<String> r = post("/consultas",
                "{\"studentId\":\"est-sin-concepto\",\"question\":\"Hola, buenos días\",\"workspaceId\":\"ws-1\"}");
        assertEquals(200, r.statusCode(), r.body());
        JsonNode c = MAPPER.readTree(r.body());
        verificarFormaC1(c);
        assertTrue(c.path("concept").isNull());
        ServidorHttpStub.Solicitud rag = gestor.solicitudes().get(antes);
        JsonNode cuerpoRag = MAPPER.readTree(rag.cuerpo());
        assertFalse(cuerpoRag.has("partId"), "sin concepto no se debe enviar partId: " + cuerpoRag);
    }

    @Test
    void dominioDevuelveElCursoYLasPartesConSusConceptos() throws Exception {
        HttpResponse<String> r = get("/dominio");
        assertEquals(200, r.statusCode(), r.body());
        JsonNode d = MAPPER.readTree(r.body());
        assertEquals("ICI 2241 Programación Avanzada", d.path("course").asText());
        JsonNode partes = d.path("parts");
        assertEquals(6, partes.size());
        assertEquals("unidad-1", partes.get(0).path("id").asText());
        assertEquals("Unidad 1: Introducción", partes.get(0).path("name").asText());
        assertEquals(1, partes.get(0).path("concepts").size());
        assertEquals("plataforma-java-compilacion", partes.get(0).path("concepts").get(0).path("id").asText());
        assertEquals("Plataforma Java, bytecode y main", partes.get(0).path("concepts").get(0).path("name").asText());
        assertEquals("unidad-2", partes.get(1).path("id").asText());
        assertEquals(7, partes.get(1).path("concepts").size());
        assertEquals("unidad-3", partes.get(2).path("id").asText());
        assertEquals("unidad-4", partes.get(3).path("id").asText());
        assertEquals("unidad-5", partes.get(4).path("id").asText());
        assertEquals("Unidad 6: Patrones de diseño", partes.get(5).path("name").asText());
        assertEquals(5, partes.get(5).path("concepts").size());
        assertEquals(405, post("/dominio", "{}").statusCode());
    }

    @Test
    void obtenerModeloInicialTrasConsultaYValidacion400() throws Exception {
        HttpResponse<String> inicial = get("/estudiantes/est-modelo-get/modelo");
        assertEquals(200, inicial.statusCode(), inicial.body());
        JsonNode m0 = MAPPER.readTree(inicial.body());
        assertEquals("est-modelo-get", m0.path("studentId").asText());
        assertEquals(0, m0.path("known").size());
        assertEquals(0, m0.path("visited").size());
        assertEquals(0, m0.path("log").size());
        assertEquals(22, m0.path("concepts").size());
        verificarConcepto(m0, "plataforma-java-compilacion", "bueno", false, List.of());
        verificarConcepto(m0, "tipos-control-consola", "malo", false, List.of("plataforma-java-compilacion"));

        HttpResponse<String> c = post("/consultas",
                "{\"studentId\":\"est-modelo-get\",\"question\":\"¿Qué es el bytecode de Java?\"}");
        assertEquals(200, c.statusCode(), c.body());
        int numConsulta = MAPPER.readTree(c.body()).path("consultation").asInt();

        HttpResponse<String> despues = get("/estudiantes/est-modelo-get/modelo");
        assertEquals(200, despues.statusCode(), despues.body());
        JsonNode m1 = MAPPER.readTree(despues.body());
        assertEquals("est-modelo-get", m1.path("studentId").asText());
        assertEquals(MAPPER.readTree("[\"plataforma-java-compilacion\"]"), m1.path("known"));
        assertEquals(MAPPER.readTree("[\"plataforma-java-compilacion\"]"), m1.path("visited"));
        assertEquals(1, m1.path("log").size());
        assertEquals("plataforma-java-compilacion", m1.path("log").get(0).path("conceptId").asText());
        assertEquals("REGISTRAR_ESTUDIO", m1.path("log").get(0).path("action").asText());
        assertEquals(numConsulta, m1.path("log").get(0).path("consultation").asInt());
        verificarConcepto(m1, "plataforma-java-compilacion", "neutral", true, List.of());
        verificarConcepto(m1, "tipos-control-consola", "bueno", false, List.of());

        assertEquals(400, get("/estudiantes/x/modelo").statusCode());
        assertEquals(400, get("/estudiantes/mal!id/modelo").statusCode());
        assertEquals(405, post("/estudiantes/est-modelo-get/modelo", "{}").statusCode());
    }

    @Test
    void eliminarModeloReiniciaYSeSerializaTrasConsultaEnCurso() throws Exception {
        assertEquals(400, Http.delete(base + "/estudiantes/x/modelo").statusCode());

        CountDownLatch consultaEnRegistro = new CountDownLatch(1);
        CountDownLatch liberarRegistro = new CountDownLatch(1);
        COMPUERTA_REGISTRO.set(liberarRegistro);
        COMP_REGISTRO_ENTRO.set(consultaEnRegistro);

        java.util.concurrent.ExecutorService pool = java.util.concurrent.Executors.newFixedThreadPool(2);
        try {
            java.util.concurrent.Future<HttpResponse<String>> futConsulta = pool.submit(() ->
                    post("/consultas", "{\"studentId\":\"est-reset-fifo\",\"question\":\"¿Qué es el bytecode de Java?\"}"));

            assertTrue(consultaEnRegistro.await(5, TimeUnit.SECONDS), "la consulta debe llegar al registro");

            java.util.concurrent.Future<HttpResponse<String>> futDelete = pool.submit(() ->
                    Http.delete(base + "/estudiantes/est-reset-fifo/modelo"));

            Thread.sleep(100);
            assertFalse(futDelete.isDone(), "DELETE debe esperar en la cola FIFO a que termine la consulta en curso");

            liberarRegistro.countDown();

            HttpResponse<String> rConsulta = futConsulta.get(10, TimeUnit.SECONDS);
            assertEquals(200, rConsulta.statusCode(), rConsulta.body());

            HttpResponse<String> rDelete = futDelete.get(10, TimeUnit.SECONDS);
            assertEquals(200, rDelete.statusCode(), rDelete.body());
            JsonNode bodyDelete = MAPPER.readTree(rDelete.body());
            assertEquals("est-reset-fifo", bodyDelete.path("studentId").asText());
            assertTrue(bodyDelete.path("reset").asBoolean());
        } finally {
            COMP_REGISTRO_ENTRO.set(null);
            liberarCompuertaRegistro();
            pool.shutdownNow();
        }

        // Tras el reinicio, tanto la instantánea como la siguiente consulta ven el modelo inicial
        HttpResponse<String> rModelo = get("/estudiantes/est-reset-fifo/modelo");
        assertEquals(200, rModelo.statusCode(), rModelo.body());
        JsonNode m = MAPPER.readTree(rModelo.body());
        assertEquals(0, m.path("known").size());
        assertEquals(0, m.path("visited").size());
        assertEquals(0, m.path("log").size());
        verificarConcepto(m, "plataforma-java-compilacion", "bueno", false, List.of());

        HttpResponse<String> siguiente = post("/consultas",
                "{\"studentId\":\"est-reset-fifo\",\"question\":\"¿Qué tipos primitivos existen?\"}");
        assertEquals(200, siguiente.statusCode(), siguiente.body());
        JsonNode c2 = MAPPER.readTree(siguiente.body());
        verificarConcepto(c2, "plataforma-java-compilacion", "bueno", false, List.of());
        verificarConcepto(c2, "tipos-control-consola", "malo", false, List.of("plataforma-java-compilacion"));
        assertTrue(hayTraza(c2, "modelo-estudiante", "execute", "REGISTRAR_DUDA|tipos-control-consola"), c2.path("trace").toString());
    }

    @Test
    void lecturasConcurrentesDelModeloDuranteConsultasSiempreDevuelvenInstantaneaConsistente() throws Exception {
        String studentId = "est-conc-snap";
        java.util.concurrent.atomic.AtomicBoolean detenerLectores = new java.util.concurrent.atomic.AtomicBoolean(false);
        List<String> fallos = new CopyOnWriteArrayList<>();
        java.util.concurrent.atomic.AtomicInteger lecturas = new java.util.concurrent.atomic.AtomicInteger();

        Runnable lector = () -> {
            while (!detenerLectores.get()) {
                try {
                    HttpResponse<String> r = get("/estudiantes/" + studentId + "/modelo");
                    if (r.statusCode() != 200) {
                        fallos.add("Estado HTTP inesperado: " + r.statusCode());
                        continue;
                    }
                    JsonNode m = MAPPER.readTree(r.body());
                    verificarInstantaneaConsistente(studentId, m);
                    lecturas.incrementAndGet();
                } catch (Throwable t) {
                    fallos.add(t.toString());
                }
            }
        };

        Thread t1 = new Thread(lector);
        Thread t2 = new Thread(lector);
        t1.setDaemon(true);
        t2.setDaemon(true);
        t1.start();
        t2.start();

        try {
            assertEquals(200, post("/consultas", "{\"studentId\":\"" + studentId + "\",\"question\":\"¿Qué es el bytecode de Java?\"}").statusCode());
            assertEquals(200, post("/consultas", "{\"studentId\":\"" + studentId + "\",\"question\":\"¿Cómo se usa un tipo primitivo?\"}").statusCode());
            assertEquals(200, Http.delete(base + "/estudiantes/" + studentId + "/modelo").statusCode());
            assertEquals(200, post("/consultas", "{\"studentId\":\"" + studentId + "\",\"question\":\"¿Cómo se usa un tipo primitivo?\"}").statusCode());
        } finally {
            detenerLectores.set(true);
            t1.join(2000);
            t2.join(2000);
        }

        assertTrue(fallos.isEmpty(), () -> "Fallos de consistencia en lecturas concurrentes: " + fallos);
        assertTrue(lecturas.get() > 0, "Debe haberse ejecutado al menos una lectura concurrente");
    }

    private static void verificarInstantaneaConsistente(String studentId, JsonNode m) {
        assertEquals(studentId, m.path("studentId").asText());
        Set<String> known = new HashSet<>();
        m.path("known").forEach(k -> known.add(k.asText()));
        Set<String> visited = new HashSet<>();
        m.path("visited").forEach(v -> visited.add(v.asText()));

        for (JsonNode entrada : m.path("log")) {
            String cid = entrada.path("conceptId").asText();
            String action = entrada.path("action").asText();
            assertTrue(visited.contains(cid), "El concepto en log debe figurar en visited: " + m);
            if ("REGISTRAR_ESTUDIO".equals(action)) {
                assertTrue(known.contains(cid), "REGISTRAR_ESTUDIO en log debe figurar en known: " + m);
            }
            assertTrue(entrada.path("consultation").asInt() >= 1);
        }

        assertEquals(22, m.path("concepts").size());
        for (JsonNode c : m.path("concepts")) {
            String cid = c.path("id").asText();
            assertTrue(c.path("partId").isTextual() && !c.path("partId").asText().isBlank());
            assertEquals(known.contains(cid), c.path("known").asBoolean(), "Inconsistencia en known para " + cid + ": " + m);
            String linkClass = c.path("linkClass").asText();
            if (visited.contains(cid) && !"malo".equals(linkClass)) {
                assertEquals("neutral", linkClass, "Visitado con requisitos cumplidos debe ser neutral: " + m);
            }
            if (!visited.contains(cid) && !"malo".equals(linkClass)) {
                assertEquals("bueno", linkClass, "No visitado con requisitos cumplidos debe ser bueno: " + m);
            }
        }
    }

    @Test
    void cuerposInvalidosDevuelven400ConError() throws Exception {
        for (String cuerpo : List.of("{no es json", "[]", "{\"studentId\":\"x\",\"question\":\"hola\"}", "{\"studentId\":\"abc\"}")) {
            HttpResponse<String> r = post("/consultas", cuerpo);
            assertEquals(400, r.statusCode(), cuerpo);
            assertTrue(MAPPER.readTree(r.body()).path("error").isTextual(), r.body());
        }
        assertEquals(405, get("/consultas").statusCode());
        assertEquals(404, get("/no-existe").statusCode());
    }

    @Test
    void tresConsultasConcurrentesDeEstudiantesDistintosResponden200SecuencialesYSinFugas() throws Exception {
        java.util.concurrent.atomic.AtomicBoolean detenerHammer = new java.util.concurrent.atomic.AtomicBoolean(false);
        java.util.concurrent.atomic.AtomicInteger erroresHammer = new java.util.concurrent.atomic.AtomicInteger(0);
        Thread hammer = new Thread(() -> {
            while (!detenerHammer.get()) {
                try {
                    HttpResponse<String> r = get("/health");
                    if (r.statusCode() != 200) {
                        erroresHammer.incrementAndGet();
                    }
                } catch (Exception e) {
                    erroresHammer.incrementAndGet();
                }
            }
        });
        hammer.setDaemon(true);
        hammer.start();

        String[] estudiantes = {"est-concurrente-1", "est-concurrente-2", "est-concurrente-3"};
        String[] preguntas = {
                "{\"studentId\":\"est-concurrente-1\",\"question\":\"¿Qué es el bytecode de Java?\"}",
                "{\"studentId\":\"est-concurrente-2\",\"question\":\"¿Cómo se define un tipo primitivo?\"}",
                "{\"studentId\":\"est-concurrente-3\",\"question\":\"Pregunta general sobre programación\"}"
        };

        java.util.concurrent.ExecutorService executor = java.util.concurrent.Executors.newFixedThreadPool(3);
        CountDownLatch startLatch = new CountDownLatch(1);
        List<java.util.concurrent.Future<HttpResponse<String>>> futures = new ArrayList<>();

        for (String cuerpo : preguntas) {
            futures.add(executor.submit(() -> {
                startLatch.await();
                return post("/consultas", cuerpo);
            }));
        }

        startLatch.countDown();

        List<HttpResponse<String>> respuestas = new ArrayList<>();
        for (var f : futures) {
            respuestas.add(f.get(15, TimeUnit.SECONDS));
        }

        detenerHammer.set(true);
        hammer.join(2000);
        executor.shutdown();

        assertEquals(0, erroresHammer.get(), "GET /health debe mantenerse saludable durante la concurrencia");

        List<JsonNode> jsonRespuestas = new ArrayList<>();
        for (int i = 0; i < 3; i++) {
            HttpResponse<String> resp = respuestas.get(i);
            assertEquals(200, resp.statusCode(), "La consulta para " + estudiantes[i] + " falló: " + resp.body());
            JsonNode body = MAPPER.readTree(resp.body());
            verificarFormaC1(body);
            jsonRespuestas.add(body);
        }

        List<Integer> numeros = jsonRespuestas.stream()
                .map(r -> r.path("consultation").asInt())
                .sorted()
                .toList();
        assertEquals(3, new HashSet<>(numeros).size(), "Los números de consulta deben ser distintos: " + numeros);
        assertEquals(numeros.get(0) + 1, (int) numeros.get(1), "El rango de consultas debe ser contiguo");
        assertEquals(numeros.get(1) + 1, (int) numeros.get(2), "El rango de consultas debe ser contiguo");

        for (int i = 0; i < 3; i++) {
            JsonNode body = jsonRespuestas.get(i);
            String st = estudiantes[i];
            Set<String> conocidos = new HashSet<>();
            for (JsonNode c : body.path("concepts")) {
                if (c.path("known").asBoolean()) {
                    conocidos.add(c.path("id").asText());
                }
            }
            if ("est-concurrente-1".equals(st)) {
                assertFalse(conocidos.contains("tipos-control-consola"), "Fuga: est-concurrente-1 no debe conocer 'tipos-control-consola'");
            } else if ("est-concurrente-2".equals(st)) {
                assertFalse(conocidos.contains("plataforma-java-compilacion"), "Fuga: est-concurrente-2 no debe conocer 'plataforma-java-compilacion'");
            } else if ("est-concurrente-3".equals(st)) {
                assertFalse(conocidos.contains("plataforma-java-compilacion"), "Fuga: est-concurrente-3 no debe conocer 'plataforma-java-compilacion'");
                assertFalse(conocidos.contains("tipos-control-consola"), "Fuga: est-concurrente-3 no debe conocer 'tipos-control-consola'");
            }
        }
    }

    // --- LLM simulado: responde comandos SKILL plausibles según el prompt ---

    private static Respuesta responderLlm(ServidorHttpStub.Solicitud s) {
        try {
            JsonNode payload = MAPPER.readTree(s.cuerpo());
            String sistema = payload.path("messages").get(0).path("content").asText();
            String usuario = payload.path("messages").get(1).path("content").asText();
            CountDownLatch compuerta = COMPUERTA.get();
            if (compuerta != null) {
                compuerta.await(30, TimeUnit.SECONDS);
            }
            CountDownLatch compuertaRegistro = COMPUERTA_REGISTRO.get();
            if (compuertaRegistro != null && usuario.contains("RECOMENDAR_CONCEPTO")) {
                CountDownLatch entro = COMP_REGISTRO_ENTRO.get();
                if (entro != null) {
                    entro.countDown();
                }
                compuertaRegistro.await(30, TimeUnit.SECONDS);
            }
            String contenido = contenido(sistema, usuario);
            return Respuesta.json(MAPPER.createObjectNode().set("choices", MAPPER.createArrayNode().add(
                    MAPPER.createObjectNode().set("message", MAPPER.createObjectNode().put("content", contenido)))).toString());
        } catch (Exception e) {
            return new Respuesta(500, "{\"error\":\"stub\"}");
        }
    }

    private static String contenido(String sistema, String usuario) {
        if (sistema.contains("módulo ANALYZE")) {
            return "La percepción es coherente con mis creencias y con el modelo AHA.";
        }
        if (sistema.contains("módulo PLAN")) {
            String formato = usuario.substring(usuario.indexOf("[FORMATO DE PLAN]:"));
            if (formato.contains("IDENTIFICAR_CONCEPTO")) {
                Matcher m = Pattern.compile("«(.*?)»", Pattern.DOTALL).matcher(formato);
                String pregunta = m.find() ? m.group(1).toLowerCase() : "";
                if (pregunta.contains("tipo")) {
                    return "IDENTIFICAR_CONCEPTO|tipos-control-consola";
                }
                if (pregunta.contains("bytecode")) {
                    return "IDENTIFICAR_CONCEPTO|plataforma-java-compilacion";
                }
                return "IDENTIFICAR_CONCEPTO|ninguno";
            }
            if (formato.contains("REGISTRAR_ESTUDIO")) {
                Matcher m = Pattern.compile("el id '([A-Za-z0-9_-]+)'").matcher(formato);
                // LLM hostil: siempre propone duda. El registro ya no consulta al LLM: aplica la regla AHA.
                return m.find() ? "REGISTRAR_DUDA|" + m.group(1) : "ERROR";
            }
            if (formato.contains("RECOMENDAR_CONCEPTO")) {
                return "RECOMENDAR_CONCEPTO|tipos-control-consola";
            }
        }
        if (sistema.contains("agente TUTOR")) {
            PROMPTS_TUTOR.add(usuario);
            return RESPUESTA_TUTOR;
        }
        return "respuesta no prevista";
    }

    // --- Verificaciones del contrato C1 ---

    private static void verificarFormaC1(JsonNode c) {
        Set<String> campos = new HashSet<>();
        c.fieldNames().forEachRemaining(campos::add);
        assertEquals(CAMPOS_C1, campos, c.toString());
        assertTrue(c.path("answer").isTextual());
        JsonNode concepto = c.path("concept");
        assertTrue(concepto.isNull() || (concepto.path("id").isTextual() && concepto.path("name").isTextual()
                && concepto.path("partId").isTextual()), concepto.toString());
        assertTrue(Set.of("RECOMENDAR_CONCEPTO", "SUGERIR_PRERREQUISITO", "RESPONDER").contains(c.path("action").asText()));
        JsonNode rec = c.path("recommendation");
        assertTrue(rec.isNull() || (rec.path("conceptId").isTextual() && rec.path("name").isTextual() && rec.path("reason").isTextual()), rec.toString());
        assertEquals(c.path("action").asText().equals("RESPONDER"), rec.isNull());
        assertEquals(22, c.path("concepts").size());
        for (JsonNode k : c.path("concepts")) {
            assertTrue(k.path("id").isTextual() && k.path("name").isTextual() && k.path("partId").isTextual(), k.toString());
            assertTrue(Set.of("bueno", "neutral", "malo").contains(k.path("linkClass").asText()), k.toString());
            assertTrue(k.path("known").isBoolean(), k.toString());
            assertTrue(k.path("missing").isArray(), k.toString());
        }
        assertTrue(c.path("sources").isArray());
        for (JsonNode f : c.path("sources")) {
            for (String campo : List.of("documentId", "documentName", "page", "chunkId", "snippet")) {
                assertTrue(f.has(campo), f.toString());
            }
        }
        assertTrue(c.path("ragUsed").isBoolean());
        assertTrue(c.path("trace").isArray() && !c.path("trace").isEmpty());
        for (JsonNode t : c.path("trace")) {
            assertTrue(Set.of("orientador", "modelo-estudiante", "tutor").contains(t.path("agent").asText()), t.toString());
            assertTrue(Set.of("monitor", "analyze", "plan", "execute").contains(t.path("phase").asText()), t.toString());
            assertTrue(t.path("text").isTextual(), t.toString());
        }
        assertTrue(c.path("consultation").isInt() && c.path("consultation").asInt() >= 1);
    }

    private static void verificarConcepto(JsonNode c, String id, String clase, boolean conocido, List<String> faltantes) {
        for (JsonNode k : c.path("concepts")) {
            if (k.path("id").asText().equals(id)) {
                assertEquals(clase, k.path("linkClass").asText(), k.toString());
                assertEquals(conocido, k.path("known").asBoolean(), k.toString());
                List<String> faltan = new ArrayList<>();
                k.path("missing").forEach(m -> faltan.add(m.asText()));
                assertEquals(faltantes, faltan, k.toString());
                return;
            }
        }
        fail("Falta el concepto " + id + " en " + c.path("concepts"));
    }

    private static Set<String> agentesEnTraza(JsonNode c) {
        Set<String> agentes = new HashSet<>();
        c.path("trace").forEach(t -> agentes.add(t.path("agent").asText()));
        return agentes;
    }

    private static boolean hayTraza(JsonNode c, String agente, String fase, String fragmento) {
        for (JsonNode t : c.path("trace")) {
            if (t.path("agent").asText().equals(agente) && t.path("phase").asText().equals(fase)
                    && t.path("text").asText().contains(fragmento)) {
                return true;
            }
        }
        return false;
    }

    // --- Utilidades HTTP ---

    private static HttpResponse<String> get(String ruta) throws Exception {
        return Http.get(base + ruta);
    }

    private static HttpResponse<String> post(String ruta, String cuerpo) throws Exception {
        return Http.post(base + ruta, cuerpo);
    }

    private static void liberarCompuerta() {
        CountDownLatch compuerta = COMPUERTA.getAndSet(null);
        if (compuerta != null) {
            compuerta.countDown();
        }
    }
}
