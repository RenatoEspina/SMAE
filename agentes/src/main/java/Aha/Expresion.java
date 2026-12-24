package Aha;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.function.Predicate;

/**
 * Expresión booleana de AHA sobre identificadores de concepto (and, or, not y paréntesis).
 * Se evalúa contra el modelo de usuario booleano: un concepto vale verdadero si el estudiante lo conoce.
 */
public sealed interface Expresion permits Expresion.Verdadero, Expresion.Ref, Expresion.No, Expresion.Y, Expresion.O {

    boolean evaluar(Predicate<String> conocido);

    void recolectarReferencias(Set<String> destino);

    /** Conceptos desconocidos que aparecen en polaridad positiva (no negados). */
    void recolectarFaltantes(Predicate<String> conocido, boolean positiva, Set<String> destino);

    default Set<String> referencias() {
        Set<String> ids = new LinkedHashSet<>();
        recolectarReferencias(ids);
        return ids;
    }

    /** Prerrequisitos faltantes en orden de aparición, sin repetidos. */
    default List<String> faltantes(Predicate<String> conocido) {
        Set<String> ids = new LinkedHashSet<>();
        recolectarFaltantes(conocido, true, ids);
        return new ArrayList<>(ids);
    }

    /** Requisito vacío: el concepto siempre es deseable. */
    record Verdadero() implements Expresion {
        public boolean evaluar(Predicate<String> conocido) {
            return true;
        }

        public void recolectarReferencias(Set<String> destino) {
        }

        public void recolectarFaltantes(Predicate<String> conocido, boolean positiva, Set<String> destino) {
        }
    }

    record Ref(String id) implements Expresion {
        public boolean evaluar(Predicate<String> conocido) {
            return conocido.test(id);
        }

        public void recolectarReferencias(Set<String> destino) {
            destino.add(id);
        }

        public void recolectarFaltantes(Predicate<String> conocido, boolean positiva, Set<String> destino) {
            if (positiva && !conocido.test(id)) {
                destino.add(id);
            }
        }
    }

    record No(Expresion operando) implements Expresion {
        public boolean evaluar(Predicate<String> conocido) {
            return !operando.evaluar(conocido);
        }

        public void recolectarReferencias(Set<String> destino) {
            operando.recolectarReferencias(destino);
        }

        public void recolectarFaltantes(Predicate<String> conocido, boolean positiva, Set<String> destino) {
            operando.recolectarFaltantes(conocido, !positiva, destino);
        }
    }

    record Y(Expresion izquierda, Expresion derecha) implements Expresion {
        public boolean evaluar(Predicate<String> conocido) {
            return izquierda.evaluar(conocido) && derecha.evaluar(conocido);
        }

        public void recolectarReferencias(Set<String> destino) {
            izquierda.recolectarReferencias(destino);
            derecha.recolectarReferencias(destino);
        }

        public void recolectarFaltantes(Predicate<String> conocido, boolean positiva, Set<String> destino) {
            izquierda.recolectarFaltantes(conocido, positiva, destino);
            derecha.recolectarFaltantes(conocido, positiva, destino);
        }
    }

    record O(Expresion izquierda, Expresion derecha) implements Expresion {
        public boolean evaluar(Predicate<String> conocido) {
            return izquierda.evaluar(conocido) || derecha.evaluar(conocido);
        }

        public void recolectarReferencias(Set<String> destino) {
            izquierda.recolectarReferencias(destino);
            derecha.recolectarReferencias(destino);
        }

        public void recolectarFaltantes(Predicate<String> conocido, boolean positiva, Set<String> destino) {
            izquierda.recolectarFaltantes(conocido, positiva, destino);
            derecha.recolectarFaltantes(conocido, positiva, destino);
        }
    }
}
