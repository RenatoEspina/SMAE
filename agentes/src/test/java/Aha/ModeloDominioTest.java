package Aha;

import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class ModeloDominioTest {

    private static String dominio(String conceptosJson) {
        return "{\"curso\":\"Curso de prueba\",\"conceptos\":[" + conceptosJson + "]}";
    }

    @Test
    void cargaElCursoDeEjemploDelClasspath() {
        ModeloDominio d = ModeloDominio.cargar(null);
        assertEquals("Fundamentos de Programación", d.curso());
        assertEquals(List.of("algoritmos", "variables", "operadores", "condicionales", "ciclos", "funciones", "arreglos", "recursion"), d.ids());
        Concepto recursion = d.buscar("recursion").orElseThrow();
        assertFalse(recursion.requiere().isBlank());
        assertTrue(recursion.guia().contains("<!-- if"), "el ejemplo usa fragmentos condicionales");
        assertTrue(recursion.genera().contains("recursion"));
    }

    @Test
    void cargaDesdeUnArchivo() throws Exception {
        Path tmp = Files.createTempFile("smae-dominio", ".json");
        try {
            Files.writeString(tmp, dominio("{\"id\":\"x\",\"nombre\":\"Equis\",\"requiere\":\"\",\"genera\":[\"x\"],\"guia\":\"Guía\"}"));
            ModeloDominio d = ModeloDominio.cargar(tmp.toString());
            assertEquals("Curso de prueba", d.curso());
            assertEquals(List.of("x"), d.ids());
        } finally {
            Files.deleteIfExists(tmp);
        }
    }

    @Test
    void conceptoDesconocidoEnRequiereEsErrorDeCarga() {
        ErrorDominio e = assertThrows(ErrorDominio.class, () -> ModeloDominio.desdeJson(dominio(
                "{\"id\":\"a\",\"nombre\":\"A\",\"requiere\":\"fantasma\",\"genera\":[\"a\"],\"guia\":\"\"}"), "prueba"));
        assertTrue(e.getMessage().contains("fantasma"), e.getMessage());
        assertTrue(e.getMessage().contains("'a'"), e.getMessage());
    }

    @Test
    void conceptoDesconocidoEnGeneraOEnLaGuiaEsErrorDeCarga() {
        assertThrows(ErrorDominio.class, () -> ModeloDominio.desdeJson(dominio(
                "{\"id\":\"a\",\"nombre\":\"A\",\"requiere\":\"\",\"genera\":[\"zeta\"],\"guia\":\"\"}"), "prueba"));
        assertThrows(ErrorDominio.class, () -> ModeloDominio.desdeJson(dominio(
                "{\"id\":\"a\",\"nombre\":\"A\",\"requiere\":\"\",\"genera\":[\"a\"],\"guia\":\"<!-- if zeta -->x<!-- endif -->\"}"), "prueba"));
    }

    @Test
    void requiereMalFormadoYGuiaDesbalanceadaSonErroresDeCarga() {
        ErrorDominio mal = assertThrows(ErrorDominio.class, () -> ModeloDominio.desdeJson(dominio(
                "{\"id\":\"a\",\"nombre\":\"A\",\"requiere\":\"\",\"genera\":[],\"guia\":\"\"},"
                        + "{\"id\":\"b\",\"nombre\":\"B\",\"requiere\":\"a and\",\"genera\":[],\"guia\":\"\"}"), "prueba"));
        assertTrue(mal.getMessage().contains("'b'") && mal.getMessage().contains("mal formada"), mal.getMessage());
        assertThrows(ErrorDominio.class, () -> ModeloDominio.desdeJson(dominio(
                "{\"id\":\"a\",\"nombre\":\"A\",\"requiere\":\"\",\"genera\":[],\"guia\":\"<!-- if a -->x\"}"), "prueba"));
    }

    @Test
    void estructuraInvalidaEsErrorDeCarga() {
        assertThrows(ErrorDominio.class, () -> ModeloDominio.desdeJson("{no es json", "prueba"));
        assertThrows(ErrorDominio.class, () -> ModeloDominio.desdeJson("{\"curso\":\"C\",\"conceptos\":[]}", "prueba"));
        assertThrows(ErrorDominio.class, () -> ModeloDominio.desdeJson(dominio(
                "{\"id\":\"a\",\"nombre\":\"A\"},{\"id\":\"a\",\"nombre\":\"Otra A\"}"), "prueba"), "id duplicado");
        assertThrows(ErrorDominio.class, () -> ModeloDominio.desdeJson(dominio("{\"id\":\"a b\",\"nombre\":\"A\"}"), "prueba"));
        assertThrows(ErrorDominio.class, () -> ModeloDominio.cargar("/ruta/que/no/existe.json"));
    }
}
