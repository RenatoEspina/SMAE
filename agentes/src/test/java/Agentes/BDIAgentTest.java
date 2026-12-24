package Agentes;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class BDIAgentTest {

    /** BDIAgent sin plataforma JADE: basta para probar la gestión de BDIS. */
    static final class AgentePrueba extends BDIAgent {
    }

    @Test
    void historialReemplazaNingunaLuegoAgregaYQuedaAcotado() {
        AgentePrueba a = new AgentePrueba();
        a.setMaxHistory(3);
        a.setBeliefs("Curso -> X | Historial de interacciones -> ninguna");

        a.mutateBeliefs("e1");
        assertEquals("Curso -> X | Historial de interacciones -> e1", a.getBeliefs());
        a.mutateBeliefs("e2");
        a.mutateBeliefs("e3");
        assertEquals("Curso -> X | Historial de interacciones -> e1 | e2 | e3", a.getBeliefs());
        a.mutateBeliefs("e4");
        assertEquals("Curso -> X | Historial de interacciones -> e2 | e3 | e4", a.getBeliefs(), "se conservan las últimas N entradas");
    }

    @Test
    void elHistorialPorDefectoGuardaOchoEntradas() {
        AgentePrueba a = new AgentePrueba();
        assertEquals(8, a.getMaxHistory());
        a.setBeliefs("Historial de interacciones -> ninguna");
        for (int i = 1; i <= 10; i++) {
            a.mutateBeliefs("e" + i);
        }
        assertEquals("Historial de interacciones -> e3 | e4 | e5 | e6 | e7 | e8 | e9 | e10", a.getBeliefs());
    }

    @Test
    void creenciasVaciasTomanLaRetroalimentacionComoEnParte5() {
        AgentePrueba a = new AgentePrueba();
        a.mutateBeliefs("primera");
        assertEquals("primera", a.getBeliefs());
    }

    @Test
    void unaEntradaConBarrasNoRompeLosSegmentos() {
        AgentePrueba a = new AgentePrueba();
        a.setMaxHistory(2);
        a.setBeliefs("Curso -> X | Historial de interacciones -> ninguna");
        a.mutateBeliefs("pregunta 'a | b'");
        a.mutateBeliefs("e2");
        assertEquals("Curso -> X | Historial de interacciones -> pregunta 'a / b' | e2", a.getBeliefs());
    }

    @Test
    void elEstadoEstructuradoSeReflejaPorReemplazoConservandoElHistorial() {
        AgentePrueba a = new AgentePrueba();
        a.setBeliefs("Curso -> X | Consulta en curso -> ninguna | Historial de interacciones -> ninguna");
        a.mutateBeliefs("Consulta en curso -> no debe tocarse");
        a.updateBeliefSegment("Consulta en curso", "1 (est-1) costo $5 | x");
        assertEquals("Curso -> X | Consulta en curso -> 1 (est-1) costo $5 / x | Historial de interacciones -> Consulta en curso -> no debe tocarse",
                a.getBeliefs());
    }

    @Test
    void elPromptDeConocimientoIncluyeElContextoDeSesion() {
        AgentePrueba a = new AgentePrueba();
        a.setSessionContext(3);
        a.setBeliefs("Curso -> X | Historial de interacciones -> ninguna");
        a.setDesires("Apoyar al estudiante");
        a.setIntentions("Esperar");
        a.setSkills("RESPONDER");
        String prompt = a.getKnowledgePrompt();
        assertTrue(prompt.contains("consulta número 3"), prompt);
        assertTrue(prompt.contains("BELIEFS (Lo que creo del mundo): Curso -> X"), prompt);
        assertTrue(prompt.contains("SKILLS (Habilidades permitidas): RESPONDER"), prompt);
        assertFalse(prompt.contains("Iteración"), "el contexto de mercado se reemplazó por el de sesión");
        assertEquals(3, a.getConsultationNumber());
    }
}
