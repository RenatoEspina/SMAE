package Agentes;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Cliente del endpoint RAG del gestor (contrato C2): {@code POST ${SMAE_MANAGER_URL}/api/rag/search}.
 * Nunca lanza: ante cualquier fallo devuelve un resultado sin RAG con el motivo para la traza.
 */
public class RagClient {
    public static final String URL_POR_DEFECTO = "http://127.0.0.1:3000";
    public static final Duration TIMEOUT_POR_DEFECTO = Duration.ofSeconds(30);
    private static final int MAX_CONSULTA = 4000;
    private static final List<String> CAMPOS_FUENTE = List.of("documentId", "documentName", "page", "pageEnd", "chunkId", "snippet", "score");

    /**
     * @param usado   verdadero si el gestor devolvió contexto y se usará en la respuesta
     * @param fuentes fuentes con los campos del contrato C1
     * @param motivo  explicación para la traza
     */
    public record Resultado(boolean usado, String contexto, List<JsonNode> fuentes, String motivo) {
        static Resultado sinRag(String motivo) {
            return new Resultado(false, "", List.of(), motivo);
        }
    }

    private final String managerUrl;
    private final String appToken;
    private final Duration timeout;
    private final HttpClient httpClient;
    private final ObjectMapper mapper = new ObjectMapper();

    public RagClient(String managerUrl, String appToken, Duration timeout) {
        this.managerUrl = managerUrl.replaceAll("/+$", "");
        this.appToken = appToken == null || appToken.isBlank() ? null : appToken.trim();
        this.timeout = timeout;
        this.httpClient = HttpClient.newBuilder()
                .version(HttpClient.Version.HTTP_1_1)
                .connectTimeout(timeout.compareTo(Duration.ofSeconds(10)) < 0 ? timeout : Duration.ofSeconds(10))
                .build();
    }

    /** Lee SMAE_MANAGER_URL y SMAE_APP_TOKEN. */
    public static RagClient desdeEntorno(Map<String, String> env) {
        return new RagClient(LlmClient.leer(env, "SMAE_MANAGER_URL", URL_POR_DEFECTO), env.get("SMAE_APP_TOKEN"), TIMEOUT_POR_DEFECTO);
    }

    public String getManagerUrl() {
        return managerUrl;
    }

    public Resultado buscar(String workspaceId, String consulta, List<String> documentIds) {
        return buscar(workspaceId, consulta, documentIds, null);
    }

    public Resultado buscar(String workspaceId, String consulta, List<String> documentIds, String partId) {
        if (workspaceId == null || workspaceId.isBlank()) {
            return Resultado.sinRag("Sin RAG: la consulta no indica un espacio de trabajo (workspaceId null).");
        }
        try {
            ObjectNode cuerpo = mapper.createObjectNode();
            String texto = consulta == null ? "" : consulta.strip();
            cuerpo.put("query", texto.length() > MAX_CONSULTA ? texto.substring(0, MAX_CONSULTA) : texto);
            if (documentIds != null) {
                ArrayNode ids = cuerpo.putArray("documentIds");
                documentIds.forEach(ids::add);
            }
            if (partId != null && !partId.isBlank()) {
                cuerpo.put("partId", partId.strip());
            }
            HttpRequest.Builder solicitud = HttpRequest.newBuilder()
                    .uri(URI.create(managerUrl + "/api/rag/search"))
                    .version(HttpClient.Version.HTTP_1_1)
                    .timeout(timeout)
                    .header("Content-Type", "application/json; charset=utf-8")
                    .header("x-workspace-id", workspaceId)
                    .POST(HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(cuerpo), StandardCharsets.UTF_8));
            if (appToken != null) {
                solicitud.header("Authorization", "Bearer " + appToken);
            }
            HttpResponse<String> respuesta = httpClient.send(solicitud.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            if (respuesta.statusCode() != 200) {
                String error = "";
                try {
                    error = mapper.readTree(respuesta.body()).path("error").asText("");
                } catch (Exception ignorada) {
                    // cuerpo no JSON: basta con el código
                }
                return Resultado.sinRag("Sin RAG: el gestor respondió HTTP " + respuesta.statusCode()
                        + (error.isBlank() ? "" : " (" + error + ")") + ".");
            }
            JsonNode raiz = mapper.readTree(respuesta.body());
            String contexto = raiz.path("context").asText("");
            List<JsonNode> fuentes = new ArrayList<>();
            for (JsonNode fuente : raiz.path("sources")) {
                ObjectNode filtrada = mapper.createObjectNode();
                for (String campo : CAMPOS_FUENTE) {
                    JsonNode valor = fuente.get(campo);
                    if (valor != null && !valor.isNull()) {
                        filtrada.set(campo, valor);
                    }
                }
                fuentes.add(filtrada);
            }
            String scope = textoOpcional(raiz, "scope");
            String strategy = textoOpcional(raiz, "strategy");
            String partIdRespuesta = textoOpcional(raiz, "partId");
            String partIdEfectivo = partIdRespuesta != null ? partIdRespuesta : (partId != null && !partId.isBlank() ? partId.strip() : null);
            String etiquetaAlcance = "";
            if (scope != null && strategy != null) {
                String alcance = "part".equals(scope) && partIdEfectivo != null ? scope + " " + partIdEfectivo : scope;
                etiquetaAlcance = "RAG (" + alcance + ", " + strategy + ") — ";
            }
            if (contexto.isBlank()) {
                return Resultado.sinRag(etiquetaAlcance + "Sin RAG: la búsqueda no devolvió contexto (espacio de trabajo sin documentos o sin coincidencias).");
            }
            return new Resultado(true, contexto, fuentes, etiquetaAlcance + "RAG: " + fuentes.size() + " fuente(s) recuperada(s) del espacio "
                    + workspaceId + " (embeddings: " + (raiz.path("embeddingUsed").asBoolean(false) ? "sí" : "no")
                    + ", contexto truncado: " + (raiz.path("truncated").asBoolean(false) ? "sí" : "no") + ").");
        } catch (HttpTimeoutException e) {
            return Resultado.sinRag("Sin RAG: el gestor no está disponible: no respondió dentro de " + timeout.toMillis() + " ms.");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return Resultado.sinRag("Sin RAG: la búsqueda se interrumpió.");
        } catch (Exception e) {
            return Resultado.sinRag("Sin RAG: el gestor no está disponible en " + managerUrl + " (" + e.getClass().getSimpleName() + ").");
        }
    }

    private static String textoOpcional(JsonNode nodo, String campo) {
        JsonNode v = nodo.get(campo);
        return v != null && v.isTextual() && !v.asText().isBlank() ? v.asText().strip() : null;
    }
}
