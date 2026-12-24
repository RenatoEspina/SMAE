package Aha;

import java.util.List;

/**
 * Resultado de la regla de adaptación de AHA para un concepto y un estudiante.
 *
 * @param faltantes prerrequisitos que faltan (solo cuando la clase es malo)
 */
public record ConceptoClasificado(Concepto concepto, ClaseEnlace clase, boolean conocido, List<String> faltantes) {
}
