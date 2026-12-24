package Aha;

import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Set;
import java.util.function.Predicate;

import static org.junit.jupiter.api.Assertions.*;

class PlantillaGuiaTest {

    private static Predicate<String> conoce(String... ids) {
        Set<String> conocidos = Set.of(ids);
        return conocidos::contains;
    }

    @Test
    void textoSinFragmentosQuedaIgual() {
        assertEquals("Texto plano.", PlantillaGuia.analizar("Texto plano.").resolver(conoce()));
    }

    @Test
    void ifElseSeResuelveContraElModelo() {
        PlantillaGuia p = PlantillaGuia.analizar("Inicio. <!-- if ciclos -->Ya conoces ciclos.<!-- else -->Aún no ves ciclos.<!-- endif --> Fin.");
        assertEquals("Inicio. Ya conoces ciclos. Fin.", p.resolver(conoce("ciclos")));
        assertEquals("Inicio. Aún no ves ciclos. Fin.", p.resolver(conoce()));
    }

    @Test
    void ifSinElseYCondicionCompuesta() {
        PlantillaGuia p = PlantillaGuia.analizar("A<!--if variables and not ciclos--> B<!--endif-->");
        assertEquals("A B", p.resolver(conoce("variables")));
        assertEquals("A", p.resolver(conoce("variables", "ciclos")));
        assertEquals(Set.of("variables", "ciclos"), p.referencias());
    }

    @Test
    void fragmentosAnidados() {
        String guia = "<!-- if a -->A<!-- if b -->B<!-- else -->noB<!-- endif -->.<!-- else -->noA<!-- if b -->B<!-- endif --><!-- endif -->";
        PlantillaGuia p = PlantillaGuia.analizar(guia);
        assertEquals("AB.", p.resolver(conoce("a", "b")));
        assertEquals("AnoB.", p.resolver(conoce("a")));
        assertEquals("noAB", p.resolver(conoce("b")));
        assertEquals("noA", p.resolver(conoce()));
    }

    @Test
    void marcadoresDesbalanceadosSonError() {
        List<String> malas = List.of(
                "<!-- if a -->sin cierre",
                "texto<!-- endif -->",
                "texto<!-- else -->otro",
                "<!-- if a -->x<!-- else -->y<!-- else -->z<!-- endif -->",
                "<!-- if a --><!-- if b -->x<!-- endif -->",
                "<!-- if -->x<!-- endif -->",
                "<!-- if a and -->x<!-- endif -->");
        for (String mala : malas) {
            assertThrows(ErrorDominio.class, () -> PlantillaGuia.analizar(mala), mala);
        }
        ErrorDominio sinCierre = assertThrows(ErrorDominio.class, () -> PlantillaGuia.analizar("<!-- if a -->sin cierre"));
        assertTrue(sinCierre.getMessage().contains("endif"), sinCierre.getMessage());
    }
}
