package Agentes;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Map;

public class LlmClient {
    public static final String URL_POR_DEFECTO = "http://127.0.0.1:8000";
    public static final String MODELO_POR_DEFECTO = "RedHatAI/Qwen3.5-4B-quantized.w4a16";
    public static final int MAX_TOKENS_PLAN = 150;
    public static final int MAX_TOKENS_RESPUESTA_POR_DEFECTO = 512;
    public static final Duration TIMEOUT_POR_DEFECTO = Duration.ofSeconds(60);

    private final String baseUrl;
    private final String model;
    private final int maxTokensRespuesta;
    private final Duration timeout;
    private final HttpClient httpClient;
    private final ObjectMapper mapper;

    /** Lee LLM_BASE_URL, LLM_MODEL y SMAE_LLM_MAX_TOKENS_RESPUESTA, las mismas variables que el gestor. */
    public LlmClient() {
        this(System.getenv());
    }

    private LlmClient(Map<String, String> env) {
        this(leer(env, "LLM_BASE_URL", URL_POR_DEFECTO), leer(env, "LLM_MODEL", MODELO_POR_DEFECTO),
                entero(env, "SMAE_LLM_MAX_TOKENS_RESPUESTA", MAX_TOKENS_RESPUESTA_POR_DEFECTO), TIMEOUT_POR_DEFECTO);
    }

    /** Constructor inyectable (pruebas y configuración explícita de Entorno). */
    public LlmClient(String baseUrl, String model) {
        this(baseUrl, model, MAX_TOKENS_RESPUESTA_POR_DEFECTO, TIMEOUT_POR_DEFECTO);
    }

    public LlmClient(String baseUrl, String model, int maxTokensRespuesta, Duration timeout) {
        this.baseUrl = baseUrl.replaceAll("/+$", "");
        this.model = model;
        this.maxTokensRespuesta = maxTokensRespuesta;
        this.timeout = timeout;
        // Forzar HTTP_1_1 evita que Uvicorn/FastAPI en vLLM pierda el body al intentar upgrade a HTTP/2
        this.httpClient = HttpClient.newBuilder()
                .version(HttpClient.Version.HTTP_1_1)
                .connectTimeout(timeout.compareTo(Duration.ofSeconds(10)) < 0 ? timeout : Duration.ofSeconds(10))
                .build();
        this.mapper = new ObjectMapper();
    }

    public static LlmClient desdeEntorno(Map<String, String> env) {
        return new LlmClient(env);
    }

    public String getBaseUrl() {
        return baseUrl;
    }

    public String getModel() {
        return model;
    }

    public int getMaxTokensRespuesta() {
        return maxTokensRespuesta;
    }

    /** Llamada corta de MAPE-K (analyze/plan), con max_tokens 150 como en Parte 5. */
    public String askLlm(String systemPrompt, String userPrompt) {
        return complete(systemPrompt, userPrompt, MAX_TOKENS_PLAN);
    }

    /** Respuesta del tutor al estudiante, con SMAE_LLM_MAX_TOKENS_RESPUESTA tokens. */
    public String answerLlm(String systemPrompt, String userPrompt) {
        return complete(systemPrompt, userPrompt, maxTokensRespuesta);
    }

    private String complete(String systemPrompt, String userPrompt, int maxTokens) {
        try {
            ObjectNode payload = mapper.createObjectNode();
            payload.put("model", model);
            payload.put("temperature", 0.1);
            payload.put("max_tokens", maxTokens);

            // Desactivar el bloque <think> en Qwen3.5 para obtener respuestas directas y rápidas
            ObjectNode chatTemplateKwargs = payload.putObject("chat_template_kwargs");
            chatTemplateKwargs.put("enable_thinking", false);

            ArrayNode messages = payload.putArray("messages");

            ObjectNode sysMsg = messages.addObject();
            sysMsg.put("role", "system");
            sysMsg.put("content", systemPrompt);

            ObjectNode usrMsg = messages.addObject();
            usrMsg.put("role", "user");
            usrMsg.put("content", userPrompt);

            String requestBody = mapper.writeValueAsString(payload);

            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create(baseUrl + "/v1/chat/completions"))
                    .version(HttpClient.Version.HTTP_1_1)
                    .timeout(timeout)
                    .header("Content-Type", "application/json; charset=utf-8")
                    .POST(HttpRequest.BodyPublishers.ofString(requestBody, StandardCharsets.UTF_8))
                    .build();

            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            if (response.statusCode() == 200) {
                JsonNode choices = mapper.readTree(response.body()).path("choices");
                if (choices.isArray() && !choices.isEmpty()) {
                    String content = choices.get(0).path("message").path("content").asText("");
                    // Limpiar etiquetas <think> en caso de que el modelo las incluya de todos modos
                    return content.replaceAll("(?s)<think>.*?</think>", "").trim();
                }
                System.err.println("[LLM Error]: respuesta sin 'choices': " + response.body());
            } else {
                System.err.println("[LLM Error HTTP " + response.statusCode() + "]: " + response.body());
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            System.err.println("[LLM Exception]: llamada interrumpida");
        } catch (Exception e) {
            System.err.println("[LLM Exception]: No se pudo conectar a vLLM en " + baseUrl + " (" + e + ")");
        }
        return "ERROR";
    }

    static String leer(Map<String, String> env, String nombre, String porDefecto) {
        String valor = env.get(nombre);
        return valor == null || valor.isBlank() ? porDefecto : valor.trim();
    }

    static int entero(Map<String, String> env, String nombre, int porDefecto) {
        String valor = env.get(nombre);
        if (valor == null || valor.isBlank()) {
            return porDefecto;
        }
        try {
            int n = Integer.parseInt(valor.trim());
            if (n <= 0) {
                throw new NumberFormatException();
            }
            return n;
        } catch (NumberFormatException e) {
            throw new IllegalArgumentException(nombre + " debe ser un entero positivo (valor recibido: '" + valor + "')");
        }
    }
}
