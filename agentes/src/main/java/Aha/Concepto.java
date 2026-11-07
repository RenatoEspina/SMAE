package Aha;

import java.util.List;

/**
 * Concepto del modelo de dominio AHA.
 *
 * @param id        identificador usado en las expresiones de requisitos
 * @param nombre    nombre visible para el estudiante
 * @param parteId   identificador de la parte del curso a la que pertenece el concepto
 * @param requiere  expresión booleana original (vacía = siempre deseable)
 * @param requisito expresión ya analizada
 * @param genera    conceptos que pasan a conocidos al estudiarlo
 * @param guia      guía original del tutor, con fragmentos condicionales
 * @param plantilla guía ya analizada
 */
public record Concepto(String id, String nombre, String parteId, String requiere, Expresion requisito,
                       List<String> genera, String guia, PlantillaGuia plantilla) {

    public Concepto(String id, String nombre, String requiere, Expresion requisito,
                    List<String> genera, String guia, PlantillaGuia plantilla) {
        this(id, nombre, null, requiere, requisito, genera, guia, plantilla);
    }
}
