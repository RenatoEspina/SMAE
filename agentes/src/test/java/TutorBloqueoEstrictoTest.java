import Pruebas.Http;
import Pruebas.ServidorHttpStub;
import Pruebas.ServidorHttpStub.Respuesta;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.net.http.HttpResponse;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Pruebas de integración del bloqueo estricto (S1): un concepto {@code malo} no se explica,
 * no invoca RAG ni el LLM de respuesta, y antes de bloquear una coincidencia léxica {@code malo}
 * el tutor la confirma con el LLM.
 */
class TutorBloqueoEstrictoTest {

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String RESPUESTA_LLM = "Explicación normal del tutor (LLM simulado).";
    private static final String CUERPO_RAG = """
            {"context":"[1] Apuntes.pdf p.2: Fragmento de referencia del curso.",
             "sources":[{"documentId":"doc-1","documentName":"Apuntes.pdf","page":2,"chunkId":"c-1",
                         "snippet":"Fragmento de referencia del curso.","score":0.88,"lexicalScore":0.5}],
             "embeddingUsed":true,"truncated":false,"strategy":"rag","scope":"part","partId":"unidad-1"}""";

    @Test
    void preguntaSobreConceptoMaloRedirigeSinLlmDeRespuestaNiRag(@TempDir Path dataDir) throws Exception {
        try (ServidorHttpStub llm = ServidorHttpStub.iniciar(TutorBloqueoEstrictoTest::responderLlm);
             ServidorHttpStub gestor = ServidorHttpStub.iniciar(s -> Respuesta.json(CUERPO_RAG))) {

            Entorno entorno = iniciarEntorno(llm, gestor, dataDir);
            try {
                String url = "http://127.0.0.1:" + entorno.puertoHttp();
                Http.esperarSalud(url, Duration.ofSeconds(10));

                // 1. Concepto malo con un prerrequisito faltante bueno (tipos-control-consola -> plataforma-java-compilacion)
                int llmAntes = llm.solicitudes().size();
                int ragAntes = gestor.solicitudes().size();
                HttpResponse<String> r1 = Http.post(url + "/consultas",
                        "{\"studentId\":\"est-bloq\",\"question\":\"¿Qué tipos primitivos existen?\",\"workspaceId\":\"ws-1\"}");
                assertEquals(200, r1.statusCode(), r1.body());

                JsonNode c1 = JSON.readTree(r1.body());
                assertEquals("tipos-control-consola", c1.path("concept").path("id").asText());
                String answer1 = c1.path("answer").asText();
                assertNotEquals(RESPUESTA_LLM, answer1, "Un tema bloqueado no debe devolverse explicado por el LLM");
                assertTrue(answer1.toLowerCase().contains("bloqueado"), "La redirección debe indicar que el tema está bloqueado: " + answer1);
                assertTrue(answer1.contains("Plataforma Java, bytecode y main"),
                        "La redirección debe nombrar el prerrequisito faltante por su nombre legible: " + answer1);
                assertTrue(answer1.contains("«Recomendado»"),
                        "La redirección debe apuntar al panel de progreso y no depender de una tarjeta: " + answer1);

                assertFalse(c1.path("ragUsed").asBoolean(), "Un tema bloqueado no debe usar RAG");
                assertEquals(0, c1.path("sources").size(), "Un tema bloqueado debe devolver sources vacío");
                assertEquals(ragAntes, gestor.solicitudes().size(), "No debe llegar ninguna petición al stub RAG");

                List<ServidorHttpStub.Solicitud> llamadas1 = llm.solicitudes().subList(llmAntes, llm.solicitudes().size());
                assertEquals(0, contarLlamadasRespuestaTutor(llamadas1),
                        "No debe llegar ninguna petición de respuesta (answerLlm) al stub LLM");
                assertEquals(4, llamadas1.size(),
                        "Una consulta bloqueada debe hacer 4 llamadas LLM: 2 de confirmación del tutor y 2 del orientador");

                assertTrue(hayTraza(c1, "tutor", "execute", "bloqueado"),
                        "La traza del tutor debe registrar que el tema fue bloqueado: " + c1.path("trace"));
                assertTrue(hayTraza(c1, "modelo-estudiante", "execute", "REGISTRAR_DUDA|tipos-control-consola"),
                        "Preguntar por un tema bloqueado debe seguir registrando REGISTRAR_DUDA: " + c1.path("trace"));
                assertEquals("SUGERIR_PRERREQUISITO", c1.path("action").asText());
                assertEquals("plataforma-java-compilacion", c1.path("recommendation").path("conceptId").asText());
                verificarConcepto(c1, "tipos-control-consola", "malo", false);

                // 2. Concepto malo con múltiples prerrequisitos faltantes (Singleton -> patrones-gof-creacionales)
                int llmAntes2 = llm.solicitudes().size();
                int ragAntes2 = gestor.solicitudes().size();
                HttpResponse<String> r2 = Http.post(url + "/consultas",
                        "{\"studentId\":\"est-bloq\",\"question\":\"¿Cómo implemento un Singleton?\",\"workspaceId\":\"ws-1\"}");
                assertEquals(200, r2.statusCode(), r2.body());

                JsonNode c2 = JSON.readTree(r2.body());
                assertEquals("patrones-gof-creacionales", c2.path("concept").path("id").asText());
                String answer2 = c2.path("answer").asText();
                assertTrue(answer2.toLowerCase().contains("bloqueado"), answer2);
                assertTrue(answer2.contains("Perspectivas OO y tipos de encapsulamiento"), answer2);
                assertTrue(answer2.contains("Sustitución de Liskov (LSP) e Inversión de Dependencia (DIP)"), answer2);
                assertFalse(c2.path("ragUsed").asBoolean());
                assertEquals(0, c2.path("sources").size());
                assertEquals(ragAntes2, gestor.solicitudes().size());
                List<ServidorHttpStub.Solicitud> llamadas2 = llm.solicitudes().subList(llmAntes2, llm.solicitudes().size());
                assertEquals(0, contarLlamadasRespuestaTutor(llamadas2));
                assertTrue(hayTraza(c2, "modelo-estudiante", "execute", "REGISTRAR_DUDA|patrones-gof-creacionales"));
                verificarConcepto(c2, "patrones-gof-creacionales", "malo", false);
            } finally {
                entorno.detener();
            }
        }
    }

