import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class EntornoValidacionTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();

    private static Entorno.Validacion validar(String json) throws Exception {
        return Entorno.validarConsulta(MAPPER.readTree(json));
    }

    private static void rechaza(String json, String campo) throws Exception {
        Entorno.Validacion v = validar(json);
        assertFalse(v.valida(), json);
        assertTrue(v.error().contains(campo), json + " -> " + v.error());
    }

    @Test
    void aceptaUnaConsultaCompletaYRecortaEspacios() throws Exception {
        Entorno.Validacion v = validar("{\"studentId\":\"est_01-a\",\"question\":\"  ¿Qué es un ciclo?  \",\"workspaceId\":\" ws-1 \",\"documentIds\":[\"doc-1\",\"doc-2\"]}");
        assertTrue(v.valida(), v.error());
        assertEquals("est_01-a", v.studentId());
        assertEquals("¿Qué es un ciclo?", v.question());
        assertEquals("ws-1", v.workspaceId());
        assertEquals(List.of("doc-1", "doc-2"), v.documentIds());
    }

    @Test
    void workspaceIdYDocumentIdsSonOpcionales() throws Exception {
        Entorno.Validacion minima = validar("{\"studentId\":\"abc\",\"question\":\"x\"}");
        assertTrue(minima.valida(), minima.error());
        assertNull(minima.workspaceId());
        assertNull(minima.documentIds());
        Entorno.Validacion nulos = validar("{\"studentId\":\"abc\",\"question\":\"x\",\"workspaceId\":null,\"documentIds\":null}");
        assertTrue(nulos.valida(), nulos.error());
        assertNull(validar("{\"studentId\":\"abc\",\"question\":\"x\",\"workspaceId\":\"  \"}").workspaceId(), "en blanco equivale a null");
    }

    @Test
    void respetaLosLimitesDeLongitud() throws Exception {
        assertTrue(validar("{\"studentId\":\"" + "a".repeat(80) + "\",\"question\":\"" + "q".repeat(4000) + "\"}").valida());
        rechaza("{\"studentId\":\"" + "a".repeat(81) + "\",\"question\":\"x\"}", "studentId");
        rechaza("{\"studentId\":\"abc\",\"question\":\"" + "q".repeat(4001) + "\"}", "question");
        rechaza("{\"studentId\":\"abc\",\"question\":\"   " + "q".repeat(4000) + "   \"}", "question");
    }

    @Test
    void rechazaCuerposQueNoSonObjetos() throws Exception {
        for (String json : List.of("[]", "\"texto\"", "null", "42")) {
            Entorno.Validacion v = validar(json);
            assertFalse(v.valida(), json);
            assertNotNull(v.error());
        }
    }

    @Test
    void rechazaStudentIdInvalido() throws Exception {
        for (String json : List.of(
                "{\"question\":\"x\"}",
                "{\"studentId\":\"ab\",\"question\":\"x\"}",
                "{\"studentId\":\"a b c\",\"question\":\"x\"}",
                "{\"studentId\":\"ñandú\",\"question\":\"x\"}",
                "{\"studentId\":12345,\"question\":\"x\"}",
                "{\"studentId\":null,\"question\":\"x\"}")) {
            rechaza(json, "studentId");
        }
    }

    @Test
    void rechazaQuestionInvalida() throws Exception {
        for (Map.Entry<String, String> caso : Map.of(
                "ausente", "{\"studentId\":\"abc\"}",
                "numero", "{\"studentId\":\"abc\",\"question\":5}",
                "blanco", "{\"studentId\":\"abc\",\"question\":\"   \"}",
                "vacia", "{\"studentId\":\"abc\",\"question\":\"\"}").entrySet()) {
            rechaza(caso.getValue(), "question");
        }
    }

    @Test
    void rechazaWorkspaceIdYDocumentIdsMalTipados() throws Exception {
        rechaza("{\"studentId\":\"abc\",\"question\":\"x\",\"workspaceId\":42}", "workspaceId");
        rechaza("{\"studentId\":\"abc\",\"question\":\"x\",\"documentIds\":\"doc-1\"}", "documentIds");
        rechaza("{\"studentId\":\"abc\",\"question\":\"x\",\"documentIds\":[1]}", "documentIds");
        rechaza("{\"studentId\":\"abc\",\"question\":\"x\",\"documentIds\":[\" \"]}", "documentIds");
    }

    @Test
    void validaHistoryOpcionalEnConsulta() throws Exception {
        Entorno.Validacion sinHistorial = validar("{\"studentId\":\"abc\",\"question\":\"x\"}");
        assertTrue(sinHistorial.valida());
        assertTrue(sinHistorial.history().isEmpty());

        Entorno.Validacion historialNulo = validar("{\"studentId\":\"abc\",\"question\":\"x\",\"history\":null}");
        assertTrue(historialNulo.valida());
        assertTrue(historialNulo.history().isEmpty());

        Entorno.Validacion conHistorial = validar("{\"studentId\":\"abc\",\"question\":\"x\",\"history\":["
                + "{\"role\":\"user\",\"content\":\"¿Qué es un algoritmo?\"},"
                + "{\"role\":\"assistant\",\"content\":\"Es una secuencia de pasos.\"}"
                + "]}");
        assertTrue(conHistorial.valida(), conHistorial.error());
        assertEquals(2, conHistorial.history().size());
        assertEquals("user", conHistorial.history().get(0).role());
        assertEquals("¿Qué es un algoritmo?", conHistorial.history().get(0).content());
        assertEquals("assistant", conHistorial.history().get(1).role());
        assertEquals("Es una secuencia de pasos.", conHistorial.history().get(1).content());

        rechaza("{\"studentId\":\"abc\",\"question\":\"x\",\"history\":\"no-arreglo\"}", "history");
        rechaza("{\"studentId\":\"abc\",\"question\":\"x\",\"history\":[{\"role\":\"system\",\"content\":\"hola\"}]}", "history");
        rechaza("{\"studentId\":\"abc\",\"question\":\"x\",\"history\":[{\"role\":\"user\",\"content\":\"   \"}]}", "history");
    }

    @Test
    void laConfiguracionPorDefectoSigueElContrato() {
        Entorno.Configuracion c = Entorno.Configuracion.desdeEntorno(Map.of());
        assertEquals("127.0.0.1", c.host());
        assertEquals(8090, c.puertoHttp());
        assertEquals(1099, c.puertoJade());
        assertEquals("http://127.0.0.1:8000", c.llmBaseUrl());
        assertEquals("RedHatAI/Qwen3.5-4B-quantized.w4a16", c.llmModelo());
        assertEquals(512, c.maxTokensRespuesta());
        assertEquals("http://127.0.0.1:3000", c.managerUrl());
        assertNull(c.appToken());
        assertEquals(8, c.maxHistorial());
        assertEquals(120000, c.timeoutConsultaMs());
        assertNull(c.rutaDominio());
        assertEquals("agentes/data", c.dataDir());
        assertEquals("lexica-primero", c.tutorIdentificacion());
        assertEquals("reglas-primero", c.decisionAha());

        Entorno.Configuracion o = Entorno.Configuracion.desdeEntorno(Map.of(
                "SMAE_AGENTS_HOST", "0.0.0.0", "SMAE_AGENTS_PORT", "9999", "SMAE_JADE_PORT", "2099",
                "SMAE_APP_TOKEN", "t", "SMAE_MAX_HISTORIAL", "3", "SMAE_CONSULTA_TIMEOUT_MS", "1500",
                "SMAE_DOMINIO", "/x.json", "SMAE_DATA_DIR", "/var/lib/smae-data",
                "SMAE_TUTOR_IDENTIFICACION", "llm", "SMAE_DECISION_AHA", "llm"));
        assertEquals("0.0.0.0", o.host());
        assertEquals(9999, o.puertoHttp());
        assertEquals(2099, o.puertoJade());
        assertEquals("t", o.appToken());
        assertEquals(3, o.maxHistorial());
        assertEquals(1500, o.timeoutConsultaMs());
        assertEquals("/x.json", o.rutaDominio());
        assertEquals("/var/lib/smae-data", o.dataDir());
        assertEquals("llm", o.tutorIdentificacion());
        assertEquals("llm", o.decisionAha());
        assertThrows(IllegalArgumentException.class, () -> Entorno.Configuracion.desdeEntorno(Map.of("SMAE_AGENTS_PORT", "puerto")));
        assertThrows(IllegalArgumentException.class, () -> Entorno.Configuracion.desdeEntorno(Map.of("SMAE_TUTOR_IDENTIFICACION", "otro")));
        assertThrows(IllegalArgumentException.class, () -> Entorno.Configuracion.desdeEntorno(Map.of("SMAE_DECISION_AHA", "otro")));
    }
}
