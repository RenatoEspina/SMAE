package Aha;

import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

class MotorAdaptacionTest {

    private static final ModeloDominio DOMINIO = ModeloDominio.desdeJson("""
            {"curso":"Prueba","partes":[
              {"id":"parte-1","nombre":"Parte 1","conceptos":["a","b","c","d"]}
            ],"conceptos":[
              {"id":"a","nombre":"A","requiere":"","genera":["a"],"guia":"Guía A"},
              {"id":"b","nombre":"B","requiere":"a","genera":["b","c"],"guia":"<!-- if a -->Sabes A.<!-- else -->Repasa A.<!-- endif -->"},
              {"id":"c","nombre":"C","requiere":"a and b","genera":["c"],"guia":""},
              {"id":"d","nombre":"D","requiere":"b or c","genera":["d"],"guia":""}
            ]}""", "prueba");

    private final MotorAdaptacion motor = new MotorAdaptacion(DOMINIO);

    private Concepto concepto(String id) {
        return DOMINIO.buscar(id).orElseThrow();
    }

    @Test
    void clasesDeEnlaceBuenoNeutralMalo() {
        ModeloUsuario m = new ModeloUsuario("est-1");
        assertEquals(ClaseEnlace.BUENO, motor.clasificar(concepto("a"), m).clase(), "requiere vacío y no visitado");
        assertEquals(ClaseEnlace.MALO, motor.clasificar(concepto("b"), m).clase(), "requiere falso");

        m.marcarConocido("a");
        assertEquals(ClaseEnlace.BUENO, motor.clasificar(concepto("b"), m).clase());
        m.marcarVisitado("a");
        assertEquals(ClaseEnlace.NEUTRAL, motor.clasificar(concepto("a"), m).clase(), "requiere verdadero y visitado");

        m.marcarVisitado("c");
        assertEquals(ClaseEnlace.MALO, motor.clasificar(concepto("c"), m).clase(), "visitado pero requiere falso sigue siendo malo");
        assertEquals("bueno", ClaseEnlace.BUENO.valor());
        assertEquals("neutral", ClaseEnlace.NEUTRAL.valor());
        assertEquals("malo", ClaseEnlace.MALO.valor());
    }

    @Test
    void conceptoMaloListaSusPrerrequisitosFaltantes() {
        ModeloUsuario m = new ModeloUsuario("est-1");
        ConceptoClasificado c = motor.clasificar(concepto("c"), m);
        assertEquals(ClaseEnlace.MALO, c.clase());
        assertEquals(List.of("a", "b"), c.faltantes());
        assertFalse(c.conocido());

        m.marcarConocido("a");
        assertEquals(List.of("b"), motor.clasificar(concepto("c"), m).faltantes());
        assertEquals(List.of(), motor.clasificar(concepto("a"), m).faltantes(), "un concepto no malo no tiene faltantes");
    }

    @Test
    void clasificarTodosRespetaElOrdenDelDominio() {
        List<ConceptoClasificado> todos = motor.clasificarTodos(new ModeloUsuario("est-1"));
        assertEquals(List.of("a", "b", "c", "d"), todos.stream().map(c -> c.concepto().id()).toList());
    }

    @Test
    void registrarEstudioMarcaVisitadoYAplicaGenera() {
        ModeloUsuario m = new ModeloUsuario("est-1");
        m.marcarConocido("a");
        motor.registrarEstudio(concepto("b"), m);
        assertTrue(m.visito("b"));
        assertEquals(Set.of("a", "b", "c"), m.conocidos(), "genera de b hace conocidos b y c");
        assertFalse(m.visito("c"), "genera no marca como visitado lo generado");
        assertEquals(ClaseEnlace.BUENO, motor.clasificar(concepto("d"), m).clase());
    }

    @Test
    void registrarDudaMarcaVisitadoSinGenerarConocimiento() {
        ModeloUsuario m = new ModeloUsuario("est-1");
        motor.registrarDuda(concepto("c"), m);
        assertTrue(m.visito("c"));
        assertEquals(Set.of(), m.conocidos());
    }

    @Test
    void laGuiaSeResuelveContraElModelo() {
        ModeloUsuario m = new ModeloUsuario("est-1");
        assertEquals("Repasa A.", motor.resolverGuia(concepto("b"), m));
        m.marcarConocido("a");
        assertEquals("Sabes A.", motor.resolverGuia(concepto("b"), m));
    }

    @Test
    void elRegistroDeAccesosEstaAcotado() {
        ModeloUsuario m = new ModeloUsuario("est-1");
        for (int i = 1; i <= ModeloUsuario.MAX_REGISTRO + 5; i++) {
            m.registrarAcceso("acceso " + i);
        }
        assertEquals(ModeloUsuario.MAX_REGISTRO, m.registro().size());
        assertEquals("acceso 6", m.registro().getFirst());
        assertEquals("acceso " + (ModeloUsuario.MAX_REGISTRO + 5), m.registro().getLast());
    }
}