    @Test
    void conLlmCaidoConceptoMaloRedirigeSinExplicarNiRag(@TempDir Path dataDir) throws Exception {
        try (ServidorHttpStub llmCaido = ServidorHttpStub.iniciar(s -> new Respuesta(500, "{\"error\":\"llm caido\"}"));
             ServidorHttpStub gestor = ServidorHttpStub.iniciar(s -> Respuesta.json(CUERPO_RAG))) {

            Entorno entorno = iniciarEntorno(llmCaido, gestor, dataDir);
            try {
                String url = "http://127.0.0.1:" + entorno.puertoHttp();
                Http.esperarSalud(url, Duration.ofSeconds(10));

                HttpResponse<String> r = Http.post(url + "/consultas",
                        "{\"studentId\":\"est-caido\",\"question\":\"¿Qué tipos primitivos existen?\",\"workspaceId\":\"ws-1\"}");
                assertEquals(200, r.statusCode(), r.body());

                JsonNode c = JSON.readTree(r.body());
                assertEquals("tipos-control-consola", c.path("concept").path("id").asText(),
                        "Si el LLM no está disponible, se conserva la identificación léxica");
                String answer = c.path("answer").asText();
                assertTrue(answer.toLowerCase().contains("bloqueado"), answer);
                assertTrue(answer.contains("Plataforma Java, bytecode y main"), answer);
                assertTrue(answer.contains("«Recomendado»"), answer);
                assertFalse(answer.contains("Guía del curso sobre"),
                        "Con el LLM caído un concepto malo no debe explicar la guía: " + answer);

                assertFalse(c.path("ragUsed").asBoolean());
                assertEquals(0, c.path("sources").size());
                assertEquals(0, gestor.solicitudes().size(), "No debe llamar a RAG cuando el concepto es malo");
                assertEquals(0, contarLlamadasRespuestaTutor(llmCaido.solicitudes()),
                        "No debe llamar a answerLlm cuando el concepto es malo");

                assertTrue(hayTraza(c, "modelo-estudiante", "execute", "REGISTRAR_DUDA|tipos-control-consola"));
                assertEquals("SUGERIR_PRERREQUISITO", c.path("action").asText());
                assertEquals("plataforma-java-compilacion", c.path("recommendation").path("conceptId").asText());
            } finally {
                entorno.detener();
            }
        }
    }

