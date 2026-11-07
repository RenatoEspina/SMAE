import Aha.ErrorDominio;
import Pruebas.Http;
import Pruebas.ServidorHttpStub;
import Pruebas.ServidorHttpStub.Respuesta;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;

import static org.junit.jupiter.api.Assertions.*;

/** Arranque, disponibilidad y apagado ordenado de Entorno dentro del mismo proceso. */
class EntornoCicloDeVidaTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();

    private static Entorno.Configuracion configuracion(int puertoHttp, int puertoJade, String llm, String dominio) {
        return new Entorno.Configuracion("127.0.0.1", puertoHttp, puertoJade, llm, "modelo-simulado", 512,
                "http://127.0.0.1:1", null, 8, 5000, dominio);
    }

    @Test
    void saludEs503SiFaltaUnAgenteYDetenerLiberaLaPasarelaYPermiteReiniciar() throws Exception {
        try (ServidorHttpStub llm = ServidorHttpStub.iniciar(s -> new Respuesta(500, "{}"))) {
            Entorno entorno = Entorno.iniciar(configuracion(0, Http.puertoLibre(), llm.url(), null));
            int puerto = entorno.puertoHttp();
            String base = "http://127.0.0.1:" + puerto;
            try {
                Http.esperarSalud(base, Duration.ofSeconds(30));

                entorno.retirarAgente("tutor");
                HttpResponse<String> salud = Http.get(base + "/health");
                assertEquals(503, salud.statusCode());
                JsonNode cuerpo = MAPPER.readTree(salud.body());
                assertFalse(cuerpo.path("ok").asBoolean(true));
                assertTrue(cuerpo.path("agents").get(0).path("ready").asBoolean(), "orientador sigue listo");
                assertFalse(cuerpo.path("agents").get(2).path("ready").asBoolean(true), "tutor no está registrado");

                HttpResponse<String> consulta = Http.post(base + "/consultas", "{\"studentId\":\"abc\",\"question\":\"hola\"}");
                assertEquals(503, consulta.statusCode());
                assertTrue(MAPPER.readTree(consulta.body()).path("error").isTextual());

                assertEquals(503, Http.get(base + "/estudiantes/abc/modelo").statusCode());
                assertEquals(503, Http.delete(base + "/estudiantes/abc/modelo").statusCode());
                assertEquals(400, Http.get(base + "/estudiantes/x/modelo").statusCode(), "400 se valida antes que 503");
                assertEquals(400, Http.delete(base + "/estudiantes/x/modelo").statusCode(), "400 se valida antes que 503");
            } finally {
                entorno.detener();
            }
            assertThrows(IOException.class, () -> Http.get(base + "/health"), "la pasarela dejó de escuchar");
            assertTrue(Http.puertoDisponible(puerto), "el puerto de la pasarela quedó libre");
            assertTrue(sinAgentesDePlataforma(Duration.ofSeconds(3)), "ams y df terminaron: la JVM puede salir");

            // JADE puede iniciar otra plataforma en el mismo proceso
            Entorno otra = Entorno.iniciar(configuracion(0, Http.puertoLibre(), llm.url(), null));
            try {
                Http.esperarSalud("http://127.0.0.1:" + otra.puertoHttp(), Duration.ofSeconds(30));
            } finally {
                otra.detener();
            }
        }
    }

    /** Los agentes de plataforma de JADE (ams, df) corren en hilos no demonio con su nombre local. */
    private static boolean sinAgentesDePlataforma(Duration maximo) throws InterruptedException {
        long limite = System.nanoTime() + maximo.toNanos();
        while (System.nanoTime() < limite) {
            boolean vivos = Thread.getAllStackTraces().keySet().stream()
                    .anyMatch(h -> h.isAlive() && (h.getName().equals("ams") || h.getName().equals("df")));
            if (!vivos) {
                return true;
            }
            Thread.sleep(100);
        }
        return false;
    }

    @Test
    void unPuertoJadeOcupadoImpideIniciarYLiberaLaPasarela() throws Exception {
        try (ServerSocket ocupado = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))) {
            int puertoHttp = Http.puertoLibre();
            assertThrows(IllegalStateException.class,
                    () -> Entorno.iniciar(configuracion(puertoHttp, ocupado.getLocalPort(), "http://127.0.0.1:1", null)));
            assertTrue(Http.puertoDisponible(puertoHttp), "la pasarela se cerró tras el fallo");
        }
    }

    @Test
    void unPuertoHttpOcupadoImpideIniciarYCierraJade() throws Exception {
        try (ServerSocket ocupado = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))) {
            int puertoJade = Http.puertoLibre();
            assertThrows(IOException.class,
                    () -> Entorno.iniciar(configuracion(ocupado.getLocalPort(), puertoJade, "http://127.0.0.1:1", null)));
            long limite = System.nanoTime() + Duration.ofSeconds(5).toNanos();
            while (!Http.puertoDisponible(puertoJade) && System.nanoTime() < limite) {
                Thread.sleep(100);
            }
            assertTrue(Http.puertoDisponible(puertoJade), "el contenedor JADE se cerró tras el fallo");
        }
    }

    @Test
    void unDominioInvalidoImpideIniciar() throws Exception {
        Path dominio = Files.createTempFile("smae-dominio-invalido", ".json");
        try {
            Files.writeString(dominio, "{\"curso\":\"C\",\"conceptos\":[{\"id\":\"a\",\"nombre\":\"A\",\"requiere\":\"b and\"}]}");
            int puertoHttp = Http.puertoLibre();
            ErrorDominio error = assertThrows(ErrorDominio.class,
                    () -> Entorno.iniciar(configuracion(puertoHttp, Http.puertoLibre(), "http://127.0.0.1:1", dominio.toString())));
            assertTrue(error.getMessage().contains("mal formada"), error.getMessage());
            assertTrue(Http.puertoDisponible(puertoHttp));
        } finally {
            Files.deleteIfExists(dominio);
        }
    }
}
