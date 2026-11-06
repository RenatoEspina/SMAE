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
            {"context":"[1] Apuntes.pdf p.3: Un algoritmo es una secuencia finita de pasos.",
             "sources":[{"documentId":"doc-1","documentName":"Apuntes.pdf","page":3,"chunkId":"c-7",
                         "snippet":"Un algoritmo es una secuencia finita de pasos.","score":0.91,"lexicalScore":0.4}],
             "embeddingUsed":true,"truncated":false}""";
    private static final Set<String> CAMPOS_C1 = Set.of("answer", "concept", "action", "recommendation", "concepts",
            "sources", "ragUsed", "trace", "consultation");

    /** Mientras tenga un latch, el LLM simulado espera a que la prueba lo libere. */
    private static final AtomicReference<CountDownLatch> COMPUERTA = new AtomicReference<>();
    private static final AtomicReference<CountDownLatch> COMPUERTA_REGISTRO = new AtomicReference<>();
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
        assertEquals("Fundamentos de Programación", salud.path("domain").path("course").asText());
        assertEquals(8, salud.path("domain").path("concepts").asInt());
    }

    @Test
    void consultaCompletaYModeloDeUsuarioQuePersiste() throws Exception {
        int solicitudesGestor = gestor.solicitudes().size();
        HttpResponse<String> r1 = post("/consultas",
                "{\"studentId\":\"est-flujo\",\"question\":\"¿Qué es un algoritmo?\",\"workspaceId\":\"ws-1\",\"documentIds\":[\"doc-1\"]}");
        assertEquals(200, r1.statusCode(), r1.body());
        JsonNode c1 = MAPPER.readTree(r1.body());
        verificarFormaC1(c1);

        assertEquals(RESPUESTA_TUTOR, c1.path("answer").asText());
        assertEquals("algoritmos", c1.path("concept").path("id").asText());
        assertEquals("Algoritmos", c1.path("concept").path("name").asText());
        assertEquals("RECOMENDAR_CONCEPTO", c1.path("action").asText());
        assertEquals("variables", c1.path("recommendation").path("conceptId").asText());
        assertEquals("Variables y tipos de datos", c1.path("recommendation").path("name").asText());
        assertFalse(c1.path("recommendation").path("reason").asText().isBlank());
        assertTrue(c1.path("ragUsed").asBoolean());
        assertEquals(MAPPER.readTree("[{\"documentId\":\"doc-1\",\"documentName\":\"Apuntes.pdf\",\"page\":3,\"chunkId\":\"c-7\","
                + "\"snippet\":\"Un algoritmo es una secuencia finita de pasos.\",\"score\":0.91}]"), c1.path("sources"));
        verificarConcepto(c1, "algoritmos", "neutral", true, List.of());
        verificarConcepto(c1, "variables", "bueno", false, List.of());
        verificarConcepto(c1, "operadores", "malo", false, List.of("variables"));
        assertEquals(Set.of("orientador", "modelo-estudiante", "tutor"), agentesEnTraza(c1));
        assertTrue(hayTraza(c1, "tutor", "execute", "RAG: 1 fuente"), c1.path("trace").toString());
        assertTrue(hayTraza(c1, "orientador", "plan", "RECOMENDAR_CONCEPTO|variables"));

        // Contrato C2 hacia el gestor
        ServidorHttpStub.Solicitud rag = gestor.solicitudes().get(solicitudesGestor);
        assertEquals("ws-1", rag.cabecera("x-workspace-id"));
        assertEquals("Bearer token-prueba", rag.cabecera("authorization"));
        JsonNode cuerpoRag = MAPPER.readTree(rag.cuerpo());
        assertEquals("¿Qué es un algoritmo?", cuerpoRag.path("query").asText());
        assertEquals("doc-1", cuerpoRag.path("documentIds").get(0).asText());

        HttpResponse<String> r2 = post("/consultas", "{\"studentId\":\"est-flujo\",\"question\":\"¿Cómo declaro una variable?\",\"workspaceId\":null}");
        assertEquals(200, r2.statusCode(), r2.body());
        JsonNode c2 = MAPPER.readTree(r2.body());
        verificarFormaC1(c2);
        assertEquals(c1.path("consultation").asInt() + 1, c2.path("consultation").asInt());
        assertEquals("variables", c2.path("concept").path("id").asText());

        // El modelo de usuario cambió y persiste entre consultas
        assertTrue(hayTraza(c2, "modelo-estudiante", "execute", "INFORMAR_MODELO|est-flujo: conoce [algoritmos]"), c2.path("trace").toString());
        verificarConcepto(c2, "algoritmos", "neutral", true, List.of());
        verificarConcepto(c2, "variables", "neutral", true, List.of());
        verificarConcepto(c2, "operadores", "bueno", false, List.of());

        // El LLM insistió en 'variables' (ya neutral): la Alineación BDIS recomienda el primer concepto bueno
        assertEquals("RECOMENDAR_CONCEPTO", c2.path("action").asText());
        assertEquals("operadores", c2.path("recommendation").path("conceptId").asText());
        assertTrue(hayTraza(c2, "orientador", "execute", "Alineación BDIS"), c2.path("trace").toString());

        assertFalse(c2.path("ragUsed").asBoolean());
        assertEquals(0, c2.path("sources").size());
        assertTrue(hayTraza(c2, "tutor", "execute", "workspaceId null"), c2.path("trace").toString());

        // La guía llegó al LLM con sus fragmentos resueltos contra el modelo (ya conoce algoritmos)
        String prompt = PROMPTS_TUTOR.stream().filter(p -> p.contains("¿Cómo declaro una variable?")).reduce((a, b) -> b).orElseThrow();
        assertTrue(prompt.contains("Relaciona las variables con los datos"), prompt);
        assertFalse(prompt.contains("Antes de profundizar"), prompt);
        assertFalse(prompt.contains("<!--"), prompt);
    }

    @Test
    void unaConsultaLentaDevuelve504YLaSiguienteRespondeSinMezclarse() throws Exception {
        COMPUERTA.set(new CountDownLatch(1));
        long inicio = System.nanoTime();
        HttpResponse<String> lenta;
        try {
            lenta = post("/consultas", "{\"studentId\":\"est-lento\",\"question\":\"¿Qué es un algoritmo?\"}");
        } finally {
            liberarCompuerta();
        }
        assertEquals(504, lenta.statusCode(), lenta.body());
        assertTrue(MAPPER.readTree(lenta.body()).path("error").isTextual());
        assertTrue(Duration.ofNanos(System.nanoTime() - inicio).toMillis() >= TIMEOUT_MS - 250);

        HttpResponse<String> siguiente = post("/consultas", "{\"studentId\":\"est-lento\",\"question\":\"¿Cómo declaro una variable?\"}");
        assertEquals(200, siguiente.statusCode(), siguiente.body());
        JsonNode c = MAPPER.readTree(siguiente.body());
        verificarFormaC1(c);
        assertEquals("variables", c.path("concept").path("id").asText(), "la respuesta tardía de la consulta anterior no se filtra");
        assertEquals(RESPUESTA_TUTOR, c.path("answer").asText());

        // La consulta abandonada no registró estudio: algoritmos sigue bueno y desconocido
        verificarConcepto(c, "algoritmos", "bueno", false, List.of());
        // variables era malo: se registró como duda (visitado sin conocimiento) y sigue siendo malo
        verificarConcepto(c, "variables", "malo", false, List.of("algoritmos"));
        assertTrue(hayTraza(c, "modelo-estudiante", "execute", "REGISTRAR_DUDA|variables"), c.path("trace").toString());
        assertEquals("SUGERIR_PRERREQUISITO", c.path("action").asText());
        assertEquals("algoritmos", c.path("recommendation").path("conceptId").asText());
    }

    @Test
    void consultaCanceladaNoHacePeticionesLlmEnPaso6() throws Exception {
        java.lang.reflect.Field fRegistro = Entorno.class.getDeclaredField("registro");
        fRegistro.setAccessible(true);
        @SuppressWarnings("unchecked")
        java.util.Map<String, Agentes.BDIAgent> agentes = (java.util.Map<String, Agentes.BDIAgent>) fRegistro.get(entorno);
        Agentes.AgenteOrientador orientador = (Agentes.AgenteOrientador) agentes.get("orientador");
        assertNotNull(orientador);

        Agentes.Consulta consulta = new Agentes.Consulta("est-canc-paso6", "¿Qué es un algoritmo?", null, null);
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
                "{\"studentId\":\"est-concurrente-1\",\"question\":\"¿Qué es un algoritmo?\"}",
                "{\"studentId\":\"est-concurrente-2\",\"question\":\"¿Cómo se define una variable?\"}",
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
                assertFalse(conocidos.contains("variables"), "Fuga: est-concurrente-1 no debe conocer 'variables'");
            } else if ("est-concurrente-2".equals(st)) {
                assertFalse(conocidos.contains("algoritmos"), "Fuga: est-concurrente-2 no debe conocer 'algoritmos'");
            } else if ("est-concurrente-3".equals(st)) {
                assertFalse(conocidos.contains("algoritmos"), "Fuga: est-concurrente-3 no debe conocer 'algoritmos'");
                assertFalse(conocidos.contains("variables"), "Fuga: est-concurrente-3 no debe conocer 'variables'");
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
            if (compuertaRegistro != null && usuario.contains("REGISTRAR_ESTUDIO")) {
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
                if (pregunta.contains("variable")) {
                    return "IDENTIFICAR_CONCEPTO|variables";
                }
                if (pregunta.contains("algoritmo")) {
                    return "IDENTIFICAR_CONCEPTO|algoritmos";
                }
                return "IDENTIFICAR_CONCEPTO|ninguno";
            }
            if (formato.contains("REGISTRAR_ESTUDIO")) {
                Matcher m = Pattern.compile("el id '([A-Za-z0-9_-]+)'").matcher(formato);
                return m.find() ? "REGISTRAR_ESTUDIO|" + m.group(1) : "ERROR";
            }
            if (formato.contains("RECOMENDAR_CONCEPTO")) {
                return "RECOMENDAR_CONCEPTO|variables";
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
        assertTrue(concepto.isNull() || (concepto.path("id").isTextual() && concepto.path("name").isTextual()), concepto.toString());
        assertTrue(Set.of("RECOMENDAR_CONCEPTO", "SUGERIR_PRERREQUISITO", "RESPONDER").contains(c.path("action").asText()));
        JsonNode rec = c.path("recommendation");
        assertTrue(rec.isNull() || (rec.path("conceptId").isTextual() && rec.path("name").isTextual() && rec.path("reason").isTextual()), rec.toString());
        assertEquals(c.path("action").asText().equals("RESPONDER"), rec.isNull());
        assertEquals(8, c.path("concepts").size());
        for (JsonNode k : c.path("concepts")) {
            assertTrue(k.path("id").isTextual() && k.path("name").isTextual(), k.toString());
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
