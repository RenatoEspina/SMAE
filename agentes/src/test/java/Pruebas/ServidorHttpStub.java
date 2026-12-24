package Pruebas;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executors;
import java.util.function.Function;

/** Servidor HTTP de prueba (JDK httpserver) en un puerto libre de 127.0.0.1 que registra cada solicitud. */
public final class ServidorHttpStub implements AutoCloseable {

    public record Solicitud(String metodo, String ruta, Map<String, String> cabeceras, String cuerpo) {
        /** Cabecera sin distinguir mayúsculas; null si no vino. */
        public String cabecera(String nombre) {
            return cabeceras.get(nombre.toLowerCase(Locale.ROOT));
        }
    }

    public record Respuesta(int estado, String cuerpo) {
        public static Respuesta json(String cuerpo) {
            return new Respuesta(200, cuerpo);
        }
    }

    private final HttpServer servidor;
    private final List<Solicitud> solicitudes = new CopyOnWriteArrayList<>();

    private ServidorHttpStub(Function<Solicitud, Respuesta> manejador) throws IOException {
        servidor = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        servidor.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        servidor.createContext("/", intercambio -> atender(intercambio, manejador));
        servidor.start();
    }

    public static ServidorHttpStub iniciar(Function<Solicitud, Respuesta> manejador) {
        try {
            return new ServidorHttpStub(manejador);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    private void atender(HttpExchange intercambio, Function<Solicitud, Respuesta> manejador) throws IOException {
        Map<String, String> cabeceras = new LinkedHashMap<>();
        intercambio.getRequestHeaders().forEach((k, v) -> cabeceras.put(k.toLowerCase(Locale.ROOT), String.join(",", v)));
        String cuerpo = new String(intercambio.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
        Solicitud solicitud = new Solicitud(intercambio.getRequestMethod(), intercambio.getRequestURI().getPath(), cabeceras, cuerpo);
        solicitudes.add(solicitud);
        Respuesta respuesta;
        try {
            respuesta = manejador.apply(solicitud);
        } catch (RuntimeException e) {
            respuesta = new Respuesta(500, "{\"error\":\"" + e.getClass().getSimpleName() + "\"}");
        }
        byte[] bytes = respuesta.cuerpo().getBytes(StandardCharsets.UTF_8);
        intercambio.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
        intercambio.sendResponseHeaders(respuesta.estado(), bytes.length);
        try (OutputStream salida = intercambio.getResponseBody()) {
            salida.write(bytes);
        }
    }

    public String url() {
        return "http://127.0.0.1:" + servidor.getAddress().getPort();
    }

    public List<Solicitud> solicitudes() {
        return solicitudes;
    }

    @Override
    public void close() {
        servidor.stop(0);
    }
}