    @Test
    void conLlmActivoQueDevuelveIdInvalidoSeConservaLaCoincidenciaLexicaMala(@TempDir Path dataDir) throws Exception {
        try (ServidorHttpStub llm = ServidorHttpStub.iniciar(TutorBloqueoEstrictoTest::responderLlmConIdentificacionInvalida);
             ServidorHttpStub gestor = ServidorHttpStub.iniciar(s -> Respuesta.json(CUERPO_RAG))) {

            Entorno entorno = iniciarEntorno(llm, gestor, dataDir);
            try {
                String url = "http://127.0.0.1:" + entorno.puertoHttp();
                Http.esperarSalud(url, Duration.ofSeconds(10));

                // El primer estudiante recibe un id fuera del dominio; el segundo, texto basura.
                for (String estudiante : List.of("est-id-invalido", "est-id-basura")) {
                    modoIdentificacion = estudiante.equals("est-id-invalido") ? "IDENTIFICAR_CONCEPTO|concepto-que-no-existe" : "texto sin formato alguno";
                    int llmAntes = llm.solicitudes().size();
                    HttpResponse<String> r = Http.post(url + "/consultas",
                            "{\"studentId\":\"" + estudiante + "\",\"question\":\"¿Qué tipos primitivos existen?\",\"workspaceId\":\"ws-1\"}");
                    assertEquals(200, r.statusCode(), r.body());

                    JsonNode c = JSON.readTree(r.body());
                    assertEquals("tipos-control-consola", c.path("concept").path("id").asText(),
                            "Un id inválido del LLM no debe reemplazar la coincidencia léxica mala");
                    String answer = c.path("answer").asText();
                    assertTrue(answer.toLowerCase().contains("bloqueado"), answer);
                    assertTrue(answer.contains("«Recomendado»"), answer);
                    assertFalse(c.path("ragUsed").asBoolean());
                    assertEquals(0, c.path("sources").size());
                    List<ServidorHttpStub.Solicitud> llamadas = llm.solicitudes().subList(llmAntes, llm.solicitudes().size());
                    assertEquals(0, contarLlamadasRespuestaTutor(llamadas));
                }
                assertEquals(0, gestor.solicitudes().size(), "No debe llamar a RAG cuando el concepto es malo");
            } finally {
                modoIdentificacion = null;
                entorno.detener();
            }
        }
    }

    private static volatile String modoIdentificacion;

    private static Respuesta responderLlmConIdentificacionInvalida(ServidorHttpStub.Solicitud s) {
        try {
            JsonNode payload = JSON.readTree(s.cuerpo());
            String sistema = payload.path("messages").get(0).path("content").asText();
            String usuario = payload.path("messages").get(1).path("content").asText();
            if (sistema.contains("módulo PLAN") && usuario.contains("[FORMATO DE PLAN]:")
                    && usuario.substring(usuario.indexOf("[FORMATO DE PLAN]:")).contains("IDENTIFICAR_CONCEPTO")) {
                return Respuesta.json(JSON.createObjectNode().set("choices", JSON.createArrayNode().add(
                        JSON.createObjectNode().set("message", JSON.createObjectNode().put("content", modoIdentificacion)))).toString());
            }
        } catch (Exception e) {
            return new Respuesta(500, "{\"error\":\"stub\"}");
        }
        return responderLlm(s);
    }

    @Test
    void coincidenciaLexicaMalaCorregidaPorLlmABuenoRespondeNormalmente(@TempDir Path dataDir) throws Exception {
        try (ServidorHttpStub llm = ServidorHttpStub.iniciar(TutorBloqueoEstrictoTest::responderLlm);
             ServidorHttpStub gestor = ServidorHttpStub.iniciar(s -> Respuesta.json(CUERPO_RAG))) {

            Entorno entorno = iniciarEntorno(llm, gestor, dataDir);
            try {
                String url = "http://127.0.0.1:" + entorno.puertoHttp();
                Http.esperarSalud(url, Duration.ofSeconds(10));

                // Desbloquear plataforma-java-compilacion y tipos-control-consola para que clases-atributos-visibilidad sea bueno
                // mientras uml-clases-asociaciones sigue siendo malo.
                assertEquals(200, Http.post(url + "/consultas",
                        "{\"studentId\":\"est-corr\",\"question\":\"¿Qué es el bytecode de Java?\"}").statusCode());
                assertEquals(200, Http.post(url + "/consultas",
                        "{\"studentId\":\"est-corr\",\"question\":\"¿Qué tipos primitivos existen?\"}").statusCode());

                int llmAntes = llm.solicitudes().size();
                int ragAntes = gestor.solicitudes().size();
                // Léxicamente "¿Cuál es la diferencia entre una clase y un objeto?" coincide con uml-clases-asociaciones (malo).
                // El LLM la corrige a clases-atributos-visibilidad (bueno), por lo que debe responderse normalmente.
                HttpResponse<String> r = Http.post(url + "/consultas",
                        "{\"studentId\":\"est-corr\",\"question\":\"¿Cuál es la diferencia entre una clase y un objeto?\",\"workspaceId\":\"ws-1\"}");
                assertEquals(200, r.statusCode(), r.body());

                JsonNode c = JSON.readTree(r.body());
                assertEquals("clases-atributos-visibilidad", c.path("concept").path("id").asText(),
                        "La confirmación del LLM debe prevalecer sobre la coincidencia léxica mala");
                assertEquals(RESPUESTA_LLM, c.path("answer").asText());
                assertTrue(c.path("ragUsed").asBoolean());
                assertEquals(1, c.path("sources").size());
                assertEquals(ragAntes + 1, gestor.solicitudes().size());
                JsonNode cuerpoRag = JSON.readTree(gestor.solicitudes().get(ragAntes).cuerpo());
                assertEquals("unidad-2", cuerpoRag.path("partId").asText());

                List<ServidorHttpStub.Solicitud> llamadas = llm.solicitudes().subList(llmAntes, llm.solicitudes().size());
                assertEquals(1, contarLlamadasRespuestaTutor(llamadas));
                assertEquals(5, llamadas.size(),
                        "Confirmar coincidencia léxica mala corregida a bueno usa 5 llamadas LLM (2 tutor id + 1 respuesta + 2 orientador)");
                assertTrue(hayTraza(c, "modelo-estudiante", "execute", "REGISTRAR_ESTUDIO|clases-atributos-visibilidad"));
                verificarConcepto(c, "clases-atributos-visibilidad", "neutral", true);
            } finally {
                entorno.detener();
            }
        }
    }

