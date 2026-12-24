package Aha;

import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

class ModeloDominioTest {

    private static String dominio(String conceptosJson) {
        return "{\"curso\":\"Curso de prueba\",\"conceptos\":[" + conceptosJson + "]}";
    }

    private static String dominioConPartes(String conceptosJson, String partesJson) {
        return "{\"curso\":\"Curso de prueba\",\"partes\":[" + partesJson + "],\"conceptos\":[" + conceptosJson + "]}";
    }

    /** Expected concept of the shipped ICI 2241 domain: id, visible name, part and prerequisite expression. */
    private record Esperado(String id, String nombre, String parte, String requiere) {
    }

    /** Section 3 of odd/research/ici2241-course-map.md, in program order. */
    private static final List<Esperado> ICI2241 = List.of(
            new Esperado("plataforma-java-compilacion", "Plataforma Java, bytecode y main", "unidad-1", ""),
            new Esperado("tipos-control-consola", "Tipos, operadores, control de flujo y consola", "unidad-2",
                    "plataforma-java-compilacion"),
            new Esperado("arreglos-matrices", "Arreglos, matrices (matriz) y arreglos de objetos", "unidad-2",
                    "tipos-control-consola"),
            new Esperado("clases-atributos-visibilidad", "Clases, atributos y visibilidad", "unidad-2", "tipos-control-consola"),
            new Esperado("constructores-metodos-this", "Constructores, métodos, parámetros y this", "unidad-2",
                    "clases-atributos-visibilidad"),
            new Esperado("objetos-referencias-memoria", "Instanciación, referencias, null y GC", "unidad-2",
                    "constructores-metodos-this"),
            new Esperado("sobrecarga-metodos-constructores", "Sobrecarga de constructores y métodos", "unidad-2",
                    "constructores-metodos-this"),
            new Esperado("colecciones-jcf", "Colecciones JCF (List, Set, Map; ArrayList, HashMap)", "unidad-2",
                    "arreglos-matrices and objetos-referencias-memoria"),
            new Esperado("uml-clases-asociaciones", "Diagrama UML de clases, objetos, composición y agregación", "unidad-3",
                    "constructores-metodos-this and sobrecarga-metodos-constructores"),
            new Esperado("herencia-super", "Herencia simple, protected y super", "unidad-3",
                    "clases-atributos-visibilidad and constructores-metodos-this and uml-clases-asociaciones"),
            new Esperado("sobreescritura-polimorfismo", "Sobreescritura de métodos heredados, polimorfismo, instanceof y casting", "unidad-3",
                    "herencia-super"),
            new Esperado("clases-abstractas-interfaces", "Clases abstractas e interfaces (interfaz)", "unidad-3",
                    "sobreescritura-polimorfismo"),
            new Esperado("excepciones-java", "Excepciones (try-catch, throw, throws)", "unidad-3",
                    "herencia-super and sobreescritura-polimorfismo"),
            new Esperado("swing-ventanas-eventos", "Ventanas y eventos en Swing", "unidad-4",
                    "herencia-super and clases-abstractas-interfaces and excepciones-java"),
            new Esperado("niveles-encapsulamiento", "Perspectivas OO y tipos de encapsulamiento", "unidad-5",
                    "clases-abstractas-interfaces"),
            new Esperado("principio-abierto-cerrado", "Principio Abierto-Cerrado (OCP)", "unidad-5",
                    "sobreescritura-polimorfismo and niveles-encapsulamiento"),
            new Esperado("liskov-inversion-dependencia", "Sustitución de Liskov (LSP) e Inversión de Dependencia (DIP)", "unidad-5",
                    "principio-abierto-cerrado"),
            new Esperado("grasp-basicos", "GRASP básicos (Expert, Creator, Controller, Cohesion, Coupling)", "unidad-6",
                    "colecciones-jcf and uml-clases-asociaciones and herencia-super"),
            new Esperado("grasp-avanzados",
                    "GRASP avanzados (Polymorphism, Pure Fabrication, Indirection, Protected Variations)", "unidad-6",
                    "clases-abstractas-interfaces and grasp-basicos"),
            new Esperado("patron-mvc", "Patrón Modelo-Vista-Controlador (MVC)", "unidad-6",
                    "swing-ventanas-eventos and grasp-basicos"),
            new Esperado("patrones-gof-creacionales", "Catálogo GoF, Singleton y Builder", "unidad-6",
                    "niveles-encapsulamiento and liskov-inversion-dependencia"),
            new Esperado("patrones-gof-comportamiento", "Patrones GoF de comportamiento: Strategy y Template Method", "unidad-6",
                    "clases-abstractas-interfaces and patrones-gof-creacionales"));

