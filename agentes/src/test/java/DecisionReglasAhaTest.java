import Pruebas.Http;
import Pruebas.ServidorHttpStub;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.net.http.HttpResponse;
import java.nio.file.Path;
import java.time.Duration;

import static org.junit.jupiter.api.Assertions.*;

/**
 * SMAE_DECISION_AHA=reglas-primero: el orientador omite analyze y plan con el LLM cuando la regla AHA
 * ya decide, y la traza conserva las cuatro fases MAPE-K. El modelo-estudiante registra siempre con la
 * regla AHA, sin LLM, en cualquier modo.
 */
class DecisionReglasAhaTest {

    private static final ObjectMapper JSON = new ObjectMapper();

    @Test
    void reglasPrimeroOmiteLasLlamadasQueLaReglaAhaYaDecide(@TempDir Path dataDir) throws Exception {
        try (ServidorHttpStub llm = ServidorHttpStub.iniciar(DecisionReglasAhaTest::responderLlm);
             ServidorHttpStub gestor = ServidorHttpStub.iniciar(s -> ServidorHttpStub.Respuesta.json("{\"chunks\":[],\"totalChunks\":0}"))) {

            Entorno entorno = Entorno.iniciar(configuracion(llm, gestor, dataDir, "reglas-primero"));
            try {
                String url = "http://127.0.0.1:" + entorno.puertoHttp();
                Http.esperarSalud(url, Duration.ofSeconds(10));

                // 1. Concepto bueno con otros conceptos buenos para elegir: modelo-estudiante registra el estudio
                // por regla (0 llamadas) y el orientador elige con el LLM (2). Tutor léxico: solo la respuesta (1).
                int antes = llm.solicitudes().size();
                HttpResponse<String> r1 = Http.post(url + "/consultas",
                        "{\"studentId\":\"est-reglas\",\"question\":\"¿Qué es el bytecode de Java?\"}");
                assertEquals(200, r1.statusCode(), r1.body());
                assertEquals(3, llm.solicitudes().size() - antes, "Con reglas-primero deben hacerse 3 llamadas al LLM: 1 del tutor y 2 del orientador");

                JsonNode c1 = JSON.readTree(r1.body());
                assertEquals("plataforma-java-compilacion", c1.path("concept").path("id").asText());
                assertTrue(traza(c1, "modelo-estudiante", "analyze").contains("regla AHA sin LLM"), c1.path("trace").toString());
                assertTrue(traza(c1, "modelo-estudiante", "plan").startsWith("REGISTRAR_ESTUDIO|plataforma-java-compilacion"),
                        c1.path("trace").toString());
                assertTrue(trazaContiene(c1, "modelo-estudiante", "execute", "REGISTRAR_ESTUDIO|plataforma-java-compilacion"),
                        c1.path("trace").toString());
                assertEquals("Análisis simulado por LLM.", traza(c1, "orientador", "analyze"));
                assertEquals("RECOMENDAR_CONCEPTO", c1.path("action").asText());
                assertEquals("tipos-control-consola", c1.path("recommendation").path("conceptId").asText());

                // 2. Concepto malo con un prerrequisito bueno: el tutor confirma con el LLM el concepto bloqueado que
                // eligió la coincidencia léxica (analyze y plan, 2 llamadas) y responde con la redirección sin LLM;
                // modelo-estudiante registra la duda y el orientador sugiere el prerrequisito, ambos por regla.
                int antesMalo = llm.solicitudes().size();
                HttpResponse<String> r2 = Http.post(url + "/consultas",
                        "{\"studentId\":\"est-reglas-2\",\"question\":\"¿Qué tipos primitivos existen?\"}");
                assertEquals(200, r2.statusCode(), r2.body());
                assertEquals(2, llm.solicitudes().size() - antesMalo, "Con el concepto malo solo debe llamarse al LLM para confirmar el concepto bloqueado");

                JsonNode c2 = JSON.readTree(r2.body());
                assertEquals("tipos-control-consola", c2.path("concept").path("id").asText());
                assertTrue(trazaContiene(c2, "modelo-estudiante", "execute", "REGISTRAR_DUDA|tipos-control-consola"), c2.path("trace").toString());
                assertTrue(traza(c2, "orientador", "analyze").contains("regla AHA sin LLM"), c2.path("trace").toString());
                assertTrue(traza(c2, "orientador", "plan").startsWith("SUGERIR_PRERREQUISITO|plataforma-java-compilacion"),
                        c2.path("trace").toString());
                assertEquals("SUGERIR_PRERREQUISITO", c2.path("action").asText());
                assertEquals("plataforma-java-compilacion", c2.path("recommendation").path("conceptId").asText());
                assertFalse(trazaContiene(c2, "orientador", "execute", "Alineación BDIS"), "la regla no es un ajuste del plan");
            } finally {
                entorno.detener();
            }
        }
    }

