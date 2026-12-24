import Pruebas.Http;
import Pruebas.ServidorHttpStub;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.net.http.HttpResponse;
import java.nio.file.Path;
import java.time.Duration;

import static org.junit.jupiter.api.Assertions.*;

class TutorIdentificacionTest {

    private static final ObjectMapper JSON = new ObjectMapper();

    @Test
    void lexicaPrimeroOmiteAnalyzeYPlanDelTutorCuandoHayCoincidenciaYUsaLlmSiNoHay(@TempDir Path dataDir) throws Exception {
        try (ServidorHttpStub llm = ServidorHttpStub.iniciar(TutorIdentificacionTest::responderLlm);
             ServidorHttpStub gestor = ServidorHttpStub.iniciar(s -> ServidorHttpStub.Respuesta.json("{\"chunks\":[],\"totalChunks\":0}"))) {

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

            Entorno entorno = Entorno.iniciar(cfg);
            try {
                String url = "http://127.0.0.1:" + entorno.puertoHttp();
                Http.esperarSalud(url, Duration.ofSeconds(10));

                // 1. Question with lexical match ("bytecode" -> "plataforma-java-compilacion"):
                // Tutor skips analyze + plan LLM calls, only calls answerLlm (1) + orientador (2) = 3 LLM calls (modelo-estudiante registration is deterministic and makes none).
                int antes = llm.solicitudes().size();
                HttpResponse<String> r1 = Http.post(url + "/consultas",
                        "{\"studentId\":\"est-lex\",\"question\":\"¿Qué es el bytecode de Java?\"}");
                assertEquals(200, r1.statusCode(), r1.body());
                int llamadasConMatch = llm.solicitudes().size() - antes;
                assertEquals(3, llamadasConMatch, "Con coincidencia léxica bajo lexica-primero deben hacerse 3 llamadas al LLM en lugar de 5");

                JsonNode body1 = JSON.readTree(r1.body());
                assertEquals("plataforma-java-compilacion", body1.path("concept").path("id").asText());
                String trazaAnalyze = buscarTraza(body1.path("trace"), "tutor", "analyze");
                String trazaPlan = buscarTraza(body1.path("trace"), "tutor", "plan");
                assertTrue(trazaAnalyze.toLowerCase().contains("léxica") && trazaAnalyze.toLowerCase().contains("sin llm"),
                        "La traza analyze del tutor debe indicar identificación léxica sin LLM: " + trazaAnalyze);
                assertTrue(trazaPlan.contains("IDENTIFICAR_CONCEPTO|plataforma-java-compilacion") && trazaPlan.toLowerCase().contains("sin llm"),
                        "La traza plan del tutor debe indicar identificación léxica sin LLM: " + trazaPlan);
                // Orientador's analyze and plan calls are unchanged (still invoke LLM).
                assertEquals("Análisis simulado por LLM.", buscarTraza(body1.path("trace"), "orientador", "analyze"));

                // 2. Question without lexical match ("Hola, ¿cómo estás?"):
                // Tutor runs LLM analyze + plan (2) + answerLlm (1) + orientador analyze + plan (2) = 5 LLM calls (no modelo-estudiante registration when concept is null).
                int antesSinMatch = llm.solicitudes().size();
                HttpResponse<String> r2 = Http.post(url + "/consultas",
                        "{\"studentId\":\"est-lex\",\"question\":\"Hola, buenos días\"}");
                assertEquals(200, r2.statusCode(), r2.body());
                int llamadasSinMatch = llm.solicitudes().size() - antesSinMatch;
                assertEquals(5, llamadasSinMatch, "Sin coincidencia léxica el tutor debe invocar analyze y plan en el LLM");
                JsonNode body2 = JSON.readTree(r2.body());
                assertEquals("Análisis simulado por LLM.", buscarTraza(body2.path("trace"), "tutor", "analyze"));
            } finally {
                entorno.detener();
            }
        }
    }

    @Test
    void modoLlmEjecutaAnalyzeYPlanDelTutorConElLlmInclusoConCoincidenciaLexica(@TempDir Path dataDir) throws Exception {
        try (ServidorHttpStub llm = ServidorHttpStub.iniciar(TutorIdentificacionTest::responderLlm);
             ServidorHttpStub gestor = ServidorHttpStub.iniciar(s -> ServidorHttpStub.Respuesta.json("{\"chunks\":[],\"totalChunks\":0}"))) {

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
                    "llm");

            Entorno entorno = Entorno.iniciar(cfg);
            try {
                String url = "http://127.0.0.1:" + entorno.puertoHttp();
                Http.esperarSalud(url, Duration.ofSeconds(10));

                int antes = llm.solicitudes().size();
                HttpResponse<String> r = Http.post(url + "/consultas",
                        "{\"studentId\":\"est-llm-mode\",\"question\":\"¿Qué es el bytecode de Java?\"}");
                assertEquals(200, r.statusCode(), r.body());
                int llamadas = llm.solicitudes().size() - antes;
                assertEquals(5, llamadas, "Bajo SMAE_TUTOR_IDENTIFICACION=llm el tutor debe ejecutar analyze y plan con el LLM (5 llamadas en total)");

                JsonNode body = JSON.readTree(r.body());
                assertEquals("Análisis simulado por LLM.", buscarTraza(body.path("trace"), "tutor", "analyze"));
            } finally {
                entorno.detener();
            }
        }
    }

    private static String buscarTraza(JsonNode trace, String agent, String phase) {
        for (JsonNode item : trace) {
            if (agent.equals(item.path("agent").asText()) && phase.equals(item.path("phase").asText())) {
                return item.path("text").asText();
            }
        }
        fail("No se encontró entrada de traza para " + agent + "/" + phase);
        return "";
    }

    private static ServidorHttpStub.Respuesta responderLlm(ServidorHttpStub.Solicitud s) {
        String cuerpo = s.cuerpo();
        String texto;
        if (cuerpo.contains("módulo ANALYZE")) {
            texto = "Análisis simulado por LLM.";
        } else if (cuerpo.contains("Responde EXCLUSIVAMENTE con el comando")) {
            if (cuerpo.contains("IDENTIFICAR_CONCEPTO")) {
                if (cuerpo.contains("bytecode")) {
                    texto = "IDENTIFICAR_CONCEPTO|plataforma-java-compilacion";
                } else {
                    texto = "IDENTIFICAR_CONCEPTO|ninguno";
                }
            } else if (cuerpo.contains("REGISTRAR_ESTUDIO")) {
                texto = "REGISTRAR_ESTUDIO|plataforma-java-compilacion";
            } else {
                texto = "RECOMENDAR_CONCEPTO|tipos-control-consola";
            }
        } else {
            texto = "Explicación del tutor.";
        }
        return ServidorHttpStub.Respuesta.json("{\"choices\":[{\"message\":{\"content\":\"" + texto + "\"}}]}");
    }
}