    @Test
    void preguntaSobreConceptoBuenoYNeutralMantieneRespuestaConLlmYRagSinLlamadasExtra(@TempDir Path dataDir) throws Exception {
        try (ServidorHttpStub llm = ServidorHttpStub.iniciar(TutorBloqueoEstrictoTest::responderLlm);
             ServidorHttpStub gestor = ServidorHttpStub.iniciar(s -> Respuesta.json(CUERPO_RAG))) {

            Entorno entorno = iniciarEntorno(llm, gestor, dataDir);
            try {
                String url = "http://127.0.0.1:" + entorno.puertoHttp();
                Http.esperarSalud(url, Duration.ofSeconds(10));

                // 1. Concepto bueno con coincidencia léxica: 3 llamadas LLM, RAG usado, SISTEMA_TUTOR actualizado
                int llmAntes1 = llm.solicitudes().size();
                int ragAntes1 = gestor.solicitudes().size();
                HttpResponse<String> r1 = Http.post(url + "/consultas",
                        "{\"studentId\":\"est-bueno\",\"question\":\"¿Qué es el bytecode de Java?\",\"workspaceId\":\"ws-1\"}");
                assertEquals(200, r1.statusCode(), r1.body());

                JsonNode c1 = JSON.readTree(r1.body());
                assertEquals("plataforma-java-compilacion", c1.path("concept").path("id").asText());
                assertEquals(RESPUESTA_LLM, c1.path("answer").asText());
                assertTrue(c1.path("ragUsed").asBoolean());
                assertEquals(1, c1.path("sources").size());
                assertEquals(ragAntes1 + 1, gestor.solicitudes().size());

                List<ServidorHttpStub.Solicitud> llamadas1 = llm.solicitudes().subList(llmAntes1, llm.solicitudes().size());
                assertEquals(3, llamadas1.size(), "Una coincidencia léxica buena no debe agregar llamadas LLM de identificación");
                assertEquals(1, contarLlamadasRespuestaTutor(llamadas1));
                String sistemaTutor = sistemaDeRespuestaTutor(llamadas1);
                assertFalse(sistemaTutor.contains("menciónalos brevemente antes de explicar"),
                        "SISTEMA_TUTOR no debe indicar explicar cuando faltan prerrequisitos: " + sistemaTutor);

                // 2. Mismo concepto ahora neutral con coincidencia léxica: tampoco agrega llamadas LLM
                int llmAntes2 = llm.solicitudes().size();
                HttpResponse<String> r2 = Http.post(url + "/consultas",
                        "{\"studentId\":\"est-bueno\",\"question\":\"¿Qué es el bytecode de Java?\",\"workspaceId\":\"ws-1\"}");
                assertEquals(200, r2.statusCode(), r2.body());
                JsonNode c2 = JSON.readTree(r2.body());
                assertEquals(RESPUESTA_LLM, c2.path("answer").asText());
                assertTrue(c2.path("ragUsed").asBoolean());
                assertEquals(3, llm.solicitudes().size() - llmAntes2,
                        "Una coincidencia léxica neutral no debe agregar llamadas LLM de identificación");
            } finally {
                entorno.detener();
            }
        }
    }

