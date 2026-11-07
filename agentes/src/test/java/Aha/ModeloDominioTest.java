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

    private static String dominioConPartes(String conceptosJson, String partesJson) {
        return "{\"curso\":\"Curso de prueba\",\"partes\":[" + partesJson + "],\"conceptos\":[" + conceptosJson + "]}";
    }

    @Test
    void cargaElCursoDeEjemploDelClasspath() {
        ModeloDominio d = ModeloDominio.cargar(null);
        assertEquals("Fundamentos de Programación", d.curso());
        assertEquals(List.of("algoritmos", "variables", "operadores", "condicionales", "ciclos", "funciones", "arreglos", "recursion"), d.ids());
        assertEquals(List.of(
                new Parte("unidad-1", "Unidad 1: Fundamentos", List.of("algoritmos", "variables", "operadores")),
                new Parte("unidad-2", "Unidad 2: Control de flujo", List.of("condicionales", "ciclos")),
                new Parte("unidad-3", "Unidad 3: Modularidad y estructuras", List.of("funciones", "arreglos", "recursion"))),
                d.partes());
        assertEquals("unidad-1", d.parteDe("algoritmos"));
        assertEquals("unidad-2", d.parteDe("condicionales"));
        assertEquals("unidad-3", d.parteDe("recursion"));
        Concepto recursion = d.buscar("recursion").orElseThrow();
        assertEquals("unidad-3", recursion.parteId());
        assertFalse(recursion.requiere().isBlank());
        assertTrue(recursion.guia().contains("<!-- if"), "el ejemplo usa fragmentos condicionales");
        assertTrue(recursion.genera().contains("recursion"));
    }

    @Test
    void cargaDesdeUnArchivo() throws Exception {
        Path tmp = Files.createTempFile("smae-dominio", ".json");
        try {
            Files.writeString(tmp, dominioConPartes(
                    "{\"id\":\"x\",\"nombre\":\"Equis\",\"requiere\":\"\",\"genera\":[\"x\"],\"guia\":\"Guía\"}",
                    "{\"id\":\"parte-1\",\"nombre\":\"Parte 1\",\"conceptos\":[\"x\"]}"));
            ModeloDominio d = ModeloDominio.cargar(tmp.toString());
            assertEquals("Curso de prueba", d.curso());
            assertEquals(List.of("x"), d.ids());
            assertEquals("parte-1", d.parteDe("x"));
        } finally {
            Files.deleteIfExists(tmp);
        }
    }

    @Test
    void dominioSinPartesEsErrorDeCarga() {
        ErrorDominio sinPartes = assertThrows(ErrorDominio.class, () -> ModeloDominio.desdeJson(
                dominio("{\"id\":\"a\",\"nombre\":\"A\"}"), "prueba"));
        assertTrue(sinPartes.getMessage().contains("partes"), sinPartes.getMessage());

        ErrorDominio partesVacias = assertThrows(ErrorDominio.class, () -> ModeloDominio.desdeJson(
                dominioConPartes("{\"id\":\"a\",\"nombre\":\"A\"}", ""), "prueba"));
        assertTrue(partesVacias.getMessage().contains("partes"), partesVacias.getMessage());
    }

    @Test
    void conceptoSinParteEsErrorDeCarga() {
        ErrorDominio e = assertThrows(ErrorDominio.class, () -> ModeloDominio.desdeJson(
                dominioConPartes(
                        "{\"id\":\"a\",\"nombre\":\"A\"},{\"id\":\"b\",\"nombre\":\"B\"}",
                        "{\"id\":\"unidad-1\",\"nombre\":\"Unidad 1\",\"conceptos\":[\"a\"]}"),
                "prueba"));
        assertTrue(e.getMessage().contains("b"), e.getMessage());
        assertTrue(e.getMessage().toLowerCase().contains("parte"), e.getMessage());
    }

    @Test
    void conceptoEnDosPartesEsErrorDeCarga() {
        ErrorDominio e = assertThrows(ErrorDominio.class, () -> ModeloDominio.desdeJson(
                dominioConPartes(
                        "{\"id\":\"a\",\"nombre\":\"A\"},{\"id\":\"b\",\"nombre\":\"B\"}",
                        "{\"id\":\"unidad-1\",\"nombre\":\"Unidad 1\",\"conceptos\":[\"a\",\"b\"]},"
                                + "{\"id\":\"unidad-2\",\"nombre\":\"Unidad 2\",\"conceptos\":[\"b\"]}"),
                "prueba"));
        assertTrue(e.getMessage().contains("'b'"), e.getMessage());
        assertTrue(e.getMessage().contains("unidad-1") && e.getMessage().contains("unidad-2"), e.getMessage());
    }

    @Test
    void conceptoDesconocidoEnParteEsErrorDeCarga() {
        ErrorDominio e = assertThrows(ErrorDominio.class, () -> ModeloDominio.desdeJson(
                dominioConPartes(
                        "{\"id\":\"a\",\"nombre\":\"A\"}",
                        "{\"id\":\"unidad-1\",\"nombre\":\"Unidad 1\",\"conceptos\":[\"a\",\"inexistente\"]}"),
                "prueba"));
        assertTrue(e.getMessage().contains("inexistente"), e.getMessage());
        assertTrue(e.getMessage().contains("unidad-1"), e.getMessage());
    }

    @Test
    void idDeParteDuplicadoEsErrorDeCarga() {
        ErrorDominio e = assertThrows(ErrorDominio.class, () -> ModeloDominio.desdeJson(
                dominioConPartes(
                        "{\"id\":\"a\",\"nombre\":\"A\"},{\"id\":\"b\",\"nombre\":\"B\"}",
                        "{\"id\":\"unidad-1\",\"nombre\":\"Unidad 1\",\"conceptos\":[\"a\"]},"
                                + "{\"id\":\"unidad-1\",\"nombre\":\"Otra Unidad 1\",\"conceptos\":[\"b\"]}"),
                "prueba"));
        assertTrue(e.getMessage().contains("unidad-1"), e.getMessage());
        assertTrue(e.getMessage().toLowerCase().contains("duplicad"), e.getMessage());
    }

    @Test
    void idDeParteConFormatoInvalidoEsErrorDeCarga() {
        for (String idInvalido : List.of("Unidad-1", "unidad_1", "unidad 1", "a".repeat(41))) {
            ErrorDominio e = assertThrows(ErrorDominio.class, () -> ModeloDominio.desdeJson(
                    dominioConPartes(
                            "{\"id\":\"a\",\"nombre\":\"A\"}",
                            "{\"id\":\"" + idInvalido + "\",\"nombre\":\"Unidad\",\"conceptos\":[\"a\"]}"),
                    "prueba"), idInvalido);
            assertTrue(e.getMessage().contains(idInvalido), e.getMessage());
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