    @Test
    void loadsTheIci2241CourseFromTheClasspath() {
        ModeloDominio d = ModeloDominio.cargar(null);
        assertEquals("ICI 2241 Programación Avanzada", d.curso());
        assertEquals(ICI2241.stream().map(Esperado::id).toList(), d.ids());

        List<String> partes = List.of("unidad-1", "unidad-2", "unidad-3", "unidad-4", "unidad-5", "unidad-6");
        List<String> nombresPartes = List.of("Unidad 1: Introducción", "Unidad 2: Clases", "Unidad 3: Relaciones",
                "Unidad 4: Interfaces gráficas", "Unidad 5: Principios de diseño OO", "Unidad 6: Patrones de diseño");
        List<Parte> esperadas = new java.util.ArrayList<>();
        for (int i = 0; i < partes.size(); i++) {
            String parte = partes.get(i);
            esperadas.add(new Parte(parte, nombresPartes.get(i),
                    ICI2241.stream().filter(e -> e.parte().equals(parte)).map(Esperado::id).toList()));
        }
        assertEquals(esperadas, d.partes());

        for (Esperado e : ICI2241) {
            Concepto c = d.buscar(e.id()).orElseThrow();
            assertEquals(e.nombre(), c.nombre(), e.id());
            assertEquals(e.parte(), c.parteId(), e.id());
            assertEquals(e.parte(), d.parteDe(e.id()), e.id());
            assertEquals(e.requiere(), c.requiere(), e.id());
            assertEquals(List.of(e.id()), c.genera(), e.id());
        }

        // Acyclic prerequisite graph: every concept only depends on earlier concepts in the domain.
        Set<String> vistos = new java.util.HashSet<>();
        for (Concepto c : d.conceptos()) {
            for (String ref : c.requisito().referencias()) {
                assertTrue(vistos.contains(ref), c.id() + " references '" + ref + "' which does not precede it (possible cycle)");
            }
            vistos.add(c.id());
        }
    }

    @Test
    void ici2241GuidesAreShortAndAdaptToTheMainPrerequisite() {
        ModeloDominio d = ModeloDominio.cargar(null);
        for (Esperado e : ICI2241) {
            Concepto c = d.buscar(e.id()).orElseThrow();
            assertFalse(c.guia().isBlank(), e.id());
            assertTrue(c.guia().length() < 900, e.id() + " guide has " + c.guia().length() + " characters");
            Set<String> referencias = c.plantilla().referencias();
            if (e.requiere().isEmpty()) {
                assertTrue(referencias.isEmpty(), e.id() + " has no prerequisites, so its guide has no fragments");
                continue;
            }
            Set<String> prerrequisitos = Set.of(e.requiere().split(" and "));
            assertEquals(1, referencias.size(), e.id() + " has one fragment over its main prerequisite: " + referencias);
            assertTrue(prerrequisitos.containsAll(referencias), e.id() + " fragment refers to " + referencias);
            assertTrue(c.guia().contains("<!-- else -->"), e.id() + " guide suggests reviewing the prerequisite");
            String conocido = c.plantilla().resolver(id -> true);
            String desconocido = c.plantilla().resolver(id -> false);
            assertNotEquals(conocido, desconocido, e.id());
            assertFalse(conocido.contains("<!--") || desconocido.contains("<!--"), e.id());
        }

        // Java examples must remain visible even when the student lacks the prerequisite (else-branch).
        var ejemplos = java.util.Map.of(
                "excepciones-java", "IllegalTemperatureException",
                "principio-abierto-cerrado", "Dibujador.pinta",
                "patron-mvc", "controlador.botonPresionado");
        for (var entry : ejemplos.entrySet()) {
            Concepto c = d.buscar(entry.getKey()).orElseThrow();
            String conocido = c.plantilla().resolver(id -> true);
            String desconocido = c.plantilla().resolver(id -> false);
            assertTrue(conocido.contains(entry.getValue()), entry.getKey() + " if-branch missing " + entry.getValue());
            assertTrue(desconocido.contains(entry.getValue()), entry.getKey() + " else-branch missing " + entry.getValue());
        }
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
