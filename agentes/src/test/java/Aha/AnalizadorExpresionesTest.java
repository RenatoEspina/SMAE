package Aha;

import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Set;
import java.util.function.Predicate;

import static org.junit.jupiter.api.Assertions.*;

class AnalizadorExpresionesTest {

    private static Predicate<String> conoce(String... ids) {
        Set<String> conocidos = Set.of(ids);
        return conocidos::contains;
    }

    @Test
    void expresionVaciaOEnBlancoEsVerdadera() {
        assertTrue(AnalizadorExpresiones.analizar("").evaluar(conoce()));
        assertTrue(AnalizadorExpresiones.analizar("   ").evaluar(conoce()));
        assertTrue(AnalizadorExpresiones.analizar(null).evaluar(conoce()));
        assertEquals(Set.of(), AnalizadorExpresiones.analizar("").referencias());
    }

    @Test
    void conceptoSimpleSeEvaluaContraElModelo() {
        Expresion e = AnalizadorExpresiones.analizar("variables");
        assertTrue(e.evaluar(conoce("variables")));
        assertFalse(e.evaluar(conoce("ciclos")));
    }

    @Test
    void andOrNotYParentesis() {
        assertTrue(AnalizadorExpresiones.analizar("a and b").evaluar(conoce("a", "b")));
        assertFalse(AnalizadorExpresiones.analizar("a and b").evaluar(conoce("a")));
        assertTrue(AnalizadorExpresiones.analizar("a or b").evaluar(conoce("b")));
        assertFalse(AnalizadorExpresiones.analizar("a or b").evaluar(conoce()));
        assertTrue(AnalizadorExpresiones.analizar("not a").evaluar(conoce()));
        assertFalse(AnalizadorExpresiones.analizar("not a").evaluar(conoce("a")));
        assertTrue(AnalizadorExpresiones.analizar("(a or b) and c").evaluar(conoce("b", "c")));
        assertFalse(AnalizadorExpresiones.analizar("(a or b) and c").evaluar(conoce("b")));
        assertTrue(AnalizadorExpresiones.analizar("not (a and b)").evaluar(conoce("a")));
        assertTrue(AnalizadorExpresiones.analizar("A AND b").evaluar(conoce("A", "b")), "palabras clave sin distinguir mayúsculas");
    }

    @Test
    void precedenciaNotLuegoAndLuegoOr() {
        // a or b and c  ==  a or (b and c)
        Expresion e = AnalizadorExpresiones.analizar("a or b and c");
        assertTrue(e.evaluar(conoce("a")));
        assertFalse(e.evaluar(conoce("b")));
        // not a and b  ==  (not a) and b
        Expresion n = AnalizadorExpresiones.analizar("not a and b");
        assertTrue(n.evaluar(conoce("b")));
        assertFalse(n.evaluar(conoce("a", "b")));
        assertFalse(n.evaluar(conoce()));
    }

    @Test
    void referenciasYFaltantesEnPolaridadPositiva() {
        Expresion e = AnalizadorExpresiones.analizar("variables and (condicionales or ciclos) and not recursion");
        assertEquals(Set.of("variables", "condicionales", "ciclos", "recursion"), e.referencias());
        assertEquals(List.of("condicionales", "ciclos"), e.faltantes(conoce("variables")));
        assertEquals(List.of("variables", "condicionales", "ciclos"), e.faltantes(conoce()));
        assertEquals(List.of(), AnalizadorExpresiones.analizar("").faltantes(conoce()));
    }

    @Test
    void expresionMalFormadaEsErrorConMensajeClaro() {
        for (String mala : List.of("a and", "and a", "(a or b", "a or b)", "a b", "not", "a && b", "()", "a or or b")) {
            ErrorDominio error = assertThrows(ErrorDominio.class, () -> AnalizadorExpresiones.analizar(mala), mala);
            assertTrue(error.getMessage().contains("mal formada"), error.getMessage());
            assertTrue(error.getMessage().contains(mala), error.getMessage());
        }
    }
}
