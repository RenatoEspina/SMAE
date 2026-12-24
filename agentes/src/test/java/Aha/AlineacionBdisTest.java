package Aha;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

class AlineacionBdisTest {

    /** Small, stable fixture for the engine rules: the former example course, kept under src/test/resources. */
    private static final String FIXTURE = "dominio/curso-prueba.json";
    private static final ModeloDominio DOMINIO = fixture();
    private static final MotorAdaptacion MOTOR = new MotorAdaptacion(DOMINIO);
    /** Shipped default domain (ICI 2241), used by the concept identification table. */
    private static final ModeloDominio ICI2241 = ModeloDominio.cargar(null);

    private static ModeloDominio fixture() {
        try (InputStream entrada = AlineacionBdisTest.class.getClassLoader().getResourceAsStream(FIXTURE)) {
            assertNotNull(entrada, "missing test fixture " + FIXTURE);
            return ModeloDominio.desdeJson(new String(entrada.readAllBytes(), StandardCharsets.UTF_8), "classpath:" + FIXTURE);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** Estudiante que conoce y visitó algoritmos y variables: operadores es bueno; condicionales y siguientes son malos. */
    private static List<ConceptoClasificado> clasificados() {
        ModeloUsuario m = ModeloUsuario.desde("est-1", List.of("algoritmos", "variables"), List.of("algoritmos", "variables"));
        return MOTOR.clasificarTodos(m);
    }

    // --- ComandoPlan: formato SKILL|arg ---

    @Test
    void comandoPlanExtraeElPrimerSkillPermitido() {
        Set<String> skills = Set.of("RECOMENDAR_CONCEPTO", "RESPONDER");
        assertEquals(new ComandoPlan("RECOMENDAR_CONCEPTO", "ciclos"),
                ComandoPlan.analizar("Plan: RECOMENDAR_CONCEPTO|ciclos.", skills).orElseThrow());
        assertEquals(new ComandoPlan("RECOMENDAR_CONCEPTO", "ciclos"),
                ComandoPlan.analizar("recomendar_concepto | <ciclos>", skills).orElseThrow());
        assertEquals(new ComandoPlan("RESPONDER", null), ComandoPlan.analizar("RESPONDER", skills).orElseThrow());
        assertTrue(ComandoPlan.analizar("ERROR", skills).isEmpty());
        assertTrue(ComandoPlan.analizar(null, skills).isEmpty());
        assertTrue(ComandoPlan.analizar("CAMBIAR_PRECIO|100", skills).isEmpty());
        assertTrue(ComandoPlan.analizar("RESPONDER_COTIZACION|PROPOSE", skills).isEmpty(), "no confunde prefijos");
    }

    @Test
    void comandoPlanAceptaComandosEnvueltosEnMarkdown() {
        Set<String> skills = Set.of("IDENTIFICAR_CONCEPTO", "RESPONDER", "REGISTRAR_ESTUDIO", "RECOMENDAR_CONCEPTO");
        assertEquals(new ComandoPlan("IDENTIFICAR_CONCEPTO", "variables"),
                ComandoPlan.analizar("**IDENTIFICAR_CONCEPTO|variables**", skills).orElseThrow());
        assertEquals(new ComandoPlan("RESPONDER", null),
                ComandoPlan.analizar("*RESPONDER*", skills).orElseThrow());
        assertEquals(new ComandoPlan("REGISTRAR_ESTUDIO", "ciclos"),
                ComandoPlan.analizar("`REGISTRAR_ESTUDIO|ciclos`", skills).orElseThrow());
        assertEquals(new ComandoPlan("RECOMENDAR_CONCEPTO", "funciones"),
                ComandoPlan.analizar("__RECOMENDAR_CONCEPTO|funciones__", skills).orElseThrow());
        assertTrue(ComandoPlan.analizar("__CAMBIAR_PRECIO|100__", skills).isEmpty(), "caso negativo");
    }

    // --- Reglas AHA sin LLM (SMAE_DECISION_AHA=reglas-primero) ---

    @Test
    void reglaRecomendacionSugiereElPrerrequisitoBuenoSiLaPreguntaEsMala() {
        // condicionales es malo y le falta operadores, que es bueno.
        AlineacionBdis.Decision d = AlineacionBdis.reglaRecomendacion("condicionales", clasificados()).orElseThrow();
        assertEquals("SUGERIR_PRERREQUISITO|operadores", d.comando());
        assertFalse(d.ajustada());
        assertTrue(d.motivo().contains(AlineacionBdis.SIN_LLM), d.motivo());
    }

    @Test
    void reglaRecomendacionRespondeSiNoHayConceptosBuenos() {
        ModeloUsuario todo = ModeloUsuario.desde("est-2", DOMINIO.ids(), DOMINIO.ids());
        AlineacionBdis.Decision d = AlineacionBdis.reglaRecomendacion("variables", MOTOR.clasificarTodos(todo)).orElseThrow();
        assertEquals("RESPONDER", d.comando());
        assertNull(d.conceptoId());
    }

    @Test
    void reglaRecomendacionDejaAlLlmLaEleccionEntreConceptosBuenos() {
        // variables no es malo y hay conceptos buenos: la elección queda para el LLM.
        assertTrue(AlineacionBdis.reglaRecomendacion("variables", clasificados()).isEmpty());
        assertTrue(AlineacionBdis.reglaRecomendacion(null, clasificados()).isEmpty());
    }

    @Test
    void reglaRegistroAplicaGeneraSalvoEnConceptosMalos() {
        AlineacionBdis.Decision estudio = AlineacionBdis.reglaRegistro("operadores", ClaseEnlace.BUENO);
        assertEquals("REGISTRAR_ESTUDIO|operadores", estudio.comando());
        assertFalse(estudio.ajustada());
        assertEquals("REGISTRAR_ESTUDIO|operadores", AlineacionBdis.reglaRegistro("operadores", ClaseEnlace.NEUTRAL).comando());
        AlineacionBdis.Decision duda = AlineacionBdis.reglaRegistro("condicionales", ClaseEnlace.MALO);
        assertEquals("REGISTRAR_DUDA|condicionales", duda.comando());
        assertTrue(duda.motivo().contains(AlineacionBdis.SIN_LLM), duda.motivo());
    }

    // --- Orientador: RECOMENDAR_CONCEPTO | SUGERIR_PRERREQUISITO | RESPONDER ---

    @Test
    void orientadorAceptaUnaRecomendacionDeConceptoBueno() {
        AlineacionBdis.Decision d = AlineacionBdis.decidirRecomendacion("RECOMENDAR_CONCEPTO|operadores", "variables", clasificados());
        assertEquals("RECOMENDAR_CONCEPTO|operadores", d.comando());
        assertFalse(d.ajustada());
    }

    @Test
    void orientadorRechazaRecomendarUnConceptoMaloOFueraDelDominio() {
        for (String plan : List.of("RECOMENDAR_CONCEPTO|recursion", "RECOMENDAR_CONCEPTO|variables", "RECOMENDAR_CONCEPTO|fantasma")) {
            AlineacionBdis.Decision d = AlineacionBdis.decidirRecomendacion(plan, "variables", clasificados());
            assertEquals("RECOMENDAR_CONCEPTO|operadores", d.comando(), plan);
            assertTrue(d.ajustada(), plan);
        }
    }

    @Test
    void orientadorAceptaSugerirUnPrerrequisitoFaltanteYBueno() {
        // condicionales requiere "variables and operadores": falta operadores, que es bueno.
        AlineacionBdis.Decision d = AlineacionBdis.decidirRecomendacion("SUGERIR_PRERREQUISITO|operadores", "condicionales", clasificados());
        assertEquals("SUGERIR_PRERREQUISITO|operadores", d.comando());
        assertFalse(d.ajustada());
    }

    @Test
    void orientadorRechazaSugerirAlgoQueNoEsPrerrequisitoFaltante() {
        AlineacionBdis.Decision d = AlineacionBdis.decidirRecomendacion("SUGERIR_PRERREQUISITO|variables", "condicionales", clasificados());
        assertEquals("SUGERIR_PRERREQUISITO|operadores", d.comando(), "variables ya se conoce; la regla determinista sugiere operadores");
        assertTrue(d.ajustada());
        AlineacionBdis.Decision sinConcepto = AlineacionBdis.decidirRecomendacion("SUGERIR_PRERREQUISITO|operadores", null, clasificados());
        assertEquals("RECOMENDAR_CONCEPTO|operadores", sinConcepto.comando(), "sin concepto de la pregunta no hay prerrequisito que sugerir");
        assertTrue(sinConcepto.ajustada());
    }

    @Test
    void orientadorAceptaResponder() {
        AlineacionBdis.Decision d = AlineacionBdis.decidirRecomendacion("RESPONDER", "variables", clasificados());
        assertEquals("RESPONDER", d.comando());
        assertNull(d.conceptoId());
        assertFalse(d.ajustada());
    }

    @Test
    void orientadorConPlanBasuraOErrorAplicaLaReglaDeterminista() {
        for (String plan : new String[]{"ERROR", "no sé qué hacer", "", null}) {
            // Concepto de la pregunta malo con un prerrequisito faltante bueno: se sugiere ese prerrequisito.
            assertEquals("SUGERIR_PRERREQUISITO|operadores",
                    AlineacionBdis.decidirRecomendacion(plan, "condicionales", clasificados()).comando());
            // Concepto de la pregunta no malo: primer concepto bueno en el orden del dominio.
            assertEquals("RECOMENDAR_CONCEPTO|operadores",
                    AlineacionBdis.decidirRecomendacion(plan, "variables", clasificados()).comando());
            assertTrue(AlineacionBdis.decidirRecomendacion(plan, "variables", clasificados()).ajustada());
        }
        // Sin ningún concepto bueno: RESPONDER.
        ModeloUsuario todo = ModeloUsuario.desde("est-2", DOMINIO.ids(), DOMINIO.ids());
        assertEquals("RESPONDER", AlineacionBdis.decidirRecomendacion("ERROR", "variables", MOTOR.clasificarTodos(todo)).comando());
    }

    @Test
    void orientadorConPrerrequisitosFaltantesMalosRecomiendaElPrimerBueno() {
        // recursion requiere "funciones and condicionales": ambos faltan y son malos; el primer bueno es operadores.
        AlineacionBdis.Decision d = AlineacionBdis.decidirRecomendacion("ERROR", "recursion", clasificados());
        assertEquals("RECOMENDAR_CONCEPTO|operadores", d.comando());
    }

    // --- Modelo estudiante: regla AHA determinista REGISTRAR_ESTUDIO | REGISTRAR_DUDA ---

    @Test
    void registroDeConceptoBuenoONeutralEsEstudio() {
        for (ClaseEnlace clase : new ClaseEnlace[]{ClaseEnlace.BUENO, ClaseEnlace.NEUTRAL}) {
            AlineacionBdis.Decision d = AlineacionBdis.decidirRegistro(clase, "operadores");
            assertEquals("REGISTRAR_ESTUDIO|operadores", d.comando(), clase.valor());
            assertFalse(d.ajustada(), clase.valor());
            assertTrue(d.motivo().contains("Regla AHA"), d.motivo());
        }
    }

    @Test
    void registroDeConceptoMaloEsDudaSinGenerarConocimiento() {
        AlineacionBdis.Decision d = AlineacionBdis.decidirRegistro(ClaseEnlace.MALO, "recursion");
        assertEquals("REGISTRAR_DUDA|recursion", d.comando());
        assertFalse(d.ajustada());
        assertTrue(d.motivo().contains("Regla AHA"), d.motivo());
    }

    @Test
    void registroConClaseBuenaONeutralVuelveConocidoElConcepto() {
        // bueno: operadores no visitado con 'variables' conocido
        ModeloUsuario bueno = ModeloUsuario.desde("est-b", List.of("algoritmos", "variables"), List.of("algoritmos", "variables"));
        Concepto operadores = DOMINIO.buscar("operadores").orElseThrow();
        ClaseEnlace claseBuena = AlineacionBdis.claseDeRegistro(ClaseEnlace.BUENO.valor(), operadores, bueno, MOTOR);
        assertEquals(ClaseEnlace.BUENO, claseBuena);
        aplicar(AlineacionBdis.decidirRegistro(claseBuena, "operadores"), operadores, bueno);
        assertTrue(bueno.conoce("operadores"));
        assertTrue(bueno.visito("operadores"));

        // neutral: variables ya visitado pero aún no conocido
        ModeloUsuario neutral = ModeloUsuario.desde("est-n", List.of("algoritmos"), List.of("algoritmos", "variables"));
        Concepto variables = DOMINIO.buscar("variables").orElseThrow();
        aplicar(AlineacionBdis.decidirRegistro(ClaseEnlace.NEUTRAL, "variables"), variables, neutral);
        assertTrue(neutral.conoce("variables"));
    }

    @Test
    void registroConClaseMalaSoloMarcaVisitado() {
        ModeloUsuario modelo = new ModeloUsuario("est-m");
        Concepto recursion = DOMINIO.buscar("recursion").orElseThrow();
        aplicar(AlineacionBdis.decidirRegistro(ClaseEnlace.MALO, "recursion"), recursion, modelo);
        assertTrue(modelo.visito("recursion"));
        assertFalse(modelo.conoce("recursion"));
    }

    @Test
    void sinClaseOConClaseDesconocidaSeClasificaLocalmente() {
        ModeloUsuario modelo = new ModeloUsuario("est-c");
        Concepto algoritmos = DOMINIO.buscar("algoritmos").orElseThrow();
        Concepto recursion = DOMINIO.buscar("recursion").orElseThrow();
        for (String recibida : new String[]{null, "", "  ", "azul", "BUENO?"}) {
            assertEquals(ClaseEnlace.BUENO, AlineacionBdis.claseDeRegistro(recibida, algoritmos, modelo, MOTOR), String.valueOf(recibida));
            assertEquals(ClaseEnlace.MALO, AlineacionBdis.claseDeRegistro(recibida, recursion, modelo, MOTOR), String.valueOf(recibida));
        }
        // Una clase válida recibida del orientador se respeta
        assertEquals(ClaseEnlace.NEUTRAL, AlineacionBdis.claseDeRegistro("neutral", algoritmos, modelo, MOTOR));
    }

    private static void aplicar(AlineacionBdis.Decision decision, Concepto concepto, ModeloUsuario modelo) {
        if (AlineacionBdis.REGISTRAR_ESTUDIO.equals(decision.skill())) {
            MOTOR.registrarEstudio(concepto, modelo);
        } else {
            MOTOR.registrarDuda(concepto, modelo);
        }
    }

    // --- Tutor: IDENTIFICAR_CONCEPTO|id ---

    @Test
    void tutorAceptaUnIdDelDominio() {
        AlineacionBdis.Decision d = AlineacionBdis.decidirConcepto("IDENTIFICAR_CONCEPTO|Ciclos", DOMINIO, "pregunta cualquiera");
        assertEquals("ciclos", d.conceptoId());
        assertEquals("IDENTIFICAR_CONCEPTO|ciclos", d.comando());
        assertFalse(d.ajustada());
    }

    @Test
    void tutorConIdInvalidoUsaLaIdentificacionLexica() {
        AlineacionBdis.Decision d = AlineacionBdis.decidirConcepto("IDENTIFICAR_CONCEPTO|punteros", DOMINIO, "¿Cómo funciona la recursión?");
        assertEquals("recursion", d.conceptoId());
        assertTrue(d.ajustada());
        assertEquals("variables", AlineacionBdis.decidirConcepto("ERROR", DOMINIO, "¿Qué es una variable?").conceptoId());
        assertEquals("funciones", AlineacionBdis.decidirConcepto("basura", DOMINIO, "No entiendo cómo se define una función").conceptoId());
        assertEquals("arreglos", AlineacionBdis.decidirConcepto(null, DOMINIO, "¿Cómo guardo datos en un arreglo?").conceptoId(),
                "el id pesa más que una palabra del nombre");
    }

    @ParameterizedTest(name = "{0} -> {1}")
    @CsvSource(delimiter = '|', textBlock = """
            ¿Qué es el bytecode y cómo compilo con javac?            | plataforma-java-compilacion
            ¿Cómo recorro una matriz?                                | arreglos-matrices
            ¿Para qué sirve this en un constructor?                  | constructores-metodos-this
            ¿Qué diferencia hay entre un ArrayList y un HashMap?     | colecciones-jcf
            ¿Cómo hago un diagrama de clases?                        | uml-clases-asociaciones
            ¿Cómo funciona super en la herencia?                     | herencia-super
            ¿Cuándo uso una interfaz en vez de una clase abstracta?  | clases-abstractas-interfaces
            ¿Qué es una interfaz?                                    | clases-abstractas-interfaces
            ¿Cómo creo mi propia excepción?                          | excepciones-java
            ¿Cómo manejo el evento de un botón en Swing?             | swing-ventanas-eventos
            ¿Qué dice el principio abierto-cerrado?                  | principio-abierto-cerrado
            ¿Qué es el patrón Information Expert de GRASP?           | grasp-basicos
            ¿Cómo separo la vista del modelo con MVC?                | patron-mvc
            ¿Cómo implemento un Singleton?                           | patrones-gof-creacionales
            ¿Para qué sirve el patrón Strategy?                      | patrones-gof-comportamiento
            """)
    void lexicalIdentificationFindsTheIci2241Concept(String pregunta, String esperado) {
        assertEquals(esperado, AlineacionBdis.identificarLexico(ICI2241, pregunta));
    }

    @Test
    void lexicalIdentificationReturnsNullOnTopScoreTieToDeferToLlm() {
        // Ties constructores-metodos-this (id 'metodos' -> 2) and sobreescritura-polimorfismo (name 'métodos heredados' -> 2);
        // must return null so lexica-primero defers to the LLM instead of misclassifying as constructores-metodos-this.
        assertNull(AlineacionBdis.identificarLexico(ICI2241, "¿Cómo sobrescribo un método heredado?"));

        // Generic tie check on a minimal two-concept domain.
        ModeloDominio empate = ModeloDominio.desdeJson("""
                {"curso":"Empate","partes":[{"id":"u1","nombre":"U1","conceptos":["tema-alfa","tema-beta"]}],
                 "conceptos":[
                   {"id":"tema-alfa","nombre":"Tema alfa","requiere":"","genera":["tema-alfa"],"guia":""},
                   {"id":"tema-beta","nombre":"Tema beta","requiere":"","genera":["tema-beta"],"guia":""}
                 ]}""", "empate");
        assertNull(AlineacionBdis.identificarLexico(empate, "¿Qué es un tema?"));
    }

    @Test
    void lexicalIdentificationIgnoresQuestionsOutsideTheIci2241Course() {
        assertNull(AlineacionBdis.identificarLexico(ICI2241, "¿Cómo se hace una regresión lineal?"));
    }

    @Test
    void tutorSinCoincidenciaLexicaDevuelveNull() {
        AlineacionBdis.Decision d = AlineacionBdis.decidirConcepto("ERROR", DOMINIO, "Hola, ¿cómo estás?");
        assertNull(d.conceptoId());
        assertEquals("IDENTIFICAR_CONCEPTO|null", d.comando());
        assertTrue(d.ajustada());
    }
}
