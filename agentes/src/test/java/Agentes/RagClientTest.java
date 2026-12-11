package Agentes;

import Pruebas.ServidorHttpStub;
import Pruebas.ServidorHttpStub.Respuesta;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class RagClientTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final String CUERPO_C2 = """
            {"context":"[1] Apuntes.pdf p.3: Un algoritmo es una secuencia de pasos.",
             "sources":[{"documentId":"doc-1","documentName":"Apuntes.pdf","page":3,"pageEnd":4,"chunkId":"c-7",
                         "snippet":"Un algoritmo es...","score":0.91,"lexicalScore":0.4,"semanticScore":0.8}],
             "embeddingUsed":true,"truncated":false}""";

    @Test
    void buscaEnElGestorConCabecerasYCuerpoDelContratoC2() throws Exception {
        try (ServidorHttpStub gestor = ServidorHttpStub.iniciar(s -> Respuesta.json(CUERPO_C2))) {
            RagClient cliente = new RagClient(gestor.url() + "/", "secreto", Duration.ofSeconds(5));
            RagClient.Resultado r = cliente.buscar("ws-1", "¿Qué es un algoritmo?", List.of("doc-1"));

            assertTrue(r.usado());
            assertTrue(r.contexto().contains("secuencia de pasos"));
            assertEquals(1, r.fuentes().size());
            JsonNode fuente = r.fuentes().get(0);
            assertEquals("doc-1", fuente.path("documentId").asText());
            assertEquals("Apuntes.pdf", fuente.path("documentName").asText());
            assertEquals(3, fuente.path("page").asInt());
            assertEquals(4, fuente.path("pageEnd").asInt());
            assertEquals("c-7", fuente.path("chunkId").asText());
            assertEquals(0.91, fuente.path("score").asDouble());
            assertFalse(fuente.has("lexicalScore"), "solo se pasan los campos del contrato C1");

            ServidorHttpStub.Solicitud s = gestor.solicitudes().getFirst();
            assertEquals("POST", s.metodo());
            assertEquals("/api/rag/search", s.ruta());
            assertEquals("ws-1", s.cabecera("x-workspace-id"));
            assertEquals("Bearer secreto", s.cabecera("authorization"));
            JsonNode cuerpo = MAPPER.readTree(s.cuerpo());
            assertEquals("¿Qué es un algoritmo?", cuerpo.path("query").asText());
            assertEquals("doc-1", cuerpo.path("documentIds").get(0).asText());
        }
    }

    @Test
    void sinTokenNoEnviaAuthorizationNiDocumentIdsNulos() throws Exception {
        try (ServidorHttpStub gestor = ServidorHttpStub.iniciar(s -> Respuesta.json(CUERPO_C2))) {
            new RagClient(gestor.url(), null, Duration.ofSeconds(5)).buscar("ws-1", "pregunta", null);
            ServidorHttpStub.Solicitud s = gestor.solicitudes().getFirst();
            assertNull(s.cabecera("authorization"));
            assertFalse(MAPPER.readTree(s.cuerpo()).has("documentIds"));
        }
    }

    @Test
    void sinEspacioDeTrabajoNoLlamaAlGestor() {
        try (ServidorHttpStub gestor = ServidorHttpStub.iniciar(s -> Respuesta.json(CUERPO_C2))) {
            RagClient.Resultado r = new RagClient(gestor.url(), null, Duration.ofSeconds(5)).buscar(null, "pregunta", null);
            assertFalse(r.usado());
            assertTrue(r.motivo().contains("workspaceId"), r.motivo());
            assertTrue(gestor.solicitudes().isEmpty());
        }
    }

    @Test
    void cualquierFalloDejaLaRespuestaSinRagYExplicaElMotivo() {
        try (ServidorHttpStub gestor = ServidorHttpStub.iniciar(s -> new Respuesta(401, "{\"error\":\"No autorizado\"}"))) {
            RagClient.Resultado r = new RagClient(gestor.url(), null, Duration.ofSeconds(5)).buscar("ws-1", "pregunta", null);
            assertFalse(r.usado());
            assertTrue(r.motivo().contains("401"), r.motivo());
        }
        RagClient.Resultado inalcanzable = new RagClient("http://127.0.0.1:1", null, Duration.ofSeconds(2)).buscar("ws-1", "pregunta", null);
        assertFalse(inalcanzable.usado());
        assertTrue(inalcanzable.motivo().contains("no está disponible"), inalcanzable.motivo());
        assertTrue(inalcanzable.fuentes().isEmpty());

        try (ServidorHttpStub vacio = ServidorHttpStub.iniciar(s -> Respuesta.json(
                "{\"context\":\"\",\"sources\":[],\"embeddingUsed\":false,\"truncated\":false}"))) {
            RagClient.Resultado r = new RagClient(vacio.url(), null, Duration.ofSeconds(5)).buscar("ws-1", "pregunta", null);
            assertFalse(r.usado(), "sin documentos no hay contexto que usar");
            assertTrue(r.motivo().contains("sin documentos"), r.motivo());
        }
    }

    @Test
    void enviaPartIdCuandoSeIndicaYLoOmiteCuandoEsNulo() throws Exception {
        try (ServidorHttpStub gestor = ServidorHttpStub.iniciar(s -> Respuesta.json(CUERPO_C2))) {
            RagClient cliente = new RagClient(gestor.url(), "secreto", Duration.ofSeconds(5));
            cliente.buscar("ws-1", "¿Qué es un algoritmo?", List.of("doc-1"), "unidad-1");
            cliente.buscar("ws-1", "pregunta general", null, null);

            JsonNode conParte = MAPPER.readTree(gestor.solicitudes().get(0).cuerpo());
            assertEquals("unidad-1", conParte.path("partId").asText());

            JsonNode sinParte = MAPPER.readTree(gestor.solicitudes().get(1).cuerpo());
            assertFalse(sinParte.has("partId"), "sin concepto no debe enviarse partId");
        }
    }

    @Test
    void mencionaScopeYStrategyEnLaTrazaCuandoLaRespuestaC2LosIncluye() {
        String c2ConAlcance = """
                {"context":"[1] Unidad1.pdf p.1: Algoritmo...",
                 "sources":[{"documentId":"doc-1","documentName":"Unidad1.pdf","page":1,"chunkId":"c-1","snippet":"Algoritmo..."}],
                 "embeddingUsed":true,"truncated":false,"strategy":"rag","scope":"part","partId":"unidad-1"}""";
        try (ServidorHttpStub gestor = ServidorHttpStub.iniciar(s -> Respuesta.json(c2ConAlcance))) {
            RagClient.Resultado r = new RagClient(gestor.url(), null, Duration.ofSeconds(5))
                    .buscar("ws-1", "¿Qué es un algoritmo?", null, "unidad-1");
            assertTrue(r.usado());
            assertTrue(r.motivo().contains("RAG (part unidad-1, rag)"), r.motivo());
        }

        String c2CursoCag = """
                {"context":"[1] Curso.pdf p.2: Variables...",
                 "sources":[{"documentId":"doc-2","documentName":"Curso.pdf","page":2,"chunkId":"c-2","snippet":"Variables..."}],
                 "embeddingUsed":false,"truncated":false,"strategy":"cag","scope":"course","partId":null}""";
        try (ServidorHttpStub gestor = ServidorHttpStub.iniciar(s -> Respuesta.json(c2CursoCag))) {
            RagClient.Resultado r = new RagClient(gestor.url(), null, Duration.ofSeconds(5))
                    .buscar("ws-1", "variables", null, "unidad-1");
            assertTrue(r.usado());
            assertTrue(r.motivo().contains("RAG (course, cag)"), r.motivo());
        }
    }
}
