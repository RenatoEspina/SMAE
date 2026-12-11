import Aha.AlineacionBdis;
import Pruebas.Http;
import Pruebas.ServidorHttpStub;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class PersistenciaModeloEstudianteTest {

    private static final ObjectMapper JSON = new ObjectMapper();

    @Test
    void persisteTrasEstudioDudaYReinicioYRecargaAlReiniciarElEntorno(@TempDir Path dataDir) throws Exception {
        Path archivoModelos = dataDir.resolve("modelos-estudiantes.json");
        assertFalse(Files.exists(archivoModelos), "Antes de iniciar no existe el archivo de modelos");

        try (ServidorHttpStub llm = ServidorHttpStub.iniciar(PersistenciaModeloEstudianteTest::responderLlm);
             ServidorHttpStub gestor = ServidorHttpStub.iniciar(s -> ServidorHttpStub.Respuesta.json("{\"chunks\":[],\"totalChunks\":0}"))) {

            Entorno entorno1 = iniciarEntorno(llm, gestor, dataDir, null);
            try {
                String urlPasarela = "http://127.0.0.1:" + entorno1.puertoHttp();
                Http.esperarSalud(urlPasarela, Duration.ofSeconds(10));

                // Missing file means empty models at startup.
                HttpResponse<String> inicialResp = Http.get(urlPasarela + "/estudiantes/est-persist/modelo");
                assertEquals(200, inicialResp.statusCode());
                JsonNode inicial = JSON.readTree(inicialResp.body());
                assertEquals(0, inicial.get("known").size());
                assertEquals(0, inicial.get("visited").size());
                assertEquals(0, inicial.get("log").size());

                // 1. Mutation: REGISTRAR_ESTUDIO on "plataforma-java-compilacion" (bueno -> known + visited)
                HttpResponse<String> c1 = Http.post(urlPasarela + "/consultas",
                        "{\"studentId\":\"est-persist\",\"question\":\"¿Qué es el bytecode de Java?\"}");
                assertEquals(200, c1.statusCode());
                assertTrue(Files.exists(archivoModelos), "Tras REGISTRAR_ESTUDIO debe escribirse modelos-estudiantes.json");
                assertFalse(Files.exists(dataDir.resolve("modelos-estudiantes.json.tmp")),
                        "La escritura atómica no debe dejar archivos temporales");

                JsonNode guardadoEstudio = JSON.readTree(Files.readString(archivoModelos, StandardCharsets.UTF_8));
                assertEquals(List.of("plataforma-java-compilacion"), textos(guardadoEstudio.at("/students/est-persist/known")));
                assertEquals(List.of("plataforma-java-compilacion"), textos(guardadoEstudio.at("/students/est-persist/visited")));
                assertEquals(AlineacionBdis.REGISTRAR_ESTUDIO,
                        guardadoEstudio.at("/students/est-persist/log/0/action").asText());

                // 2. Mutation: REGISTRAR_DUDA on "arreglos-matrices" (malo -> visited only, not known)
                HttpResponse<String> c2 = Http.post(urlPasarela + "/consultas",
                        "{\"studentId\":\"est-persist\",\"question\":\"Explica arreglos y matrices\"}");
                assertEquals(200, c2.statusCode());

                JsonNode guardadoDuda = JSON.readTree(Files.readString(archivoModelos, StandardCharsets.UTF_8));
                assertEquals(List.of("plataforma-java-compilacion"), textos(guardadoDuda.at("/students/est-persist/known")));
                assertEquals(List.of("plataforma-java-compilacion", "arreglos-matrices"), textos(guardadoDuda.at("/students/est-persist/visited")));
                assertEquals(2, guardadoDuda.at("/students/est-persist/log").size());
                assertEquals(AlineacionBdis.REGISTRAR_DUDA,
                        guardadoDuda.at("/students/est-persist/log/1/action").asText());

                // Add a second student so we can verify reset on one student while preserving another.
                HttpResponse<String> cOtro = Http.post(urlPasarela + "/consultas",
                        "{\"studentId\":\"est-borrar\",\"question\":\"¿Qué es el bytecode de Java?\"}");
                assertEquals(200, cOtro.statusCode());
                assertTrue(JSON.readTree(Files.readString(archivoModelos, StandardCharsets.UTF_8))
                        .at("/students/est-borrar").isObject());

                // 3. Mutation: DELETE /estudiantes/{studentId}/modelo (reset) writes the updated file.
                HttpResponse<String> reset = Http.delete(urlPasarela + "/estudiantes/est-borrar/modelo");
                assertEquals(200, reset.statusCode());
                JsonNode guardadoReset = JSON.readTree(Files.readString(archivoModelos, StandardCharsets.UTF_8));
                assertTrue(guardadoReset.at("/students/est-borrar").isMissingNode(),
                        "El estudiante reiniciado no debe quedar en modelos-estudiantes.json");
                assertTrue(guardadoReset.at("/students/est-persist").isObject(),
                        "El otro estudiante conserva su modelo persistido");
            } finally {
                entorno1.detener();
            }

            // Start a brand-new Entorno pointing to the same SMAE_DATA_DIR and verify models are loaded at start.
            Entorno entorno2 = iniciarEntorno(llm, gestor, dataDir, null);
            try {
                String url2 = "http://127.0.0.1:" + entorno2.puertoHttp();
                Http.esperarSalud(url2, Duration.ofSeconds(10));

                HttpResponse<String> recargadoResp = Http.get(url2 + "/estudiantes/est-persist/modelo");
                assertEquals(200, recargadoResp.statusCode());
                JsonNode recargado = JSON.readTree(recargadoResp.body());
                assertEquals(List.of("plataforma-java-compilacion"), textos(recargado.get("known")));
                assertEquals(List.of("plataforma-java-compilacion", "arreglos-matrices"), textos(recargado.get("visited")));
                assertEquals(2, recargado.get("log").size());
                assertEquals("plataforma-java-compilacion", recargado.get("log").get(0).get("conceptId").asText());
                assertEquals(AlineacionBdis.REGISTRAR_ESTUDIO,
                        recargado.get("log").get(0).get("action").asText());
                assertEquals("arreglos-matrices", recargado.get("log").get(1).get("conceptId").asText());
                assertEquals(AlineacionBdis.REGISTRAR_DUDA,
                        recargado.get("log").get(1).get("action").asText());

                // In the reloaded model, "tipos-control-consola" has linkClass "bueno" because "plataforma-java-compilacion" is known!
                JsonNode tipos = buscarConcepto(recargado.get("concepts"), "tipos-control-consola");
                assertEquals("bueno", tipos.get("linkClass").asText());
            } finally {
                entorno2.detener();
            }
        }
    }

    @Test
    void descartaConceptosInexistentesEnElDominioAlCargar(@TempDir Path dataDir) throws Exception {
        Path archivoModelos = dataDir.resolve("modelos-estudiantes.json");
        Files.writeString(archivoModelos, """
                {
                  "students": {
                    "est-dominio": {
                      "studentId": "est-dominio",
                      "known": ["plataforma-java-compilacion", "concepto_eliminado"],
                      "visited": ["plataforma-java-compilacion", "concepto_eliminado", "algoritmos"],
                      "log": [
                        {"conceptId": "plataforma-java-compilacion", "action": "REGISTRAR_ESTUDIO", "consultation": 1},
                        {"conceptId": "concepto_eliminado", "action": "REGISTRAR_ESTUDIO", "consultation": 2}
                      ]
                    }
                  }
                }
                """, StandardCharsets.UTF_8);

        try (ServidorHttpStub llm = ServidorHttpStub.iniciar(PersistenciaModeloEstudianteTest::responderLlm);
             ServidorHttpStub gestor = ServidorHttpStub.iniciar(s -> ServidorHttpStub.Respuesta.json("{\"chunks\":[],\"totalChunks\":0}"))) {
            Entorno entorno = iniciarEntorno(llm, gestor, dataDir, null);
            try {
                String url = "http://127.0.0.1:" + entorno.puertoHttp();
                Http.esperarSalud(url, Duration.ofSeconds(10));

                HttpResponse<String> modeloResp = Http.get(url + "/estudiantes/est-dominio/modelo");
                assertEquals(200, modeloResp.statusCode());
                JsonNode modelo = JSON.readTree(modeloResp.body());
                assertEquals(List.of("plataforma-java-compilacion"), textos(modelo.get("known")));
                assertEquals(List.of("plataforma-java-compilacion"), textos(modelo.get("visited")));
                assertEquals(1, modelo.get("log").size());
                assertEquals("plataforma-java-compilacion", modelo.get("log").get(0).get("conceptId").asText());
            } finally {
                entorno.detener();
            }
        }
    }

    @Test
    void archivoCorruptoSeRenombraYElAgenteIniciaVacio(@TempDir Path dataDir) throws Exception {
        Path archivoModelos = dataDir.resolve("modelos-estudiantes.json");
        Files.writeString(archivoModelos, "{ esto no es json valido !!!", StandardCharsets.UTF_8);

        try (ServidorHttpStub llm = ServidorHttpStub.iniciar(PersistenciaModeloEstudianteTest::responderLlm);
             ServidorHttpStub gestor = ServidorHttpStub.iniciar(s -> ServidorHttpStub.Respuesta.json("{\"chunks\":[],\"totalChunks\":0}"))) {
            Entorno entorno = iniciarEntorno(llm, gestor, dataDir, null);
            try {
                String url = "http://127.0.0.1:" + entorno.puertoHttp();
                Http.esperarSalud(url, Duration.ofSeconds(10));

                assertFalse(Files.exists(archivoModelos),
                        "El archivo corrupto original debe haber sido renombrado");
                List<Path> renombrados;
                try (var stream = Files.list(dataDir)) {
                    renombrados = stream
                            .filter(p -> p.getFileName().toString().startsWith("modelos-estudiantes.json.corrupt-"))
                            .toList();
                }
                assertEquals(1, renombrados.size(), "Debe existir un archivo *.corrupt-<timestamp>");

                HttpResponse<String> modeloResp = Http.get(url + "/estudiantes/est-1/modelo");
                assertEquals(200, modeloResp.statusCode());
                JsonNode modelo = JSON.readTree(modeloResp.body());
                assertEquals(0, modelo.get("known").size());
                assertEquals(0, modelo.get("visited").size());
                assertEquals(0, modelo.get("log").size());
            } finally {
                entorno.detener();
            }
        }
    }

    private static Entorno iniciarEntorno(
            ServidorHttpStub llm,
            ServidorHttpStub gestor,
            Path dataDir,
            String rutaDominio) throws Exception {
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
                rutaDominio,
                dataDir.toString());
        return Entorno.iniciar(cfg);
    }

    private static ServidorHttpStub.Respuesta responderLlm(ServidorHttpStub.Solicitud s) {
        String p = s.cuerpo();
        String texto;
        if (p.contains("Responde EXCLUSIVAMENTE con el comando")) {
            if (p.contains("IDENTIFICAR_CONCEPTO|<id>")) {
                if (p.contains("arreglos") || p.contains("matrices")) {
                    texto = "IDENTIFICAR_CONCEPTO|arreglos-matrices";
                } else {
                    texto = "IDENTIFICAR_CONCEPTO|plataforma-java-compilacion";
                }
            } else if (p.contains("REGISTRAR_ESTUDIO|")) {
                if (p.contains("era 'malo'")) {
                    texto = "REGISTRAR_DUDA|arreglos-matrices";
                } else {
                    texto = "REGISTRAR_ESTUDIO|plataforma-java-compilacion";
                }
            } else {
                texto = "RECOMENDAR_CONCEPTO|tipos-control-consola";
            }
        } else {
            texto = "Respuesta de prueba.";
        }
        return ServidorHttpStub.Respuesta.json("{\"choices\":[{\"message\":{\"content\":\"" + texto + "\"}}]}");
    }

    private static List<String> textos(JsonNode arr) {
        return java.util.stream.StreamSupport.stream(arr.spliterator(), false)
                .map(JsonNode::asText)
                .toList();
    }

    private static JsonNode buscarConcepto(JsonNode conceptos, String id) {
        for (JsonNode c : conceptos) {
            if (id.equals(c.get("id").asText())) {
                return c;
            }
        }
        fail("No se encontró el concepto " + id);
        return null;
    }
}
