package Aha;

import java.util.List;

/**
 * Motor de adaptación de AHA (De Bra y Calvi, 1998): clasifica enlaces según los requisitos,
 * aplica "genera" al estudiar un concepto y resuelve los fragmentos condicionales de la guía.
 */
public final class MotorAdaptacion {

    private final ModeloDominio dominio;

    public MotorAdaptacion(ModeloDominio dominio) {
        this.dominio = dominio;
    }

    public ModeloDominio dominio() {
        return dominio;
    }

    /**
     * bueno: requiere verdadero y no visitado; neutral: requiere verdadero y visitado;
     * malo: requiere falso, con la lista de prerrequisitos faltantes.
     */
    public ConceptoClasificado clasificar(Concepto concepto, ModeloUsuario modelo) {
        boolean deseable = concepto.requisito().evaluar(modelo::conoce);
        ClaseEnlace clase = !deseable ? ClaseEnlace.MALO
                : modelo.visito(concepto.id()) ? ClaseEnlace.NEUTRAL : ClaseEnlace.BUENO;
        List<String> faltantes = deseable ? List.of() : List.copyOf(concepto.requisito().faltantes(modelo::conoce));
        return new ConceptoClasificado(concepto, clase, modelo.conoce(concepto.id()), faltantes);
    }

    public List<ConceptoClasificado> clasificarTodos(ModeloUsuario modelo) {
        return dominio.conceptos().stream().map(c -> clasificar(c, modelo)).toList();
    }

    /** REGISTRAR_ESTUDIO: marca el concepto como visitado y vuelve conocidos los conceptos de "genera". */
    public void registrarEstudio(Concepto concepto, ModeloUsuario modelo) {
        modelo.marcarVisitado(concepto.id());
        for (String generado : concepto.genera()) {
            modelo.marcarConocido(generado);
        }
    }

    /** REGISTRAR_DUDA: marca el concepto como visitado sin generar conocimiento. */
    public void registrarDuda(Concepto concepto, ModeloUsuario modelo) {
        modelo.marcarVisitado(concepto.id());
    }

    /** Presentación adaptativa: la guía con sus fragmentos resueltos para este estudiante. */
    public String resolverGuia(Concepto concepto, ModeloUsuario modelo) {
        return concepto.plantilla().resolver(modelo::conoce);
    }
}
