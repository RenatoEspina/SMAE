package Agentes;

import Pruebas.ServidorHttpStub;
import Pruebas.ServidorHttpStub.Respuesta;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class LlmClientTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();

    private static String completion(String contenido) {
        return MAPPER.createObjectNode().set("choices", MAPPER.createArrayNode().add(
                MAPPER.createObjectNode().set("message", MAPPER.createObjectNode().put("content", contenido)))).toString();
    }

    @Test
    void askLlmEnviaElPayloadDeParte5YLimpiaThink() throws Exception {
        try (ServidorHttpStub llm = ServidorHttpStub.iniciar(s -> Respuesta.json(completion("<think>razonando</think> PLAN|x ")))) {
            LlmClient cliente = new LlmClient(llm.url() + "/", "modelo-prueba");
            assertEquals("PLAN|x", cliente.askLlm("sistema", "usuario"));

            ServidorHttpStub.Solicitud s = llm.solicitudes().getFirst();
            assertEquals("/v1/chat/completions", s.ruta());
            JsonNode payload = MAPPER.readTree(s.cuerpo());
            assertEquals("modelo-prueba", payload.path("model").asText());
            assertEquals(0.1, payload.path("temperature").asDouble());
            assertEquals(150, payload.path("max_tokens").asInt());
            assertFalse(payload.path("chat_template_kwargs").path("enable_thinking").asBoolean(true));
            assertEquals("system", payload.path("messages").get(0).path("role").asText());
            assertEquals("sistema", payload.path("messages").get(0).path("content").asText());
            assertEquals("user", payload.path("messages").get(1).path("role").asText());
        }
    }

    @Test
    void laRespuestaDelTutorUsaSuPropioLimiteDeTokens() throws Exception {
        try (ServidorHttpStub llm = ServidorHttpStub.iniciar(s -> Respuesta.json(completion("respuesta")))) {
            new LlmClient(llm.url(), "m", 300, Duration.ofSeconds(5)).answerLlm("s", "u");
            new LlmClient(llm.url(), "m").answerLlm("s", "u");
            assertEquals(300, MAPPER.readTree(llm.solicitudes().get(0).cuerpo()).path("max_tokens").asInt());
            assertEquals(512, MAPPER.readTree(llm.solicitudes().get(1).cuerpo()).path("max_tokens").asInt());
        }
    }

    @Test
    void unFalloHttpDevuelveErrorSinLanzar() {
        try (ServidorHttpStub llm = ServidorHttpStub.iniciar(s -> new Respuesta(500, "{\"error\":\"caído\"}"))) {
            assertEquals("ERROR", new LlmClient(llm.url(), "m").askLlm("s", "u"));
        }
        try (ServidorHttpStub llm = ServidorHttpStub.iniciar(s -> Respuesta.json("{\"choices\":[]}"))) {
            assertEquals("ERROR", new LlmClient(llm.url(), "m").askLlm("s", "u"), "respuesta sin choices");
        }
        assertEquals("ERROR", new LlmClient("http://127.0.0.1:1", "m").askLlm("s", "u"), "servidor inalcanzable");
    }

    @Test
    void unaRespuestaLentaSeCortaPorTiempo() {
        try (ServidorHttpStub llm = ServidorHttpStub.iniciar(s -> {
            try {
                Thread.sleep(3000);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            return Respuesta.json(completion("tarde"));
        })) {
            long inicio = System.nanoTime();
            assertEquals("ERROR", new LlmClient(llm.url(), "m", 512, Duration.ofMillis(300)).askLlm("s", "u"));
            assertTrue(Duration.ofNanos(System.nanoTime() - inicio).toMillis() < 2500);
        }
    }

    @Test
    void lasVariablesDeEntornoTienenLosValoresPorDefectoDelGestor() {
        LlmClient porDefecto = LlmClient.desdeEntorno(Map.of());
        assertEquals("http://127.0.0.1:8000", porDefecto.getBaseUrl());
        assertEquals("RedHatAI/Qwen3.5-4B-quantized.w4a16", porDefecto.getModel());
        assertEquals(512, porDefecto.getMaxTokensRespuesta());
        LlmClient configurado = LlmClient.desdeEntorno(Map.of(
                "LLM_BASE_URL", "http://otro:9000/", "LLM_MODEL", "x", "SMAE_LLM_MAX_TOKENS_RESPUESTA", "64"));
        assertEquals("http://otro:9000", configurado.getBaseUrl());
        assertEquals("x", configurado.getModel());
        assertEquals(64, configurado.getMaxTokensRespuesta());
    }
}