    private static Entorno iniciarEntorno(ServidorHttpStub llm, ServidorHttpStub gestor, Path dataDir) throws Exception {
        Entorno.Configuracion cfg = new Entorno.Configuracion(
                "127.0.0.1",
                0,
                Http.puertoLibre(),
                llm.url(),
                "modelo-prueba",
                256,
                gestor.url(),
                "token-prueba",
                8,
                10_000L,
                null,
                dataDir.toString(),
                "lexica-primero");
        return Entorno.iniciar(cfg);
    }

    private static Respuesta responderLlm(ServidorHttpStub.Solicitud s) {
        try {
            JsonNode payload = JSON.readTree(s.cuerpo());
            String sistema = payload.path("messages").get(0).path("content").asText();
            String usuario = payload.path("messages").get(1).path("content").asText();
            String texto;
            if (sistema.contains("módulo ANALYZE")) {
                texto = "Análisis simulado por LLM.";
            } else if (sistema.contains("módulo PLAN")) {
                String formato = usuario.substring(usuario.indexOf("[FORMATO DE PLAN]:"));
                if (formato.contains("IDENTIFICAR_CONCEPTO")) {
                    Matcher m = Pattern.compile("«(.*?)»", Pattern.DOTALL).matcher(formato);
                    String pregunta = m.find() ? m.group(1).toLowerCase() : "";
                    if (pregunta.contains("diferencia entre una clase y un objeto")) {
                        texto = "IDENTIFICAR_CONCEPTO|clases-atributos-visibilidad";
                    } else if (pregunta.contains("singleton")) {
                        texto = "IDENTIFICAR_CONCEPTO|patrones-gof-creacionales";
                    } else if (pregunta.contains("tipo")) {
                        texto = "IDENTIFICAR_CONCEPTO|tipos-control-consola";
                    } else if (pregunta.contains("bytecode")) {
                        texto = "IDENTIFICAR_CONCEPTO|plataforma-java-compilacion";
                    } else {
                        texto = "IDENTIFICAR_CONCEPTO|ninguno";
                    }
                } else {
                    texto = "SUGERIR_PRERREQUISITO|plataforma-java-compilacion";
                }
            } else if (sistema.contains("agente TUTOR")) {
                texto = RESPUESTA_LLM;
            } else {
                texto = "Respuesta no prevista.";
            }
            return Respuesta.json(JSON.createObjectNode().set("choices", JSON.createArrayNode().add(
                    JSON.createObjectNode().set("message", JSON.createObjectNode().put("content", texto)))).toString());
        } catch (Exception e) {
            return new Respuesta(500, "{\"error\":\"stub\"}");
        }
    }

    private static long contarLlamadasRespuestaTutor(List<ServidorHttpStub.Solicitud> solicitudes) throws Exception {
        long count = 0;
        for (ServidorHttpStub.Solicitud s : solicitudes) {
            JsonNode payload = JSON.readTree(s.cuerpo());
            String sistema = payload.path("messages").get(0).path("content").asText();
            if (sistema.contains("agente TUTOR")) {
                count++;
            }
        }
        return count;
    }

    private static String sistemaDeRespuestaTutor(List<ServidorHttpStub.Solicitud> solicitudes) throws Exception {
        for (ServidorHttpStub.Solicitud s : solicitudes) {
            JsonNode payload = JSON.readTree(s.cuerpo());
            String sistema = payload.path("messages").get(0).path("content").asText();
            if (sistema.contains("agente TUTOR")) {
                return sistema;
            }
        }
        fail("No se encontró ninguna llamada de respuesta del tutor");
        return "";
    }

    private static boolean hayTraza(JsonNode c, String agente, String fase, String fragmento) {
        String buscado = fragmento.toLowerCase();
        for (JsonNode t : c.path("trace")) {
            if (agente.equals(t.path("agent").asText())
                    && fase.equals(t.path("phase").asText())
                    && t.path("text").asText().toLowerCase().contains(buscado)) {
                return true;
            }
        }
        return false;
    }

    private static void verificarConcepto(JsonNode c, String id, String claseEsperada, boolean conocidoEsperado) {
        for (JsonNode k : c.path("concepts")) {
            if (id.equals(k.path("id").asText())) {
                assertEquals(claseEsperada, k.path("linkClass").asText(), k.toString());
                assertEquals(conocidoEsperado, k.path("known").asBoolean(), k.toString());
                return;
            }
        }
        fail("No se encontró el concepto " + id);
    }
}