    @Test
    void modoLlmConservaElCicloMapekCompletoEnElOrientador(@TempDir Path dataDir) throws Exception {
        try (ServidorHttpStub llm = ServidorHttpStub.iniciar(DecisionReglasAhaTest::responderLlm);
             ServidorHttpStub gestor = ServidorHttpStub.iniciar(s -> ServidorHttpStub.Respuesta.json("{\"chunks\":[],\"totalChunks\":0}"))) {

            Entorno entorno = Entorno.iniciar(configuracion(llm, gestor, dataDir, "llm"));
            try {
                String url = "http://127.0.0.1:" + entorno.puertoHttp();
                Http.esperarSalud(url, Duration.ofSeconds(10));

                int antes = llm.solicitudes().size();
                HttpResponse<String> r = Http.post(url + "/consultas",
                        "{\"studentId\":\"est-modo-llm\",\"question\":\"¿Qué es el bytecode de Java?\"}");
                assertEquals(200, r.statusCode(), r.body());
                assertEquals(3, llm.solicitudes().size() - antes,
                        "Con SMAE_DECISION_AHA=llm llaman al LLM el tutor (1) y el orientador (2); el registro sigue la regla AHA");
                JsonNode c = JSON.readTree(r.body());
                assertEquals("Análisis simulado por LLM.", traza(c, "orientador", "analyze"));
                assertTrue(traza(c, "modelo-estudiante", "analyze").contains("regla AHA sin LLM"), c.path("trace").toString());
            } finally {
                entorno.detener();
            }
        }
    }

    private static Entorno.Configuracion configuracion(ServidorHttpStub llm, ServidorHttpStub gestor, Path dataDir, String decisionAha)
            throws IOException {
        return new Entorno.Configuracion(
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
                "lexica-primero",
                decisionAha);
    }

    private static String traza(JsonNode c, String agent, String phase) {
        for (JsonNode item : c.path("trace")) {
            if (agent.equals(item.path("agent").asText()) && phase.equals(item.path("phase").asText())) {
                return item.path("text").asText();
            }
        }
        fail("No se encontró entrada de traza para " + agent + "/" + phase + ": " + c.path("trace"));
        return "";
    }

    private static boolean trazaContiene(JsonNode c, String agent, String phase, String texto) {
        for (JsonNode item : c.path("trace")) {
            if (agent.equals(item.path("agent").asText()) && phase.equals(item.path("phase").asText())
                    && item.path("text").asText().contains(texto)) {
                return true;
            }
        }
        return false;
    }

    private static ServidorHttpStub.Respuesta responderLlm(ServidorHttpStub.Solicitud s) {
        String cuerpo = s.cuerpo();
        String texto;
        if (cuerpo.contains("módulo ANALYZE")) {
            texto = "Análisis simulado por LLM.";
        } else if (cuerpo.contains("módulo PLAN")) {
            if (cuerpo.contains("REGISTRAR_ESTUDIO")) {
                texto = cuerpo.contains("plataforma-java-compilacion")
                        ? "REGISTRAR_ESTUDIO|plataforma-java-compilacion"
                        : "REGISTRAR_DUDA|tipos-control-consola";
            } else {
                texto = "RECOMENDAR_CONCEPTO|tipos-control-consola";
            }
        } else {
            texto = "Explicación del tutor.";
        }
        return ServidorHttpStub.Respuesta.json("{\"choices\":[{\"message\":{\"content\":\"" + texto + "\"}}]}");
    }
}
