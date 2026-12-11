package Pruebas;

import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;

/** Utilidades HTTP de las pruebas de la pasarela C1. */
public final class Http {

    private static final HttpClient CLIENTE = HttpClient.newBuilder()
            .version(HttpClient.Version.HTTP_1_1)
            .connectTimeout(Duration.ofSeconds(5))
            .build();

    private Http() {
    }

    public static HttpResponse<String> get(String url) throws IOException, InterruptedException {
        return CLIENTE.send(HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(30)).GET().build(),
                HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
    }

    public static HttpResponse<String> post(String url, String cuerpo) throws IOException, InterruptedException {
        return CLIENTE.send(HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(30))
                        .header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString(cuerpo, StandardCharsets.UTF_8)).build(),
                HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
    }

    public static HttpResponse<String> delete(String url) throws IOException, InterruptedException {
        return CLIENTE.send(HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(30)).DELETE().build(),
                HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
    }

    /** Espera a que GET /health responda 200 (los tres agentes registrados). */
    public static void esperarSalud(String base, Duration maximo) throws InterruptedException {
        long limite = System.nanoTime() + maximo.toNanos();
        while (System.nanoTime() < limite) {
            try {
                if (get(base + "/health").statusCode() == 200) {
                    return;
                }
            } catch (IOException e) {
                // la pasarela aún no acepta conexiones
            }
            Thread.sleep(100);
        }
        throw new AssertionError("GET " + base + "/health no respondió 200 dentro de " + maximo);
    }

    public static int puertoLibre() throws IOException {
        try (ServerSocket s = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))) {
            return s.getLocalPort();
        }
    }

    /** Verdadero si el puerto de 127.0.0.1 se puede enlazar (nadie lo usa). */
    public static boolean puertoDisponible(int puerto) {
        try (ServerSocket s = new ServerSocket(puerto, 50, InetAddress.getByName("127.0.0.1"))) {
            return true;
        } catch (IOException e) {
            return false;
        }
    }
}
