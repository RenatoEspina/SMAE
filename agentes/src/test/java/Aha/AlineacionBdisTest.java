package Aha;

import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

class AlineacionBdisTest {

    private static final ModeloDominio DOMINIO = ModeloDominio.cargar(null);
    private static final MotorAdaptacion MOTOR = new MotorAdaptacion(DOMINIO);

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

    // --- Modelo estudiante: REGISTRAR_ESTUDIO | REGISTRAR_DUDA ---

    @Test
    void modeloEstudianteAceptaPlanesValidos() {
        assertEquals("REGISTRAR_ESTUDIO|operadores",
                AlineacionBdis.decidirRegistro("REGISTRAR_ESTUDIO|operadores", "operadores", ClaseEnlace.BUENO).comando());
        assertEquals("REGISTRAR_DUDA|operadores",
                AlineacionBdis.decidirRegistro("REGISTRAR_DUDA|operadores", "operadores", ClaseEnlace.BUENO).comando());
        assertEquals("REGISTRAR_DUDA|recursion",
                AlineacionBdis.decidirRegistro("REGISTRAR_DUDA|recursion", "recursion", ClaseEnlace.MALO).comando());
        assertFalse(AlineacionBdis.decidirRegistro("REGISTRAR_ESTUDIO|operadores", "operadores", ClaseEnlace.NEUTRAL).ajustada());
    }

    @Test
    void modeloEstudianteNoGeneraConocimientoDeUnConceptoMalo() {
        AlineacionBdis.Decision d = AlineacionBdis.decidirRegistro("REGISTRAR_ESTUDIO|recursion", "recursion", ClaseEnlace.MALO);
        assertEquals("REGISTRAR_DUDA|recursion", d.comando());
        assertTrue(d.ajustada());
    }

    @Test
    void modeloEstudianteConPlanInvalidoAplicaLaReglaDeterminista() {
        for (String plan : new String[]{"ERROR", "basura", "REGISTRAR_ESTUDIO|otro", "REGISTRAR_ESTUDIO", null}) {
            assertEquals("REGISTRAR_ESTUDIO|operadores", AlineacionBdis.decidirRegistro(plan, "operadores", ClaseEnlace.BUENO).comando(), plan);
            assertEquals("REGISTRAR_ESTUDIO|algoritmos", AlineacionBdis.decidirRegistro(plan, "algoritmos", ClaseEnlace.NEUTRAL).comando(), plan);
            assertEquals("REGISTRAR_DUDA|recursion", AlineacionBdis.decidirRegistro(plan, "recursion", ClaseEnlace.MALO).comando(), plan);
            assertTrue(AlineacionBdis.decidirRegistro(plan, "operadores", ClaseEnlace.BUENO).ajustada(), plan);
        }
    }

    @Test
    void modeloEstudianteConConceptoIdNuloAplicaLaReglaDeterministaSinLanzarExcepcion() {
        AlineacionBdis.Decision d = AlineacionBdis.decidirRegistro("REGISTRAR_ESTUDIO|variables", null, ClaseEnlace.BUENO);
        assertNull(d.conceptoId());
        assertEquals("REGISTRAR_ESTUDIO", d.skill());
        assertTrue(d.ajustada());
        assertEquals("REGISTRAR_ESTUDIO", d.comando());

        AlineacionBdis.Decision dMalo = AlineacionBdis.decidirRegistro("REGISTRAR_ESTUDIO|variables", null, ClaseEnlace.MALO);
        assertNull(dMalo.conceptoId());
        assertEquals("REGISTRAR_DUDA", dMalo.skill());
        assertTrue(dMalo.ajustada());
        assertEquals("REGISTRAR_DUDA", dMalo.comando());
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

    @Test
    void tutorSinCoincidenciaLexicaDevuelveNull() {
        AlineacionBdis.Decision d = AlineacionBdis.decidirConcepto("ERROR", DOMINIO, "Hola, ¿cómo estás?");
        assertNull(d.conceptoId());
        assertEquals("IDENTIFICAR_CONCEPTO|null", d.comando());
        assertTrue(d.ajustada());
    }
}
