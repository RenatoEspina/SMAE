package Aha;

import java.util.List;

/**
 * Parte (unidad temática) de un curso en el modelo de dominio AHA.
 *
 * @param id        identificador de la parte (^[a-z0-9-]{1,40}$)
 * @param nombre    nombre visible de la parte
 * @param conceptos identificadores de los conceptos que pertenecen a la parte, en orden
 */
public record Parte(String id, String nombre, List<String> conceptos) {
}
